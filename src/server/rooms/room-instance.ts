import {
  MahjongError,
  validateRuleConfig,
  type Action,
  type GameEvent,
  type GameState,
  type PlayerView,
  type ReplayPlayerMeta,
  type ReplayRecord,
  type RoundSettlement,
  type RuleConfig,
  type SeatIndex,
  type TileId,
  type Wind,
} from '../../core';
import { createHuEvaluator, createMcrHuEvaluator, type HuEvaluator } from '../../algo';
import { HenanRuleSet, McrRuleSet, RuleSetRegistry, type RuleSet } from '../../rules';
import {
  applyAction,
  buildReplayRecord,
  getLegalActions,
  initRound,
  projectPlayerView,
} from '../../engine';
import { BasicAIPlayer, McrAIPlayer, type AIPlayer } from '../../ai';
import {
  WS_CLOSE_CODES,
  WS_CLOSE_REASONS,
  type MatchSummary,
  type RoomPhase,
  type RoomSeatView,
  type RoomStateView,
  type ServerWsMessage,
} from '../../protocol';
import { projectAudioCues } from './audio-cue-projector';
import { RoomProtocolError } from './errors';

export interface RoomClientTransport {
  send(message: ServerWsMessage): void;
  close(code: number, reason: string): void;
}

export interface RoomJoinedResult {
  readonly roomCode: string;
  readonly mySeat: SeatIndex;
  readonly reconnected: boolean;
  readonly roomState: RoomStateView;
  readonly gameState: {
    readonly view: PlayerView;
    readonly matchSummary: MatchSummary;
    readonly isAiThinking: boolean;
  } | null;
  readonly latestReplay: ReplayRecord | null;
}

export interface RoomInstanceOptions {
  readonly roomCode: string;
  readonly selectedPresetId: string | null;
  readonly config: RuleConfig;
  readonly hostToken: string;
  readonly hostNickname: string;
  readonly hostTransport: RoomClientTransport;
  readonly aiDelayMs?: number | readonly [number, number];
  readonly offlineRoomTtlMs?: number;
  readonly seed?: number;
  readonly onDestroyed?: (roomCode: string) => void;
}

type InternalSeat =
  | { readonly kind: 'empty' }
  | { readonly kind: 'bot'; name: string }
  | {
      readonly kind: 'human';
      readonly playerToken: string;
      nickname: string;
      isOnline: boolean;
      isBotTakeover: boolean;
      transport: RoomClientTransport | null;
    };

const DEFAULT_AI_DELAY_RANGE: readonly [number, number] = [500, 900];
const DEFAULT_OFFLINE_ROOM_TTL_MS = 30 * 60 * 1000;
const BOT_SEAT_NAMES: readonly [string, string, string, string] = [
  '机器人·东',
  '机器人·南',
  '机器人·西',
  '机器人·北',
];

function cloneRuleConfig(config: RuleConfig): RuleConfig {
  return { ...config };
}

export function assertValidRoomRuleConfig(config: unknown): RuleConfig {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new RoomProtocolError('INVALID_RULE_CONFIG', 'RuleConfig must be an object');
  }
  const c = config as RuleConfig;
  const booleanFields: readonly (keyof RuleConfig)[] = [
    'includeHonors',
    'includeFlowers',
    'allowChi',
    'enableHun',
    'allowDiscardHun',
    'allowMeldWithHun',
    'enableFourHunWin',
    'allowRobbingKong',
    'allowMultiWin',
    'enablePassRestriction',
    'enableXiaPao',
    'keepKongOnDraw',
  ];
  for (const field of booleanFields) {
    if (typeof c[field] !== 'boolean') {
      throw new RoomProtocolError(
        'INVALID_RULE_CONFIG',
        `RuleConfig.${field} must be a boolean`,
      );
    }
  }

  const baseResult = validateRuleConfig(c);
  const errors = [...baseResult.errors];
  if (!c.enableHun && c.enableFourHunWin) {
    errors.push('enableFourHunWin cannot be true when enableHun is false');
  }
  if (errors.length > 0) {
    throw new RoomProtocolError(
      'INVALID_RULE_CONFIG',
      `Invalid RuleConfig: ${errors.join('; ')}`,
      { errors },
    );
  }
  return cloneRuleConfig(c);
}

function normalizeDelayRange(
  aiDelayMs: number | readonly [number, number] | undefined,
): readonly [number, number] {
  if (aiDelayMs === undefined) {
    return DEFAULT_AI_DELAY_RANGE;
  }
  if (typeof aiDelayMs === 'number') {
    const val = Math.max(0, Math.floor(aiDelayMs));
    return [val, val];
  }
  const min = Math.max(0, Math.floor(aiDelayMs[0]));
  const max = Math.max(min, Math.floor(aiDelayMs[1]));
  return [min, max];
}

function createEmptyMatchSummary(totalRounds: number | null = null): MatchSummary {
  return {
    roundsPlayed: 0,
    totalRounds,
    scores: [0, 0, 0, 0],
    winCounts: [0, 0, 0, 0],
    selfDrawCounts: [0, 0, 0, 0],
    maxSingleRoundGain: [0, 0, 0, 0],
    isMatchComplete: false,
  };
}

