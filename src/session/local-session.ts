import {
  assertValidRuleConfig,
  MahjongError,
  type Action,
  type GameEvent,
  type GameState,
  type PlayerView,
  type ReplayController,
  type ReplayPlayerMeta,
  type ReplayRecord,
  type RoundSettlement,
  type RuleConfig,
  type SeatIndex,
  type TileId,
  type Wind,
} from '../core';
import { createHuEvaluator, createMcrHuEvaluator, type HuEvaluator } from '../algo';
import { HenanRuleSet, McrRuleSet, RuleSetRegistry, type RuleSet } from '../rules';
import {
  applyAction,
  buildReplayRecord,
  getLegalActions,
  initRound,
  projectPlayerView,
  ReplayPlayer,
} from '../engine';
import { BasicAIPlayer, McrAIPlayer, type AIPlayer } from '../ai';
import type {
  GameSession,
  GameSessionSnapshot,
  MatchSummary,
  SessionListener,
} from './types';

export interface LocalGameSessionOptions {
  readonly aiDelayMs?: number | readonly [number, number];
  readonly playerNames?: readonly [string, string, string, string];
}

const DEFAULT_AI_DELAY_RANGE: readonly [number, number] = [500, 900];
const DEFAULT_AI_SEAT_NAMES: readonly [string, string, string, string] = [
  '东家AI',
  '南家AI',
  '西家AI',
  '北家AI',
];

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

export class LocalGameSession implements GameSession {
  private readonly huEvaluator: HuEvaluator;
  private readonly mcrHuEvaluator: HuEvaluator;
  private readonly registry: RuleSetRegistry;
  private readonly delayRange: readonly [number, number];
  private readonly customPlayerNames?: readonly [string, string, string, string];
  private readonly listeners = new Set<SessionListener>();

  private aiPlayers: readonly [AIPlayer, AIPlayer, AIPlayer, AIPlayer];
  private humanSeat: SeatIndex = 0;
  private godMode = false;
  private baseSeed = 1;

  private activeConfig: RuleConfig | null = null;
  private activeRuleSet: RuleSet | null = null;
  private gameState: GameState | null = null;
  private initialWall: readonly TileId[] = [];
  private roundEvents: GameEvent[] = [];
  private roundStartScores: readonly [number, number, number, number] = [0, 0, 0, 0];
  private roundId = '';

  private matchSummary: MatchSummary = createEmptyMatchSummary();
  private latestReplay: ReplayRecord | null = null;
  private currentView: PlayerView | null = null;
  private isAiThinking = false;
  private snapshot: GameSessionSnapshot;

  private aiTimer: ReturnType<typeof setTimeout> | null = null;
  private sessionToken = 0;
  private disposed = false;

  constructor(options?: LocalGameSessionOptions) {
    this.huEvaluator = createHuEvaluator();
    this.mcrHuEvaluator = createMcrHuEvaluator();
    this.registry = new RuleSetRegistry();
    this.registry.register(new HenanRuleSet(this.huEvaluator));
    this.registry.register(new McrRuleSet({ huEvaluator: this.mcrHuEvaluator }));

    this.delayRange = normalizeDelayRange(options?.aiDelayMs);
    this.customPlayerNames = options?.playerNames;
    this.aiPlayers = this.createAiPlayers(1, 'henan');

    this.snapshot = {
      view: null,
      matchSummary: this.matchSummary,
      latestReplay: null,
      isAiThinking: false,
    };
  }

  getSnapshot(): GameSessionSnapshot {
    return this.snapshot;
  }

