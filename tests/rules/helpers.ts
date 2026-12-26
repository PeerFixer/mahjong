import type { HuEvaluator } from '../../src/algo/types';
import { createRuleConfig } from '../../src/core';
import type {
  GameState,
  KongScoreRecord,
  Meld,
  PlayerState,
  RuleConfig,
  SeatIndex,
  TileId,
  TileKind,
  WinType,
  Wind,
} from '../../src/core';
import type { WinContext } from '../../src/rules';

export function createMockHuEvaluator(): HuEvaluator {
  return {
    evaluateWin: () => ({
      canHu: true,
      matchedPatterns: ['standard_3n2'],
      hunCount: 0,
    }),
    findTenpaiWaits: () => [],
    analyzeDiscardTenpai: () => [],
    computeShanten: () => ({ shanten: 0, ukeireKinds: [] }),
  };
}

export function createPlayerState(
  seat: SeatIndex,
  overrides: Partial<PlayerState> = {},
): PlayerState {
  return {
    seat,
    hand: [],
    melds: [],
    discards: [],
    flowers: [],
    xiapao: 0,
    score: 0,
    passState: { cannotHu: false, passedPengKinds: [] },
    ...overrides,
  };
}

export function createTestGameState(overrides: {
  config?: Partial<RuleConfig>;
  dealerSeat?: SeatIndex;
  prevalentWind?: Wind;
  roundIndex?: number;
  hunIndicator?: TileId | null;
  hunKind?: TileKind | null;
  players?: Partial<Record<SeatIndex, Partial<PlayerState>>>;
  kongRecords?: readonly KongScoreRecord[];
} = {}): GameState {
  const config = createRuleConfig('henan_hun', overrides.config);
  const players: [PlayerState, PlayerState, PlayerState, PlayerState] = [
    createPlayerState(0, overrides.players?.[0]),
    createPlayerState(1, overrides.players?.[1]),
    createPlayerState(2, overrides.players?.[2]),
    createPlayerState(3, overrides.players?.[3]),
  ];

  return {
    roundIndex: overrides.roundIndex ?? 1,
    seed: 12345,
    config,
    phase: 'playing_turn',
    dealerSeat: overrides.dealerSeat ?? 0,
    prevalentWind: overrides.prevalentWind ?? 'east',
    seatWinds: ['east', 'south', 'west', 'north'],
    wall: [],
    hunIndicator: overrides.hunIndicator ?? null,
    hunKind: overrides.hunKind ?? null,
    players,
    turnSeat: 0,
    turnContext: {
      isFirstTurnForDealer: false,
      isAfterKongDraw: false,
      isAfterPeng: false,
      lastDrawnTile: null,
      lastDiscard: null,
      pendingAddedKong: null,
    },
    pendingClaim: null,
    kongRecords: overrides.kongRecords ?? [],
    settlement: null,
    eventSeq: 1,
  };
}

export function createTestWinContext(
  winnerSeat: SeatIndex,
  options: {
    winType?: WinType;
    winTile?: TileId;
    loserSeat?: SeatIndex;
    hand?: readonly TileId[];
    melds?: readonly Meld[];
    matchedPatterns?: readonly string[];
    hunCount?: number;
    dealerSeat?: SeatIndex;
    isTianHu?: boolean;
    isGangKai?: boolean;
    isRobbingKong?: boolean;
  } = {},
): WinContext {
  const dealerSeat = options.dealerSeat ?? 0;
  const winType = options.winType ?? 'self_draw';
  const winds: readonly Wind[] = ['east', 'south', 'west', 'north'];
  return {
    winnerSeat,
    winType,
    winTile: options.winTile ?? 0,
    ...(options.loserSeat !== undefined ? { loserSeat: options.loserSeat } : {}),
    hand: options.hand ?? [0, 1, 4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18],
    melds: options.melds ?? [],
    evaluation: {
      canHu: true,
      matchedPatterns: options.matchedPatterns ?? ['standard_3n2'],
      hunCount: options.hunCount ?? 0,
    },
    isDealer: winnerSeat === dealerSeat,
    dealerSeat,
    prevalentWind: 'east',
    seatWind: winds[winnerSeat],
    isTianHu: options.isTianHu ?? false,
    isGangKai: options.isGangKai ?? false,
    isRobbingKong: options.isRobbingKong ?? winType === 'robbing_kong',
    isLastWallTile: false,
    isLastAvailableCopy: false,
    isConcealedHand: (options.melds ?? []).every((m) => m.isConcealed),
    flowerCount: 0,
  };
}