function updateMatchSummaryWithSettlement(
  prev: MatchSummary,
  config: RuleConfig,
  settlement: RoundSettlement,
): MatchSummary {
  const roundsPlayed = prev.roundsPlayed + 1;
  const winCounts: [number, number, number, number] = [...prev.winCounts];
  const selfDrawCounts: [number, number, number, number] = [...prev.selfDrawCounts];

  for (const winner of settlement.winners) {
    winCounts[winner.seat] += 1;
    if (settlement.winType === 'self_draw') {
      selfDrawCounts[winner.seat] += 1;
    }
  }

  const maxSingleRoundGain: [number, number, number, number] = [
    Math.max(prev.maxSingleRoundGain[0], settlement.netDeltas[0]),
    Math.max(prev.maxSingleRoundGain[1], settlement.netDeltas[1]),
    Math.max(prev.maxSingleRoundGain[2], settlement.netDeltas[2]),
    Math.max(prev.maxSingleRoundGain[3], settlement.netDeltas[3]),
  ];

  const isMatchComplete =
    config.matchMode === 'fixed' && roundsPlayed >= config.totalRounds;

  return {
    roundsPlayed,
    totalRounds: config.matchMode === 'fixed' ? config.totalRounds : null,
    scores: [...settlement.cumulativeScores],
    winCounts,
    selfDrawCounts,
    maxSingleRoundGain,
    isMatchComplete,
  };
}

function isValidSeatIndex(seat: unknown): seat is SeatIndex {
  return seat === 0 || seat === 1 || seat === 2 || seat === 3;
}

export class RoomInstance {
  readonly roomCode: string;
  readonly createdAt: string;

  private readonly huEvaluator: HuEvaluator;
  private readonly mcrHuEvaluator: HuEvaluator;
  private readonly registry: RuleSetRegistry;
  private readonly delayRange: readonly [number, number];
  private readonly offlineRoomTtlMs: number;
  private readonly onDestroyed?: (roomCode: string) => void;

  private phase: RoomPhase = 'waiting';
  private hostSeat: SeatIndex = 0;
  private selectedPresetId: string | null;
  private config: RuleConfig;
  private seats: [InternalSeat, InternalSeat, InternalSeat, InternalSeat];
  private godModeBySeat: [boolean, boolean, boolean, boolean] = [false, false, false, false];

  private aiPlayers: readonly [AIPlayer, AIPlayer, AIPlayer, AIPlayer];
  private baseSeed: number;
  private activeConfig: RuleConfig | null = null;
  private activeRuleSet: RuleSet | null = null;
  private gameState: GameState | null = null;
  private initialWall: readonly TileId[] = [];
  private roundEvents: GameEvent[] = [];
  private roundStartScores: readonly [number, number, number, number] = [0, 0, 0, 0];
  private roundId = '';

  private matchSummary: MatchSummary = createEmptyMatchSummary();
  private latestReplay: ReplayRecord | null = null;
  private isAiThinking = false;

  private aiTimer: ReturnType<typeof setTimeout> | null = null;
  private offlineCleanupTimer: ReturnType<typeof setTimeout> | null = null;
  private sessionToken = 0;
  private destroyed = false;

  constructor(options: RoomInstanceOptions) {
    this.roomCode = options.roomCode;
    this.createdAt = new Date().toISOString();
    this.selectedPresetId = options.selectedPresetId;
    this.config = assertValidRoomRuleConfig(options.config);
    this.delayRange = normalizeDelayRange(options.aiDelayMs);
    this.offlineRoomTtlMs = options.offlineRoomTtlMs ?? DEFAULT_OFFLINE_ROOM_TTL_MS;
    this.onDestroyed = options.onDestroyed;
    this.baseSeed = options.seed ?? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);

    this.huEvaluator = createHuEvaluator();
    this.mcrHuEvaluator = createMcrHuEvaluator();
    this.registry = new RuleSetRegistry();
    this.registry.register(new HenanRuleSet(this.huEvaluator));
    this.registry.register(new McrRuleSet({ huEvaluator: this.mcrHuEvaluator }));

    this.seats = [
      {
        kind: 'human',
        playerToken: options.hostToken,
        nickname: options.hostNickname,
        isOnline: true,
        isBotTakeover: false,
        transport: options.hostTransport,
      },
      { kind: 'empty' },
      { kind: 'empty' },
      { kind: 'empty' },
    ];

    this.aiPlayers = this.createAiPlayers(this.baseSeed, this.config.ruleSetId);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  getPhase(): RoomPhase {
    return this.phase;
  }

  getHostSeat(): SeatIndex {
    return this.hostSeat;
  }

  getHumanCount(): number {
    let count = 0;
    for (const s of this.seats) {
      if (s.kind === 'human') count += 1;
    }
    return count;
  }

  getOnlineHumanCount(): number {
    let count = 0;
    for (const s of this.seats) {
      if (s.kind === 'human' && s.isOnline) count += 1;
    }
    return count;
  }

  getTakeoverAuthoritySeat(): SeatIndex | null {
    const host = this.seats[this.hostSeat];
    if (host.kind === 'human' && host.isOnline) {
      return this.hostSeat;
    }
    for (let i = 0; i < 4; i++) {
      const seat = this.seats[i];
      if (seat.kind === 'human' && seat.isOnline) {
        return i as SeatIndex;
      }
    }
    return null;
  }

