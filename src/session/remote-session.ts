import {
  type Action,
  type PlayerView,
  type ReplayController,
  type ReplayRecord,
  type RuleConfig,
  type SeatIndex,
} from '../core';
import { createHuEvaluator, createMcrHuEvaluator } from '../algo';
import { HenanRuleSet, McrRuleSet, RuleSetRegistry } from '../rules';
import { ReplayPlayer } from '../engine';
import {
  WS_CLOSE_CODES,
  type ClientWsMessage,
  type ProtocolErrorCode,
  type RoomStateView,
  type ServerWsMessage,
} from '../protocol';
import type { MatchSummary } from './types';
import type {
  AudioCueListener,
  RemoteConnectionState,
  RemoteRoomSession,
  RemoteRoomSessionListener,
  RemoteSessionError,
  RemoteSessionSnapshot,
} from './remote-types';

const PLAYER_TOKEN_STORAGE_KEY = 'mahjong_player_token';
const PLAYER_NICKNAME_STORAGE_KEY = 'mahjong_player_nickname';

const HEARTBEAT_INTERVAL_MS = 20_000;
const INITIAL_RECONNECT_DELAY_MS = 800;
const MAX_RECONNECT_DELAY_MS = 10_000;
const REQUEST_TIMEOUT_MS = 12_000;

export interface RemoteRoomSessionOptions {
  readonly wsUrl?: string;
  readonly playerToken?: string;
  readonly nickname?: string;
  readonly heartbeatIntervalMs?: number;
}

interface PendingWaiter {
  readonly expectedTypes: ReadonlySet<ServerWsMessage['type']>;
  readonly resolve: () => void;
  readonly reject: (err: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

function generateUuidV4(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function loadOrCreatePlayerToken(explicit?: string): string {
  if (explicit && explicit.trim().length > 0) {
    return explicit.trim();
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(PLAYER_TOKEN_STORAGE_KEY);
      if (existing && existing.trim().length > 0) {
        return existing.trim();
      }
      const created = generateUuidV4();
      localStorage.setItem(PLAYER_TOKEN_STORAGE_KEY, created);
      return created;
    }
  } catch {
    // ignore storage errors
  }
  return generateUuidV4();
}

function loadStoredNickname(explicit?: string): string {
  if (explicit !== undefined) {
    return explicit.trim();
  }
  try {
    if (typeof localStorage !== 'undefined') {
      return (localStorage.getItem(PLAYER_NICKNAME_STORAGE_KEY) ?? '').trim();
    }
  } catch {
    // ignore storage errors
  }
  return '';
}

function saveStoredNickname(nickname: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PLAYER_NICKNAME_STORAGE_KEY, nickname);
    }
  } catch {
    // ignore storage errors
  }
}