  subscribe(listener: SessionListener): () => void {
    if (this.disposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  startNewMatch(
    config: RuleConfig,
    options?: { seed?: number; humanSeat?: SeatIndex },
  ): void {
    this.assertNotDisposed();
    assertValidRuleConfig(config);
    const ruleSet = this.registry.get(config.ruleSetId);

    this.clearAiTimer();
    this.sessionToken += 1;

    this.humanSeat = options?.humanSeat ?? 0;
    this.baseSeed = options?.seed ?? (Date.now() >>> 0);
    this.activeConfig = config;
    this.activeRuleSet = ruleSet;
    this.latestReplay = null;
    this.isAiThinking = false;
    this.matchSummary = createEmptyMatchSummary(
      config.matchMode === 'fixed' ? config.totalRounds : null,
    );

    this.startRoundInternal({
      roundIndex: 1,
      seed: this.baseSeed,
      config,
      dealerSeat: 0,
      prevalentWind: 'east',
      initialScores: [0, 0, 0, 0],
    });
  }

  startNextRound(seed?: number): void {
    this.assertNotDisposed();
    if (!this.gameState || !this.activeConfig || !this.activeRuleSet) {
      throw new MahjongError('INVALID_PHASE', 'Cannot start next round without an active match');
    }
    if (this.gameState.phase !== 'round_over' || !this.gameState.settlement) {
      throw new MahjongError(
        'INVALID_PHASE',
        `Cannot start next round during phase '${this.gameState.phase}'`,
      );
    }
    if (this.matchSummary.isMatchComplete) {
      throw new MahjongError('INVALID_PHASE', 'Match is already complete');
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

  submitHumanAction(action: Action): void {
    this.assertNotDisposed();
    if (!this.gameState || !this.activeRuleSet || !this.activeConfig) {
      throw new MahjongError('INVALID_PHASE', 'No active round to submit action');
    }
    if (action.seat !== this.humanSeat) {
      throw new MahjongError(
        'INVALID_ACTION',
        `Human seat is ${this.humanSeat}, cannot submit action for seat ${action.seat}`,
        { humanSeat: this.humanSeat, action },
      );
    }

    this.clearAiTimer();
    this.isAiThinking = false;

    const applied = applyAction(this.gameState, action, this.activeRuleSet);
    this.gameState = applied.state;
    this.roundEvents.push(...applied.events);

    // After human selects xiapao, let all 3 AIs choose their xiapao and reveal/deal immediately
    if (
      this.gameState.phase === 'xiapao' &&
      this.gameState.players[this.humanSeat].xiapao !== null
    ) {
      this.applyRemainingAiXiaPao();
    }

    if (this.gameState.phase === 'round_over') {
      this.finalizeCompletedRound();
      this.publishSnapshot();
      return;
    }

    this.driveAiLifecycle();
    this.publishSnapshot();
  }

  setGodMode(enabled: boolean): void {
    this.assertNotDisposed();
    this.godMode = enabled;
    if (this.gameState && this.activeRuleSet) {
      this.currentView = projectPlayerView(this.gameState, this.humanSeat, {
        ruleSet: this.activeRuleSet,
        godMode: this.godMode,
      });
    }
    this.publishSnapshot();
  }

  createReplayController(record: ReplayRecord): ReplayController {
    this.assertNotDisposed();
    const ruleSet = this.registry.get(record.config.ruleSetId);
    return new ReplayPlayer(record, ruleSet);
  }

  resetMatch(): void {
    this.assertNotDisposed();
    this.clearAiTimer();
    this.sessionToken += 1;

    this.activeConfig = null;
    this.activeRuleSet = null;
    this.gameState = null;
    this.initialWall = [];
    this.roundEvents = [];
    this.roundStartScores = [0, 0, 0, 0];
    this.roundId = '';
    this.latestReplay = null;
    this.currentView = null;
    this.isAiThinking = false;
    this.matchSummary = createEmptyMatchSummary();

    this.publishSnapshot();
  }

  dispose(): void {
    if (this.disposed) return;
    this.clearAiTimer();
    this.sessionToken += 1;
    this.disposed = true;
    this.isAiThinking = false;
    this.listeners.clear();
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new MahjongError('INVALID_PHASE', 'LocalGameSession has been disposed');
    }
  }

  private isSyncAiMode(): boolean {
    return this.delayRange[0] === 0 && this.delayRange[1] === 0;
  }

  private sampleAiDelay(): number {
    const [min, max] = this.delayRange;
    if (min === max) return min;
    return min + Math.floor(Math.random() * (max - min + 1));
  }

  private getPlayerName(seat: SeatIndex): string {
    if (this.customPlayerNames) {
      return this.customPlayerNames[seat];
    }
    return seat === this.humanSeat ? '你' : DEFAULT_AI_SEAT_NAMES[seat];
  }

  private createAiPlayers(
    roundSeed: number,
    ruleSetId: RuleConfig['ruleSetId'],
  ): readonly [AIPlayer, AIPlayer, AIPlayer, AIPlayer] {
    return [0, 1, 2, 3].map((seat) => {
      const s = seat as SeatIndex;
      if (ruleSetId === 'mcr') {
        return new McrAIPlayer(this.mcrHuEvaluator, {
          id: `mcr-ai-seat-${s}`,
          name: this.getPlayerName(s),
        });
      }
      return new BasicAIPlayer(this.huEvaluator, {
        id: `ai-seat-${s}`,
        name: this.getPlayerName(s),
        seed: (roundSeed + (s + 1) * 997) >>> 0,
      });
    }) as unknown as readonly [AIPlayer, AIPlayer, AIPlayer, AIPlayer];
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
    this.aiPlayers = this.createAiPlayers(params.seed, params.config.ruleSetId);

    const initialized = initRound(params, ruleSet);
    this.gameState = initialized.state;
    this.initialWall = initialized.initialWall;
    this.roundEvents = [...initialized.events];
    this.roundStartScores = [...params.initialScores];
    this.roundId = `round-${params.roundIndex}-${params.seed}`;

    this.driveAiLifecycle();
    this.publishSnapshot();
  }

  private applyRemainingAiXiaPao(): void {
    if (!this.gameState || !this.activeRuleSet) return;
    for (let i = 0; i < 4; i++) {
      const seat = i as SeatIndex;
      if (seat === this.humanSeat) continue;
      if (this.gameState.phase !== 'xiapao') break;
      if (this.gameState.players[seat].xiapao !== null) continue;

      const viewForAi = projectPlayerView(this.gameState, seat, {
        ruleSet: this.activeRuleSet,
        godMode: false,
      });
      const pao = this.aiPlayers[seat].chooseXiaPao(viewForAi);
      const applied = applyAction(
        this.gameState,
        { type: 'select_xiapao', seat, pao },
        this.activeRuleSet,
      );
      this.gameState = applied.state;
      this.roundEvents.push(...applied.events);
    }
  }

  /**
   * Determines which AI seat should act next, or null if waiting for human or round is over.
   */
  private findNextPendingAiSeat(): SeatIndex | null {
    const state = this.gameState;
    const ruleSet = this.activeRuleSet;
    if (!state || !ruleSet) return null;

    switch (state.phase) {
      case 'round_over':
        return null;

      case 'xiapao': {
        // Wait for human to choose xiapao first so AI choices are never leaked early.
        if (state.players[this.humanSeat].xiapao === null) {
          return null;
        }
        for (let i = 0; i < 4; i++) {
          const seat = i as SeatIndex;
          if (seat !== this.humanSeat && state.players[seat].xiapao === null) {
            return seat;
          }
        }
        return null;
      }

      case 'playing_turn': {
        return state.turnSeat === this.humanSeat ? null : state.turnSeat;
      }

      case 'awaiting_claim':
      case 'awaiting_rob_kong': {
        // Wait for human decision first if human has eligible pending actions
        const humanLegal = getLegalActions(state, this.humanSeat, ruleSet);
        if (humanLegal.length > 0) {
          return null;
        }

        const sourceSeat = state.pendingClaim?.sourceSeat ?? 0;
        for (let offset = 1; offset <= 3; offset++) {
          const seat = ((sourceSeat + offset) % 4) as SeatIndex;
          if (seat === this.humanSeat) continue;
          const legal = getLegalActions(state, seat, ruleSet);
          if (legal.length > 0) {
            return seat;
          }
        }
        return null;
      }
    }
  }

  private executeSingleAiStep(seat: SeatIndex): void {
    if (!this.gameState || !this.activeRuleSet) return;
    if (this.gameState.phase === 'xiapao') {
      this.applyRemainingAiXiaPao();
      return;
    }

    const viewForAi = projectPlayerView(this.gameState, seat, {
      ruleSet: this.activeRuleSet,
      godMode: false,
    });
    const aiAction = this.aiPlayers[seat].chooseAction(viewForAi);
    const applied = applyAction(this.gameState, aiAction, this.activeRuleSet);
    this.gameState = applied.state;
    this.roundEvents.push(...applied.events);
  }

  private driveAiLifecycle(): void {
    if (!this.gameState || !this.activeRuleSet) return;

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
            'Exceeded synchronous AI step limit in LocalGameSession',
          );
        }
        this.executeSingleAiStep(nextAiSeat);
      }

      this.isAiThinking = false;
      if (this.gameState?.phase === 'round_over') {
        this.finalizeCompletedRound();
      }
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
      if (this.disposed || token !== this.sessionToken) {
        return;
      }
      if (!this.gameState || !this.activeRuleSet) {
        this.isAiThinking = false;
        this.publishSnapshot();
        return;
      }

      const aiSeat = this.findNextPendingAiSeat();
      if (aiSeat !== null) {
        this.executeSingleAiStep(aiSeat);
      }

      if (this.gameState.phase === 'round_over') {
        this.isAiThinking = false;
        this.finalizeCompletedRound();
      } else {
        this.driveAiLifecycle();
      }

      this.publishSnapshot();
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

    const playersMeta = [0, 1, 2, 3].map((seat) => {
      const s = seat as SeatIndex;
      return {
        seat: s,
        name: this.getPlayerName(s),
        isAI: s !== this.humanSeat,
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

  private publishSnapshot(): void {
    if (this.gameState && this.activeRuleSet) {
      this.currentView = projectPlayerView(this.gameState, this.humanSeat, {
        ruleSet: this.activeRuleSet,
        godMode: this.godMode,
      });
    } else {
      this.currentView = null;
    }

    this.snapshot = {
      view: this.currentView,
      matchSummary: this.matchSummary,
      latestReplay: this.latestReplay,
      isAiThinking: this.isAiThinking,
    };

    for (const listener of Array.from(this.listeners)) {
      listener(this.snapshot);
    }
  }

  private clearAiTimer(): void {
    if (this.aiTimer !== null) {
      clearTimeout(this.aiTimer);
      this.aiTimer = null;
    }
  }
}

export function createLocalGameSession(
  options?: LocalGameSessionOptions,
): LocalGameSession {
  return new LocalGameSession(options);
}