  findSeatByToken(playerToken: string): SeatIndex | null {
    for (let i = 0; i < 4; i++) {
      const seat = this.seats[i];
      if (seat.kind === 'human' && seat.playerToken === playerToken) {
        return i as SeatIndex;
      }
    }
    return null;
  }

  getRoomStateView(): RoomStateView {
    const humanCount = this.getHumanCount();
    const seatViews = this.seats.map((seat, idx) => {
      const s = idx as SeatIndex;
      if (seat.kind === 'empty') {
        return {
          seat: s,
          kind: 'empty',
          name: null,
          isHost: false,
          isOnline: false,
          isBotTakeover: false,
        } satisfies RoomSeatView;
      }
      if (seat.kind === 'bot') {
        return {
          seat: s,
          kind: 'bot',
          name: seat.name,
          isHost: false,
          isOnline: true,
          isBotTakeover: false,
        } satisfies RoomSeatView;
      }
      return {
        seat: s,
        kind: 'human',
        name: seat.nickname,
        isHost: s === this.hostSeat,
        isOnline: seat.isOnline,
        isBotTakeover: seat.isBotTakeover,
      } satisfies RoomSeatView;
    }) as unknown as readonly [RoomSeatView, RoomSeatView, RoomSeatView, RoomSeatView];

    const canStart =
      this.phase === 'waiting' && this.seats.every((seat) => seat.kind !== 'empty');

    return {
      roomCode: this.roomCode,
      phase: this.phase,
      hostSeat: this.hostSeat,
      takeoverAuthoritySeat: this.getTakeoverAuthoritySeat(),
      selectedPresetId: this.selectedPresetId,
      config: cloneRuleConfig(this.config),
      seats: seatViews,
      humanCount,
      canStart,
      godModeAllowed: humanCount === 1,
      createdAt: this.createdAt,
    };
  }

  buildJoinedResult(seat: SeatIndex, reconnected: boolean): RoomJoinedResult {
    const roomState = this.getRoomStateView();
    const gameState =
      this.gameState && this.activeRuleSet
        ? {
            view: this.projectViewForSeat(seat),
            matchSummary: this.matchSummary,
            isAiThinking: this.isAiThinking,
          }
        : null;

    return {
      roomCode: this.roomCode,
      mySeat: seat,
      reconnected,
      roomState,
      gameState,
      latestReplay: this.latestReplay,
    };
  }

  /**
   * Join an existing room (or reconnect if `playerToken` is already bound to a seat).
   */
  join(
    playerToken: string,
    nickname: string,
    transport: RoomClientTransport,
  ): RoomJoinedResult {
    this.assertNotDestroyed();
    const existingSeat = this.findSeatByToken(playerToken);
    if (existingSeat !== null) {
      return this.reconnectSeatInternal(existingSeat, transport, nickname);
    }

    if (this.phase !== 'waiting') {
      throw new RoomProtocolError(
        'ROOM_ALREADY_STARTED',
        '房间已开局，无法作为新玩家加入',
      );
    }

    const emptySeat = this.findFirstEmptySeat();
    if (emptySeat === null) {
      throw new RoomProtocolError('ROOM_FULL', '房间已满员（4/4）');
    }

    this.clearOfflineCleanupTimer();
    this.seats[emptySeat] = {
      kind: 'human',
      playerToken,
      nickname,
      isOnline: true,
      isBotTakeover: false,
      transport,
    };

    // Multi-human rooms strictly disable godMode
    if (this.getHumanCount() >= 2) {
      this.godModeBySeat = [false, false, false, false];
    }

    const joined = this.buildJoinedResult(emptySeat, false);
    this.broadcastRoomState(emptySeat);
    return joined;
  }

  /**
   * Reconnect an existing human seat by `playerToken`.
   */
  reconnect(
    playerToken: string,
    transport: RoomClientTransport,
    nickname?: string,
  ): RoomJoinedResult {
    this.assertNotDestroyed();
    const existingSeat = this.findSeatByToken(playerToken);
    if (existingSeat === null) {
      throw new RoomProtocolError(
        'FORBIDDEN',
        '该玩家令牌未绑定到此房间，无法重连',
      );
    }
    return this.reconnectSeatInternal(existingSeat, transport, nickname);
  }

  private reconnectSeatInternal(
    seat: SeatIndex,
    transport: RoomClientTransport,
    nickname?: string,
  ): RoomJoinedResult {
    const occupant = this.seats[seat];
    if (occupant.kind !== 'human') {
      throw new RoomProtocolError('INTERNAL_ERROR', 'Expected human seat on reconnect');
    }

    this.clearOfflineCleanupTimer();

    // Replace previous socket connection if still attached
    if (occupant.transport && occupant.transport !== transport) {
      const oldTransport = occupant.transport;
      occupant.transport = null;
      oldTransport.close(
        WS_CLOSE_CODES.REPLACED_BY_NEW_CONNECTION,
        WS_CLOSE_REASONS.REPLACED_BY_NEW_CONNECTION,
      );
    }

    const wasBotTakeover = occupant.isBotTakeover;
    occupant.transport = transport;
    occupant.isOnline = true;
    occupant.isBotTakeover = false;
    if (nickname !== undefined) {
      occupant.nickname = nickname;
    }

    // If a bot takeover was active and an async AI timer was pending for this seat, re-evaluate AI lifecycle
    if (wasBotTakeover && this.phase === 'playing') {
      this.clearAiTimer();
      this.sessionToken += 1;
      const nextAiSeat = this.findNextPendingAiSeat();
      if (nextAiSeat === null) {
        this.isAiThinking = false;
      } else {
        this.driveAiLifecycle();
      }
    }

    const joined = this.buildJoinedResult(seat, true);
    this.broadcastRoomState(seat);
    return joined;
  }