function resolveDefaultWsUrl(): string {
  if (typeof globalThis.location !== 'undefined' && globalThis.location.host) {
    const protocol = globalThis.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${globalThis.location.host}/ws`;
  }
  return 'ws://localhost:3001/ws';
}

export class RemoteGameSession implements RemoteRoomSession {
  private readonly wsUrl: string;
  private readonly heartbeatIntervalMs: number;
  private readonly registry: RuleSetRegistry;
  private readonly listeners = new Set<RemoteRoomSessionListener>();
  private readonly audioCueListeners = new Set<AudioCueListener>();
  private readonly pendingWaiters = new Map<string, PendingWaiter>();

  private ws: WebSocket | null = null;
  private connectPromise: Promise<void> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private requestSeq = 0;
  private disposed = false;

  private activeRoomCode: string | null = null;
  private connectionState: RemoteConnectionState = 'disconnected';
  private playerToken: string;
  private nickname: string;
  private roomState: RoomStateView | null = null;
  private mySeat: SeatIndex | null = null;
  private view: PlayerView | null = null;
  private matchSummary: MatchSummary | null = null;
  private latestReplay: ReplayRecord | null = null;
  private isAiThinking = false;
  private lastError: RemoteSessionError | null = null;

  private snapshot: RemoteSessionSnapshot;

  constructor(options: RemoteRoomSessionOptions = {}) {
    this.wsUrl = options.wsUrl ?? resolveDefaultWsUrl();
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
    this.playerToken = loadOrCreatePlayerToken(options.playerToken);
    this.nickname = loadStoredNickname(options.nickname);

    const huEvaluator = createHuEvaluator();
    const mcrHuEvaluator = createMcrHuEvaluator();
    this.registry = new RuleSetRegistry();
    this.registry.register(new HenanRuleSet(huEvaluator));
    this.registry.register(new McrRuleSet({ huEvaluator: mcrHuEvaluator }));

    this.snapshot = this.buildSnapshot();
  }

  getSnapshot(): RemoteSessionSnapshot {
    return this.snapshot;
  }

  subscribe(listener: RemoteRoomSessionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeAudioCues(listener: AudioCueListener): () => void {
    this.audioCueListeners.add(listener);
    return () => {
      this.audioCueListeners.delete(listener);
    };
  }

  setNickname(nickname: string): void {
    const trimmed = nickname.trim().slice(0, 16);
    if (trimmed === this.nickname) return;
    this.nickname = trimmed;
    saveStoredNickname(trimmed);
    this.publishSnapshot();
  }

  async connect(): Promise<void> {
    if (this.disposed) {
      throw new Error('RemoteGameSession has been disposed');
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.clearReconnectTimer();
    this.connectionState = this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting';
    this.publishSnapshot();

    this.connectPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.reconnectAttempt = 0;
        this.connectionState = 'connected';
        this.connectPromise = null;
        this.startHeartbeat();
        this.publishSnapshot();

        if (!settled) {
          settled = true;
          resolve();
        }
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        if (typeof event.data !== 'string') return;
        this.handleRawMessage(event.data);
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        if (!settled) {
          settled = true;
          this.connectPromise = null;
          this.connectionState = 'disconnected';
          this.setError('INTERNAL_ERROR', '无法连接到麻将联机服务器，请确认后端服务已启动');
          reject(new Error('WebSocket connection failed'));
        }
      };

      ws.onclose = (closeEvent) => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.connectPromise = null;
        this.stopHeartbeat();
        this.rejectAllWaiters('连接已断开');

        if (!settled) {
          settled = true;
          reject(new Error(`WebSocket closed before open (${closeEvent.code})`));
        }

        if (this.disposed) {
          this.connectionState = 'disconnected';
          this.publishSnapshot();
          return;
        }

        if (closeEvent.code === WS_CLOSE_CODES.REPLACED_BY_NEW_CONNECTION) {
          this.connectionState = 'disconnected';
          this.setError(
            'FORBIDDEN',
            '当前账号已在其他标签页或窗口重连，本页面连接已断开',
          );
          return;
        }

        if (this.activeRoomCode) {
          this.scheduleReconnect();
        } else {
          this.connectionState = 'disconnected';
          this.publishSnapshot();
        }
      };
    });

    return this.connectPromise;
  }

  async createRoom(options?: {
    readonly presetId?: string;
    readonly nickname?: string;
  }): Promise<void> {
    const nick = this.resolveAndStoreNickname(options?.nickname);
    await this.connect();
    await this.sendAndWait(
      'room.create',
      {
        playerToken: this.playerToken,
        nickname: nick,
        ...(options?.presetId ? { presetId: options.presetId } : {}),
      },
      ['room.joined'],
    );
  }

  async joinRoom(roomCode: string, nickname?: string): Promise<void> {
    const normalizedCode = roomCode.trim().toUpperCase();
    const nick = this.resolveAndStoreNickname(nickname);
    await this.connect();
    await this.sendAndWait(
      'room.join',
      {
        roomCode: normalizedCode,
        playerToken: this.playerToken,
        nickname: nick,
      },
      ['room.joined'],
    );
  }

  async reconnectRoom(roomCode: string, nickname?: string): Promise<void> {
    const normalizedCode = roomCode.trim().toUpperCase();
    if (nickname !== undefined) {
      this.setNickname(nickname);
    }
    await this.connect();
    await this.sendAndWait(
      'room.reconnect',
      {
        roomCode: normalizedCode,
        playerToken: this.playerToken,
        ...(this.nickname ? { nickname: this.nickname } : {}),
      },
      ['room.joined'],
    );
  }

  async leaveRoom(): Promise<void> {
    this.activeRoomCode = null;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.resetRoomData();
      this.publishSnapshot();
      return;
    }
    try {
      await this.sendAndWait('room.leave', {}, ['room.closed']);
    } finally {
      this.resetRoomData();
      this.publishSnapshot();
    }
  }

  async updateConfig(config: RuleConfig, presetId?: string | null): Promise<void> {
    await this.sendFireAndForget('room.update_config', {
      config,
      ...(presetId !== undefined ? { presetId } : {}),
    });
  }

  async addBot(seat?: SeatIndex): Promise<void> {
    await this.sendFireAndForget('room.add_bot', seat !== undefined ? { seat } : {});
  }

  async fillBots(): Promise<void> {
    await this.sendFireAndForget('room.fill_bots', {});
  }

  async removeBot(seat: SeatIndex): Promise<void> {
    await this.sendFireAndForget('room.remove_bot', { seat });
  }

  async startMatch(): Promise<void> {
    await this.sendFireAndForget('room.start_match', {});
  }

  async nextRound(): Promise<void> {
    await this.sendFireAndForget('room.next_round', {});
  }

  async restartMatch(mode: 'rematch' | 'back_to_waiting'): Promise<void> {
    await this.sendFireAndForget('room.restart_match', { mode });
  }

  async takeoverSeat(seat: SeatIndex): Promise<void> {
    await this.sendFireAndForget('room.takeover_seat', { seat });
  }

  async submitAction(action: Action): Promise<void> {
    await this.sendFireAndForget('game.submit_action', { action });
  }

  async setGodMode(enabled: boolean): Promise<void> {
    await this.sendFireAndForget('game.set_god_mode', { enabled });
  }

  createReplayController(record: ReplayRecord): ReplayController {
    const ruleSet = this.registry.get(record.config.ruleSetId);
    return new ReplayPlayer(record, ruleSet);
  }

  clearError(): void {
    if (this.lastError === null) return;
    this.lastError = null;
    this.publishSnapshot();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.activeRoomCode = null;
    this.clearReconnectTimer();
    this.stopHeartbeat();
    this.rejectAllWaiters('会话已释放');
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.listeners.clear();
    this.audioCueListeners.clear();
  }

  // ==========================================================================
  // Internals
  // ==========================================================================

  private resolveAndStoreNickname(override?: string): string {
    if (override !== undefined) {
      this.setNickname(override);
    }
    const nick = this.nickname.trim();
    if (!nick) {
      this.setError('BAD_REQUEST', '请先输入昵称（1~16个字符）');
      throw new Error('请先输入昵称（1~16个字符）');
    }
    return nick;
  }

  private nextRequestId(): string {
    this.requestSeq += 1;
    return `req-${Date.now()}-${this.requestSeq}`;
  }

  private sendRaw(message: ClientWsMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket is not connected');
    }
    this.ws.send(JSON.stringify(message));
  }

  private async sendFireAndForget<TType extends ClientWsMessage['type']>(
    type: TType,
    payload: Extract<ClientWsMessage, { type: TType }>['payload'],
  ): Promise<void> {
    await this.connect();
    this.lastError = null;
    const msg = {
      type,
      requestId: this.nextRequestId(),
      payload,
    } as ClientWsMessage;
    this.sendRaw(msg);
  }

  private sendAndWait<TType extends ClientWsMessage['type']>(
    type: TType,
    payload: Extract<ClientWsMessage, { type: TType }>['payload'],
    expectedTypes: readonly ServerWsMessage['type'][],
  ): Promise<void> {
    const requestId = this.nextRequestId();
    this.lastError = null;

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingWaiters.delete(requestId);
        reject(new Error('服务器响应超时，请稍后重试'));
      }, REQUEST_TIMEOUT_MS);

      this.pendingWaiters.set(requestId, {
        expectedTypes: new Set(expectedTypes),
        resolve,
        reject,
        timer,
      });

      try {
        const msg = { type, requestId, payload } as ClientWsMessage;
        this.sendRaw(msg);
      } catch (err) {
        clearTimeout(timer);
        this.pendingWaiters.delete(requestId);
        reject(err instanceof Error ? err : new Error('发送消息失败'));
      }
    });
  }

  private handleRawMessage(raw: string): void {
    let msg: ServerWsMessage;
    try {
      msg = JSON.parse(raw) as ServerWsMessage;
    } catch {
      return;
    }

    switch (msg.type) {
      case 'pong':
        return;

      case 'room.joined': {
        const { roomCode, mySeat, roomState, gameState, latestReplay } = msg.payload;
        this.activeRoomCode = roomCode;
        this.mySeat = mySeat;
        this.roomState = roomState;
        this.view = gameState ? gameState.view : null;
        this.matchSummary = gameState ? gameState.matchSummary : null;
        this.isAiThinking = gameState ? gameState.isAiThinking : false;
        this.latestReplay = latestReplay;
        this.lastError = null;
        this.publishSnapshot();
        this.resolveMatchingWaiters('room.joined', msg.requestId);
        return;
      }

      case 'room.state': {
        this.roomState = msg.payload.roomState;
        if (this.roomState.phase === 'waiting') {
          this.view = null;
          this.isAiThinking = false;
        }
        this.publishSnapshot();
        this.resolveMatchingWaiters('room.state', msg.requestId);
        return;
      }

      case 'room.closed': {
        this.activeRoomCode = null;
        this.resetRoomData();
        this.publishSnapshot();
        this.resolveMatchingWaiters('room.closed', msg.requestId);
        return;
      }

      case 'game.state': {
        const { view, matchSummary, isAiThinking, audioCues } = msg.payload;
        this.view = view;
        this.matchSummary = matchSummary;
        this.isAiThinking = isAiThinking;
        this.publishSnapshot();

        if (audioCues.length > 0) {
          for (const listener of this.audioCueListeners) {
            try {
              listener(audioCues);
            } catch {
              // isolate listener errors
            }
          }
        }
        this.resolveMatchingWaiters('game.state', msg.requestId);
        return;
      }

      case 'game.replay': {
        this.latestReplay = msg.payload.replay;
        this.publishSnapshot();
        return;
      }

      case 'error': {
        const errBody = msg.payload;
        this.setError(errBody.code, errBody.message, errBody.details);

        if (msg.requestId && this.pendingWaiters.has(msg.requestId)) {
          const waiter = this.pendingWaiters.get(msg.requestId)!;
          clearTimeout(waiter.timer);
          this.pendingWaiters.delete(msg.requestId);
          waiter.reject(new Error(errBody.message));
        } else if (this.pendingWaiters.size > 0) {
          // If server omitted requestId on error, reject oldest waiter
          const firstKey = this.pendingWaiters.keys().next().value;
          if (firstKey) {
            const waiter = this.pendingWaiters.get(firstKey)!;
            clearTimeout(waiter.timer);
            this.pendingWaiters.delete(firstKey);
            waiter.reject(new Error(errBody.message));
          }
        }
        return;
      }
    }
  }

  private resolveMatchingWaiters(
    msgType: ServerWsMessage['type'],
    requestId?: string,
  ): void {
    if (requestId && this.pendingWaiters.has(requestId)) {
      const waiter = this.pendingWaiters.get(requestId)!;
      if (waiter.expectedTypes.has(msgType)) {
        clearTimeout(waiter.timer);
        this.pendingWaiters.delete(requestId);
        waiter.resolve();
        return;
      }
    }
    for (const [id, waiter] of this.pendingWaiters.entries()) {
      if (waiter.expectedTypes.has(msgType)) {
        clearTimeout(waiter.timer);
        this.pendingWaiters.delete(id);
        waiter.resolve();
      }
    }
  }

  private rejectAllWaiters(reason: string): void {
    for (const waiter of this.pendingWaiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
    }
    this.pendingWaiters.clear();
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          this.sendRaw({
            type: 'ping',
            payload: { clientTime: Date.now() },
          });
        } catch {
          // ignore send errors during closing
        }
      }
    }, this.heartbeatIntervalMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || !this.activeRoomCode) return;
    this.clearReconnectTimer();
    this.connectionState = 'reconnecting';
    this.publishSnapshot();

    const delay = Math.min(
      INITIAL_RECONNECT_DELAY_MS * Math.pow(2, this.reconnectAttempt),
      MAX_RECONNECT_DELAY_MS,
    );
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.disposed || !this.activeRoomCode) return;
      const targetCode = this.activeRoomCode;
      this.reconnectRoom(targetCode).catch(() => {
        if (!this.disposed && this.activeRoomCode === targetCode) {
          // If room no longer exists on server, stop retrying
          if (this.lastError?.code === 'ROOM_NOT_FOUND') {
            this.activeRoomCode = null;
            this.resetRoomData();
            this.publishSnapshot();
          } else {
            this.scheduleReconnect();
          }
        }
      });
    }, delay);
  }

  private resetRoomData(): void {
    this.roomState = null;
    this.mySeat = null;
    this.view = null;
    this.matchSummary = null;
    this.latestReplay = null;
    this.isAiThinking = false;
  }

  private setError(
    code: ProtocolErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ): void {
    this.lastError = { code, message, details };
    this.publishSnapshot();
  }

  private buildSnapshot(): RemoteSessionSnapshot {
    return {
      connectionState: this.connectionState,
      playerToken: this.playerToken,
      nickname: this.nickname,
      roomState: this.roomState,
      mySeat: this.mySeat,
      view: this.view,
      matchSummary: this.matchSummary,
      latestReplay: this.latestReplay,
      isAiThinking: this.isAiThinking,
      lastError: this.lastError,
    };
  }

  private publishSnapshot(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(this.snapshot);
      } catch {
        // isolate subscriber errors
      }
    }
  }
}

export function createRemoteRoomSession(
  options?: RemoteRoomSessionOptions,
): RemoteRoomSession {
  return new RemoteGameSession(options);
}
