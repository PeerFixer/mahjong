import type {
  Action,
  PlayerView,
  ReplayController,
  ReplayRecord,
  RuleConfig,
  SeatIndex,
} from '../core';

export interface MatchSummary {
  readonly roundsPlayed: number;
  readonly totalRounds: number | null; // free 模式为 null
  readonly scores: readonly [number, number, number, number];
  readonly winCounts: readonly [number, number, number, number];
  readonly selfDrawCounts: readonly [number, number, number, number];
  readonly maxSingleRoundGain: readonly [number, number, number, number];
  readonly isMatchComplete: boolean;
}

export interface GameSessionSnapshot {
  readonly view: PlayerView | null;
  readonly matchSummary: MatchSummary;
  readonly latestReplay: ReplayRecord | null;
  readonly isAiThinking: boolean;
}

export type SessionListener = (snapshot: GameSessionSnapshot) => void;

/**
 * UI 层唯一依赖的会话契约：
 * MVP 由 LocalGameSession 实现；二期联机可无缝替换为 WebSocketGameSession。
 */
export interface GameSession {
  getSnapshot(): GameSessionSnapshot;
  subscribe(listener: SessionListener): () => void;

  startNewMatch(config: RuleConfig, options?: { seed?: number; humanSeat?: SeatIndex }): void;
  startNextRound(seed?: number): void;
  submitHumanAction(action: Action): void;
  setGodMode(enabled: boolean): void;
  createReplayController(record: ReplayRecord): ReplayController;
  resetMatch(): void;
  dispose(): void;
}