  /**
   * Handle unexpected WebSocket disconnect (does NOT destroy room or clear seat).
   */
  handleDisconnect(seat: SeatIndex, transport: RoomClientTransport): void {
    if (this.destroyed) return;
    const occupant = this.seats[seat];
    if (occupant.kind !== 'human' || occupant.transport !== transport) {
      return;
    }

    occupant.transport = null;
    occupant.isOnline = false;

    this.broadcastRoomState();

    if (this.getOnlineHumanCount() === 0 && this.offlineRoomTtlMs > 0) {
      this.scheduleOfflineCleanup();
    }
  }

  /**
   * Voluntary leave by a seated human player.
   */
  leave(seat: SeatIndex): void {
    this.assertNotDestroyed();
    const occupant = this.seats[seat];
    if (occupant.kind !== 'human') {
      return;
    }

    occupant.transport = null;

    if (this.phase === 'waiting' || this.phase === 'match_over') {
      this.seats[seat] = { kind: 'empty' };
    } else {
      // During an active match or round_over, replace leaving human with a bot so remaining players can continue
      this.seats[seat] = { kind: 'bot', name: BOT_SEAT_NAMES[seat] };
    }
    this.godModeBySeat[seat] = false;

    const remainingHumans = this.getHumanCount();
    if (remainingHumans === 0) {
      this.destroy();
      return;
    }

    // Transfer host if the host left (in seat order starting after old host)
    if (seat === this.hostSeat) {
      for (let offset = 1; offset <= 3; offset++) {
        const candidate = ((seat + offset) % 4) as SeatIndex;
        if (this.seats[candidate].kind === 'human') {
          this.hostSeat = candidate;
          break;
        }
      }
    }

    this.broadcastRoomState();

    if (this.getOnlineHumanCount() === 0 && this.offlineRoomTtlMs > 0) {
      this.scheduleOfflineCleanup();
    } else if (this.phase === 'playing') {
      // If the leaving seat became a bot and it's now an AI-controlled turn, drive AI
      const events: GameEvent[] = [];
      this.driveAiLifecycle(events);
      if (events.length > 0) {
        this.pushGameStateToAll(events);
      }
      if (this.isPostRoundPhase()) {
        this.broadcastRoomState();
        this.broadcastLatestReplay();
      }
    }
  }

  updateConfig(
    actorSeat: SeatIndex,
    config: RuleConfig,
    presetId?: string | null,
  ): void {
    this.assertNotDestroyed();
    this.assertHost(actorSeat);
    this.assertWaitingPhase();

    const validated = assertValidRoomRuleConfig(config);
    this.config = validated;
    this.selectedPresetId = presetId === undefined ? null : presetId;
    this.broadcastRoomState();
  }

  addBot(actorSeat: SeatIndex, targetSeat?: SeatIndex): void {
    this.assertNotDestroyed();
    this.assertHost(actorSeat);
    this.assertWaitingPhase();

    let seatToFill: SeatIndex;
    if (targetSeat !== undefined) {
      if (!isValidSeatIndex(targetSeat)) {
        throw new RoomProtocolError('BAD_REQUEST', 'Invalid seat index');
      }
      if (this.seats[targetSeat].kind !== 'empty') {
        throw new RoomProtocolError('SEAT_OCCUPIED', `座位 ${targetSeat} 已被占用`);
      }
      seatToFill = targetSeat;
    } else {
      const empty = this.findFirstEmptySeat();
      if (empty === null) {
        throw new RoomProtocolError('ROOM_FULL', '房间已满，无法添加机器人');
      }
      seatToFill = empty;
    }

    this.seats[seatToFill] = { kind: 'bot', name: BOT_SEAT_NAMES[seatToFill] };
    this.broadcastRoomState();
  }

  fillBots(actorSeat: SeatIndex): void {
    this.assertNotDestroyed();
    this.assertHost(actorSeat);
    this.assertWaitingPhase();

    for (let i = 0; i < 4; i++) {
      const s = i as SeatIndex;
      if (this.seats[s].kind === 'empty') {
        this.seats[s] = { kind: 'bot', name: BOT_SEAT_NAMES[s] };
      }
    }
    this.broadcastRoomState();
  }

  removeBot(actorSeat: SeatIndex, targetSeat: SeatIndex): void {
    this.assertNotDestroyed();
    this.assertHost(actorSeat);
    this.assertWaitingPhase();

    if (!isValidSeatIndex(targetSeat)) {
      throw new RoomProtocolError('BAD_REQUEST', 'Invalid seat index');
    }
    if (this.seats[targetSeat].kind !== 'bot') {
      throw new RoomProtocolError('SEAT_NOT_BOT', `座位 ${targetSeat} 不是机器人`);
    }

    this.seats[targetSeat] = { kind: 'empty' };
    this.broadcastRoomState();
  }

