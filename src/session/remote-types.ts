import type {
  Action,
  PlayerView,
  ReplayController,
  ReplayRecord,
  RuleConfig,
  SeatIndex,
} from '../core';
import type { AudioCueEvent, ProtocolErrorCode, RoomStateView } from '../protocol';
import type { MatchSummary } from './types';

export type RemoteConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting';

export interface RemoteSessionError {
  readonly code: ProtocolErrorCode;
  readonly message: string;
  readonly details?: Record<string, unknown>;
}

export interface RemoteSessionSnapshot {
  readonly connectionState: RemoteConnectionState;
  readonly playerToken: string;
  readonly nickname: string;
  readonly roomState: RoomStateView | null;
  readonly mySeat: SeatIndex | null;
  readonly view: PlayerView | null;
  readonly matchSummary: MatchSummary | null;
  readonly latestReplay: ReplayRecord | null;
  readonly isAiThinking: boolean;
  readonly lastError: RemoteSessionError | null;
}

export type RemoteRoomSessionListener = (snapshot: RemoteSessionSnapshot) => void;
export type AudioCueListener = (cues: readonly AudioCueEvent[]) => void;

export interface RemoteRoomSession {
  getSnapshot(): RemoteSessionSnapshot;
  subscribe(listener: RemoteRoomSessionListener): () => void;
  subscribeAudioCues(listener: AudioCueListener): () => void;

  setNickname(nickname: string): void;
  connect(): Promise<void>;

  createRoom(options?: { readonly presetId?: string; readonly nickname?: string }): Promise<void>;
  joinRoom(roomCode: string, nickname?: string): Promise<void>;
  reconnectRoom(roomCode: string, nickname?: string): Promise<void>;
  leaveRoom(): Promise<void>;

  updateConfig(config: RuleConfig, presetId?: string | null): Promise<void>;
  addBot(seat?: SeatIndex): Promise<void>;
  fillBots(): Promise<void>;
  removeBot(seat: SeatIndex): Promise<void>;
  startMatch(): Promise<void>;
  nextRound(): Promise<void>;
  restartMatch(mode: 'rematch' | 'back_to_waiting'): Promise<void>;
  takeoverSeat(seat: SeatIndex): Promise<void>;

  submitAction(action: Action): Promise<void>;
  setGodMode(enabled: boolean): Promise<void>;
  createReplayController(record: ReplayRecord): ReplayController;

  clearError(): void;
  dispose(): void;
}
