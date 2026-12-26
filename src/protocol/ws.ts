import type {
  Action,
  PlayerView,
  ReplayRecord,
  RuleConfig,
  SeatIndex,
  TileId,
  WinType,
} from '../core';
import type { ApiErrorBody } from './errors';

// ============================================================================
// Shared Summary & Envelope
// ============================================================================

export interface MatchSummary {
  readonly roundsPlayed: number;
  readonly totalRounds: number | null;
  readonly scores: readonly [number, number, number, number];
  readonly winCounts: readonly [number, number, number, number];
  readonly selfDrawCounts: readonly [number, number, number, number];
  readonly maxSingleRoundGain: readonly [number, number, number, number];
  readonly isMatchComplete: boolean;
}

export interface WsEnvelope<TType extends string, TPayload> {
  readonly type: TType;
  readonly requestId?: string;
  readonly payload: TPayload;
}

export const WS_CLOSE_CODES = {
  REPLACED_BY_NEW_CONNECTION: 4001,
} as const;

export const WS_CLOSE_REASONS = {
  REPLACED_BY_NEW_CONNECTION: 'REPLACED_BY_NEW_CONNECTION',
} as const;

// ============================================================================
// Room State Views
// ============================================================================

export type RoomPhase = 'waiting' | 'playing' | 'round_over' | 'match_over';

export type SeatOccupantKind = 'empty' | 'human' | 'bot';

export interface RoomSeatView {
  readonly seat: SeatIndex;
  readonly kind: SeatOccupantKind;
  readonly name: string | null;
  readonly isHost: boolean;
  readonly isOnline: boolean;
  readonly isBotTakeover: boolean;
}

export interface RoomStateView {
  readonly roomCode: string;
  readonly phase: RoomPhase;
  readonly hostSeat: SeatIndex;
  /**
   * Seat currently authorized to trigger bot takeover for offline human seats:
   * - `hostSeat` when the host is online
   * - First online human seat by seat order when the host is offline
   * - `null` when no human player is online
   */
  readonly takeoverAuthoritySeat: SeatIndex | null;
  readonly selectedPresetId: string | null;
  readonly config: RuleConfig;
  readonly seats: readonly [RoomSeatView, RoomSeatView, RoomSeatView, RoomSeatView];
  readonly humanCount: number;
  readonly canStart: boolean;
  readonly godModeAllowed: boolean;
  readonly createdAt: string;
}

// ============================================================================
// Redacted Audio Cue Events (Anti-Cheat Safe)
// ============================================================================

export type AudioCueEvent =
  | { readonly kind: 'round_deal' }
  | { readonly kind: 'xiapao_done' }
  | { readonly kind: 'tile_draw'; readonly seat: SeatIndex; readonly fromTail: boolean }
  | { readonly kind: 'tile_discard'; readonly seat: SeatIndex; readonly tile: TileId }
  | { readonly kind: 'meld_peng'; readonly seat: SeatIndex }
  | {
      readonly kind: 'meld_kong';
      readonly seat: SeatIndex;
      readonly kongType: 'exposed_kong' | 'added_kong' | 'concealed_kong';
    }
  | { readonly kind: 'meld_chi'; readonly seat: SeatIndex }
  | { readonly kind: 'flower_replace'; readonly seat: SeatIndex; readonly count: number }
  | { readonly kind: 'turn_attention'; readonly reason: 'my_turn' | 'claim_available' }
  | {
      readonly kind: 'round_hu';
      readonly winType: WinType;
      readonly isFourHun: boolean;
      readonly winnerSeats: readonly SeatIndex[];
    }
  | { readonly kind: 'round_draw' };

// ============================================================================
// Client -> Server Messages (15 variants)
// ============================================================================

export type ClientWsMessage =
  | WsEnvelope<'ping', { readonly clientTime?: number }>
  | WsEnvelope<
      'room.create',
      { readonly playerToken: string; readonly nickname: string; readonly presetId?: string }
    >
  | WsEnvelope<
      'room.join',
      { readonly roomCode: string; readonly playerToken: string; readonly nickname: string }
    >
  | WsEnvelope<
      'room.reconnect',
      { readonly roomCode: string; readonly playerToken: string; readonly nickname?: string }
    >
  | WsEnvelope<'room.leave', Readonly<Record<string, never>>>
  | WsEnvelope<
      'room.update_config',
      { readonly presetId?: string | null; readonly config: RuleConfig }
    >
  | WsEnvelope<'room.add_bot', { readonly seat?: SeatIndex }>
  | WsEnvelope<'room.fill_bots', Readonly<Record<string, never>>>
  | WsEnvelope<'room.remove_bot', { readonly seat: SeatIndex }>
  | WsEnvelope<'room.start_match', Readonly<Record<string, never>>>
  | WsEnvelope<'room.next_round', Readonly<Record<string, never>>>
  | WsEnvelope<'room.restart_match', { readonly mode: 'rematch' | 'back_to_waiting' }>
  | WsEnvelope<'room.takeover_seat', { readonly seat: SeatIndex }>
  | WsEnvelope<'game.submit_action', { readonly action: Action }>
  | WsEnvelope<'game.set_god_mode', { readonly enabled: boolean }>;

export type ClientWsMessageType = ClientWsMessage['type'];

// ============================================================================
// Server -> Client Messages (7 variants)
// ============================================================================

export type ServerWsMessage =
  | WsEnvelope<'pong', { readonly serverTime: number }>
  | WsEnvelope<
      'room.joined',
      {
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
    >
  | WsEnvelope<'room.state', { readonly roomState: RoomStateView }>
  | WsEnvelope<
      'room.closed',
      { readonly roomCode: string; readonly reason: 'left' | 'room_destroyed' }
    >
  | WsEnvelope<
      'game.state',
      {
        readonly view: PlayerView;
        readonly matchSummary: MatchSummary;
        readonly isAiThinking: boolean;
        readonly audioCues: readonly AudioCueEvent[];
      }
    >
  | WsEnvelope<'game.replay', { readonly replay: ReplayRecord }>
  | WsEnvelope<'error', ApiErrorBody>;

export type ServerWsMessageType = ServerWsMessage['type'];