  startMatch(actorSeat: SeatIndex, seed?: number): void {
    this.assertNotDestroyed();
    this.assertHost(actorSeat);
    this.assertWaitingPhase();

    if (!this.seats.every((s) => s.kind !== 'empty')) {
      throw new RoomProtocolError('ROOM_NOT_READY', '房间未满 4 人，无法开局');
    }

    this.startFreshMatchInternal(seed);
  }

  nextRound(actorSeat: SeatIndex, seed?: number): void {
    this.assertNotDestroyed();
    this.assertHost(actorSeat);

    if (
      this.phase !== 'round_over' ||
      !this.gameState ||
      !this.gameState.settlement ||
      !this.activeConfig ||
      !this.activeRuleSet ||
      this.matchSummary.isMatchComplete
    ) {
      throw new RoomProtocolError('ROOM_NOT_READY', '当前状态无法进入下一局');
    }

    this.clearAiTimer();
    this.sessionToken += 1;

    const settlement = this.gameState.settlement;
    const nextRoundIndex = this.gameState.roundIndex + 1;
    const nextSeed = seed ?? ((this.baseSeed + nextRoundIndex * 7919) >>> 0);

    this.startRoundInternal({
      roundIndex: nextRoundIndex,
      seed: nextSeed,
      config: this.activeConfig,
      dealerSeat: settlement.nextDealerSeat,
      prevalentWind: settlement.nextPrevalentWind,
      initialScores: settlement.cumulativeScores,
    });
  }

  restartMatch(
    actorSeat: SeatIndex,
    mode: 'rematch' | 'back_to_waiting',
    seed?: number,
  ): void {
    this.assertNotDestroyed();
    this.assertHost(actorSeat);

    if (this.phase !== 'match_over' && this.phase !== 'round_over') {
      throw new RoomProtocolError('ROOM_NOT_READY', '仅可在结算后重新开局或返回等待席');
    }

    if (mode === 'back_to_waiting') {
      this.clearAiTimer();
      this.sessionToken += 1;
      this.phase = 'waiting';
      this.activeConfig = null;
      this.activeRuleSet = null;
      this.gameState = null;
      this.initialWall = [];
      this.roundEvents = [];
      this.roundStartScores = [0, 0, 0, 0];
      this.roundId = '';
      this.latestReplay = null;
      this.isAiThinking = false;
      this.matchSummary = createEmptyMatchSummary();
      this.broadcastRoomState();
      return;
    }

    if (mode === 'rematch') {
      if (!this.seats.every((s) => s.kind !== 'empty')) {
        throw new RoomProtocolError('ROOM_NOT_READY', '房间未满 4 人，无法再来一场');
      }
      this.startFreshMatchInternal(seed);
      return;
    }

    throw new RoomProtocolError('BAD_REQUEST', `Unsupported restart mode: ${String(mode)}`);
  }

  takeoverSeat(actorSeat: SeatIndex, targetSeat: SeatIndex): void {
    this.assertNotDestroyed();
    if (!isValidSeatIndex(targetSeat)) {
      throw new RoomProtocolError('BAD_REQUEST', 'Invalid seat index');
    }

    const authority = this.getTakeoverAuthoritySeat();
    if (authority === null || actorSeat !== authority) {
      throw new RoomProtocolError('FORBIDDEN', '当前玩家无权触发离线机器人接管');
    }

    const target = this.seats[targetSeat];
    if (target.kind !== 'human' || target.isOnline) {
      throw new RoomProtocolError('SEAT_NOT_OFFLINE', '目标座位不是离线真人，无法接管');
    }

    target.isBotTakeover = true;
    this.broadcastRoomState();

    if (this.phase === 'playing' && this.gameState && this.activeRuleSet) {
      const events: GameEvent[] = [];
      this.driveAiLifecycle(events);
      if (events.length > 0) {
        this.pushGameStateToAll(events);
      }
      if (this.isPostRoundPhase()) {
        this.broadcastRoomState();
        this.broadcastLatestReplay();
      }
    }
  }

  submitAction(actorSeat: SeatIndex, action: Action): void {
    this.assertNotDestroyed();
    if (this.phase !== 'playing' || !this.gameState || !this.activeRuleSet || !this.activeConfig) {
      throw new RoomProtocolError('INVALID_ACTION', '当前不在对局行牌阶段');
    }
    if (!action || typeof action !== 'object' || action.seat !== actorSeat) {
      throw new RoomProtocolError(
        'INVALID_ACTION',
        `动作座位不匹配：连接座位为 ${actorSeat}，提交动作为 ${String(action?.seat)}`,
      );
    }

    let applied: ReturnType<typeof applyAction>;
    try {
      applied = applyAction(this.gameState, action, this.activeRuleSet);
    } catch (err) {
      if (err instanceof MahjongError) {
        throw new RoomProtocolError('INVALID_ACTION', err.message, err.details);
      }
      throw new RoomProtocolError(
        'INVALID_ACTION',
        err instanceof Error ? err.message : '非法对局动作',
      );
    }

    this.clearAiTimer();
    this.isAiThinking = false;
    this.gameState = applied.state;
    this.roundEvents.push(...applied.events);

    const stepEvents: GameEvent[] = [...applied.events];

    if (this.gameState.phase === 'round_over') {
      this.finalizeCompletedRound();
      this.broadcastRoomState();
      this.pushGameStateToAll(stepEvents);
      this.broadcastLatestReplay();
      return;
    }

    this.driveAiLifecycle(stepEvents);
    this.pushGameStateToAll(stepEvents);
    if (this.isPostRoundPhase()) {
      this.broadcastRoomState();
      this.broadcastLatestReplay();
    }
  }

  setGodMode(actorSeat: SeatIndex, enabled: boolean): void {
    this.assertNotDestroyed();
    if (this.getHumanCount() >= 2) {
      throw new RoomProtocolError(
        'GOD_MODE_FORBIDDEN',
        '多人联机对局严禁开启上帝视角',
      );
    }

    this.godModeBySeat[actorSeat] = Boolean(enabled);

    if (this.gameState && this.activeRuleSet) {
      const seat = this.seats[actorSeat];
      if (seat.kind === 'human' && seat.isOnline && seat.transport) {
        const view = this.projectViewForSeat(actorSeat);
        seat.transport.send({
          type: 'game.state',
          payload: {
            view,
            matchSummary: this.matchSummary,
            isAiThinking: this.isAiThinking,
            audioCues: [],
          },
        });
      }
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearAiTimer();
    this.clearOfflineCleanupTimer();
    this.sessionToken += 1;
    this.isAiThinking = false;

    for (const seat of this.seats) {
      if (seat.kind === 'human') {
        seat.transport = null;
      }
    }

    this.onDestroyed?.(this.roomCode);
  }

  // ============================================================================
  // Internal Match & AI Lifecycle
  // ============================================================================

  private startFreshMatchInternal(seed?: number): void {
    const configSnapshot = cloneRuleConfig(this.config);
    const ruleSet = this.registry.get(configSnapshot.ruleSetId);

    this.clearAiTimer();
    this.sessionToken += 1;

    // Enforce anti-cheat godMode invariant on match start
    if (this.getHumanCount() >= 2) {
      this.godModeBySeat = [false, false, false, false];
    }

    this.baseSeed = seed ?? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
    this.activeConfig = configSnapshot;
    this.activeRuleSet = ruleSet;
    this.latestReplay = null;
    this.isAiThinking = false;
    this.matchSummary = createEmptyMatchSummary(
      configSnapshot.matchMode === 'fixed' ? configSnapshot.totalRounds : null,
    );

    this.startRoundInternal({
      roundIndex: 1,
      seed: this.baseSeed,
      config: configSnapshot,
      dealerSeat: 0,
      prevalentWind: 'east',
      initialScores: [0, 0, 0, 0],
    });
  }

  private startRoundInternal(params: {
    readonly roundIndex: number;
    readonly seed: number;
    readonly config: RuleConfig;
    readonly dealerSeat: SeatIndex;
    readonly prevalentWind: Wind;
    readonly initialScores: readonly [number, number, number, number];
  }): void {
    const ruleSet = this.activeRuleSet!;
    this.phase = 'playing';
    this.aiPlayers = this.createAiPlayers(params.seed, params.config.ruleSetId);

    const initialized = initRound(params, ruleSet);
    this.gameState = initialized.state;
    this.initialWall = initialized.initialWall;
    this.roundEvents = [...initialized.events];
    this.roundStartScores = [...params.initialScores];
    this.roundId = `room-${this.roomCode}-round-${params.roundIndex}-${params.seed}`;

    const stepEvents: GameEvent[] = [...initialized.events];

    this.broadcastRoomState();

    if (this.gameState.phase === 'round_over') {
      this.finalizeCompletedRound();
      this.broadcastRoomState();
      this.pushGameStateToAll(stepEvents);
      this.broadcastLatestReplay();
      return;
    }

    this.driveAiLifecycle(stepEvents);
    this.pushGameStateToAll(stepEvents);

    if (this.isPostRoundPhase()) {
      this.broadcastRoomState();
      this.broadcastLatestReplay();
    }
  }

  private isSeatAiControlled(seat: SeatIndex): boolean {
    const occupant = this.seats[seat];
    if (occupant.kind === 'bot') return true;
    if (occupant.kind === 'human' && occupant.isBotTakeover) return true;
    return false;
  }

  private getSeatDisplayName(seat: SeatIndex): string {
    const occupant = this.seats[seat];
    if (occupant.kind === 'human') return occupant.nickname;
    if (occupant.kind === 'bot') return occupant.name;
    return BOT_SEAT_NAMES[seat];
  }

  private createAiPlayers(
    roundSeed: number,
    ruleSetId: RuleConfig['ruleSetId'],
  ): readonly [AIPlayer, AIPlayer, AIPlayer, AIPlayer] {
    return [0, 1, 2, 3].map((seat) => {
      const s = seat as SeatIndex;
      if (ruleSetId === 'mcr') {
        return new McrAIPlayer(this.mcrHuEvaluator, {
          id: `room-${this.roomCode}-mcr-ai-${s}`,
          name: this.getSeatDisplayName(s),
        });
      }
      return new BasicAIPlayer(this.huEvaluator, {
        id: `room-${this.roomCode}-ai-${s}`,
        name: this.getSeatDisplayName(s),
        seed: (roundSeed + (s + 1) * 997) >>> 0,
      });
    }) as unknown as readonly [AIPlayer, AIPlayer, AIPlayer, AIPlayer];
  }

  private isSyncAiMode(): boolean {
    return this.delayRange[0] === 0 && this.delayRange[1] === 0;
  }

  private sampleAiDelay(): number {
    const [min, max] = this.delayRange;
    if (min === max) return min;
    return min + Math.floor(Math.random() * (max - min + 1));
  }

  /**
   * Determines which AI-controlled seat should act next, or null if waiting for human(s) or round over.
   */
  private findNextPendingAiSeat(): SeatIndex | null {
    const state = this.gameState;
    const ruleSet = this.activeRuleSet;
    if (!state || !ruleSet) return null;

    switch (state.phase) {
      case 'round_over':
        return null;

      case 'xiapao': {
        // Wait for all non-AI-controlled human seats to pick xiapao first so AI choices are never leaked early
        for (let i = 0; i < 4; i++) {
          const s = i as SeatIndex;
          if (!this.isSeatAiControlled(s) && state.players[s].xiapao === null) {
            return null;
          }
        }
        for (let i = 0; i < 4; i++) {
          const s = i as SeatIndex;
          if (this.isSeatAiControlled(s) && state.players[s].xiapao === null) {
            return s;
          }
        }
        return null;
      }

      case 'playing_turn': {
        return this.isSeatAiControlled(state.turnSeat) ? state.turnSeat : null;
      }

      case 'awaiting_claim':
      case 'awaiting_rob_kong': {
        // Wait for all eligible non-AI-controlled human seats first
        for (let i = 0; i < 4; i++) {
          const s = i as SeatIndex;
          if (this.isSeatAiControlled(s)) continue;
          if (getLegalActions(state, s, ruleSet).length > 0) {
            return null;
          }
        }

        const sourceSeat = state.pendingClaim?.sourceSeat ?? 0;
        for (let offset = 1; offset <= 3; offset++) {
          const s = ((sourceSeat + offset) % 4) as SeatIndex;
          if (!this.isSeatAiControlled(s)) continue;
          if (getLegalActions(state, s, ruleSet).length > 0) {
            return s;
          }
        }
        return null;
      }
    }
  }

  private executeSingleAiStep(seat: SeatIndex): readonly GameEvent[] {
    if (!this.gameState || !this.activeRuleSet) return [];

    if (this.gameState.phase === 'xiapao') {
      const emitted: GameEvent[] = [];
      for (let i = 0; i < 4; i++) {
        const s = i as SeatIndex;
        if (!this.isSeatAiControlled(s)) continue;
        if (this.gameState.phase !== 'xiapao') break;
        if (this.gameState.players[s].xiapao !== null) continue;

        const viewForAi = projectPlayerView(this.gameState, s, {
          ruleSet: this.activeRuleSet,
          godMode: false,
        });
        const pao = this.aiPlayers[s].chooseXiaPao(viewForAi);
        const applied = applyAction(
          this.gameState,
          { type: 'select_xiapao', seat: s, pao },
          this.activeRuleSet,
        );
        this.gameState = applied.state;
        this.roundEvents.push(...applied.events);
        emitted.push(...applied.events);
      }
      return emitted;
    }

    const viewForAi = projectPlayerView(this.gameState, seat, {
      ruleSet: this.activeRuleSet,
      godMode: false,
    });
    const aiAction = this.aiPlayers[seat].chooseAction(viewForAi);
    const applied = applyAction(this.gameState, aiAction, this.activeRuleSet);
    this.gameState = applied.state;
    this.roundEvents.push(...applied.events);
    return applied.events;
  }

  private driveAiLifecycle(outEvents?: GameEvent[]): void {
    if (this.destroyed || !this.gameState || !this.activeRuleSet) return;

    if (this.isSyncAiMode()) {
      let guard = 0;
      while (this.gameState && this.gameState.phase !== 'round_over') {
        const nextAiSeat = this.findNextPendingAiSeat();
        if (nextAiSeat === null) {
          break;
        }
        guard += 1;
        if (guard > 1000) {
          throw new MahjongError(
            'INTERNAL_INVARIANT_VIOLATION',
            'Exceeded synchronous AI step limit in RoomInstance',
          );
        }
        const emitted = this.executeSingleAiStep(nextAiSeat);
        if (outEvents) {
          outEvents.push(...emitted);
        }
      }

      this.isAiThinking = false;
      if (this.gameState?.phase === 'round_over') {
        this.finalizeCompletedRound();
      }
      return;
    }

    // Async mode
    if (this.aiTimer !== null) {
      return;
    }

    const nextAiSeat = this.findNextPendingAiSeat();
    if (nextAiSeat === null) {
      this.isAiThinking = false;
      return;
    }

    this.isAiThinking = true;
    const token = this.sessionToken;
    const delay = this.sampleAiDelay();

    this.aiTimer = setTimeout(() => {
      this.aiTimer = null;
      if (this.destroyed || token !== this.sessionToken) {
        return;
      }
      if (!this.gameState || !this.activeRuleSet) {
        this.isAiThinking = false;
        return;
      }

      const aiSeat = this.findNextPendingAiSeat();
      const emitted: GameEvent[] = [];
      if (aiSeat !== null) {
        emitted.push(...this.executeSingleAiStep(aiSeat));
      }

      if (this.gameState.phase === 'round_over') {
        this.isAiThinking = false;
        this.finalizeCompletedRound();
        this.broadcastRoomState();
        this.pushGameStateToAll(emitted);
        this.broadcastLatestReplay();
      } else {
        this.driveAiLifecycle();
        this.pushGameStateToAll(emitted);
      }
    }, delay);
  }

  private finalizeCompletedRound(): void {
    const state = this.gameState;
    const config = this.activeConfig;
    if (!state || !config || state.phase !== 'round_over' || !state.settlement) {
      return;
    }

    const settlement = state.settlement;
    this.isAiThinking = false;
    this.matchSummary = updateMatchSummaryWithSettlement(
      this.matchSummary,
      config,
      settlement,
    );
    this.phase = this.matchSummary.isMatchComplete ? 'match_over' : 'round_over';

    const playersMeta = [0, 1, 2, 3].map((seat) => {
      const s = seat as SeatIndex;
      const occupant = this.seats[s];
      return {
        seat: s,
        name: this.getSeatDisplayName(s),
        isAI: occupant.kind !== 'human',
        initialScore: this.roundStartScores[s],
      } satisfies ReplayPlayerMeta;
    }) as unknown as readonly [
      ReplayPlayerMeta,
      ReplayPlayerMeta,
      ReplayPlayerMeta,
      ReplayPlayerMeta,
    ];

    this.latestReplay = buildReplayRecord({
      roundId: this.roundId,
      roundIndex: state.roundIndex,
      seed: state.seed,
      config: state.config,
      dealerSeat: state.dealerSeat,
      prevalentWind: state.prevalentWind,
      seatWinds: state.seatWinds,
      players: playersMeta,
      initialWall: this.initialWall,
      events: this.roundEvents,
      settlement,
    });
  }

  private isGodModeActiveForSeat(seat: SeatIndex): boolean {
    if (this.getHumanCount() >= 2) {
      return false;
    }
    return this.godModeBySeat[seat];
  }

  private projectViewForSeat(seat: SeatIndex): PlayerView {
    return projectPlayerView(this.gameState!, seat, {
      ruleSet: this.activeRuleSet!,
      godMode: this.isGodModeActiveForSeat(seat),
    });
  }

  private broadcastRoomState(excludeSeat?: SeatIndex): void {
    const roomState = this.getRoomStateView();
    const message: ServerWsMessage = {
      type: 'room.state',
      payload: { roomState },
    };

    for (let i = 0; i < 4; i++) {
      if (i === excludeSeat) continue;
      const occupant = this.seats[i];
      if (occupant.kind === 'human' && occupant.isOnline && occupant.transport) {
        occupant.transport.send(message);
      }
    }
  }

  private pushGameStateToAll(events: readonly GameEvent[]): void {
    if (!this.gameState || !this.activeRuleSet) return;

    for (let i = 0; i < 4; i++) {
      const s = i as SeatIndex;
      const occupant = this.seats[s];
      if (occupant.kind === 'human' && occupant.isOnline && occupant.transport) {
        const view = this.projectViewForSeat(s);
        const audioCues = projectAudioCues(events, view, s);
        occupant.transport.send({
          type: 'game.state',
          payload: {
            view,
            matchSummary: this.matchSummary,
            isAiThinking: this.isAiThinking,
            audioCues,
          },
        });
      }
    }
  }

  private broadcastLatestReplay(): void {
    if (!this.latestReplay) return;
    const message: ServerWsMessage = {
      type: 'game.replay',
      payload: { replay: this.latestReplay },
    };

    for (const occupant of this.seats) {
      if (occupant.kind === 'human' && occupant.isOnline && occupant.transport) {
        occupant.transport.send(message);
      }
    }
  }

  private findFirstEmptySeat(): SeatIndex | null {
    for (let i = 0; i < 4; i++) {
      if (this.seats[i].kind === 'empty') {
        return i as SeatIndex;
      }
    }
    return null;
  }

  private isPostRoundPhase(): boolean {
    return this.phase === 'round_over' || this.phase === 'match_over';
  }

  private assertNotDestroyed(): void {
    if (this.destroyed) {
      throw new RoomProtocolError('ROOM_NOT_FOUND', '房间已关闭');
    }
  }

  private assertHost(actorSeat: SeatIndex): void {
    if (actorSeat !== this.hostSeat) {
      throw new RoomProtocolError('FORBIDDEN', '仅房主可执行此操作');
    }
  }

  private assertWaitingPhase(): void {
    if (this.phase !== 'waiting') {
      throw new RoomProtocolError('ROOM_NOT_WAITING', '仅在等待席阶段允许此操作');
    }
  }

  private clearAiTimer(): void {
    if (this.aiTimer !== null) {
      clearTimeout(this.aiTimer);
      this.aiTimer = null;
    }
  }

  private scheduleOfflineCleanup(): void {
    this.clearOfflineCleanupTimer();
    this.offlineCleanupTimer = setTimeout(() => {
      this.offlineCleanupTimer = null;
      if (!this.destroyed && this.getOnlineHumanCount() === 0) {
        this.destroy();
      }
    }, this.offlineRoomTtlMs);
    this.offlineCleanupTimer.unref?.();
  }

  private clearOfflineCleanupTimer(): void {
    if (this.offlineCleanupTimer !== null) {
      clearTimeout(this.offlineCleanupTimer);
      this.offlineCleanupTimer = null;
    }
  }
}
