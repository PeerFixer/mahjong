import {
  assertValidRuleConfig,
  compareTileIds,
  getTileInfo,
  shuffleDeterministic,
  type GameEvent,
  type GameState,
  type PlayerState,
  type RuleConfig,
  type SeatIndex,
  type TileId,
  type TileKind,
  type Wind,
} from '../core';
import type { RuleSet } from '../rules/types';

const WINDS_ORDER: readonly Wind[] = ['east', 'south', 'west', 'north'];

export interface InitRoundParams {
  readonly roundIndex: number;
  readonly seed: number;
  readonly config: RuleConfig;
  readonly dealerSeat?: SeatIndex;
  readonly prevalentWind?: Wind;
  readonly initialScores?: readonly [number, number, number, number];
  readonly initialWall?: readonly TileId[];
}

export interface InitRoundResult {
  readonly state: GameState;
  readonly events: readonly GameEvent[];
  readonly initialWall: readonly TileId[];
}

export function computeSeatWinds(dealerSeat: SeatIndex): readonly [Wind, Wind, Wind, Wind] {
  return [
    WINDS_ORDER[(0 - dealerSeat + 4) % 4],
    WINDS_ORDER[(1 - dealerSeat + 4) % 4],
    WINDS_ORDER[(2 - dealerSeat + 4) % 4],
    WINDS_ORDER[(3 - dealerSeat + 4) % 4],
  ];
}

function createInitialPlayers(
  initialScores: readonly [number, number, number, number],
  xiapaoValue: number | null,
): readonly [PlayerState, PlayerState, PlayerState, PlayerState] {
  return [0, 1, 2, 3].map((seat) => ({
    seat: seat as SeatIndex,
    hand: [],
    melds: [],
    discards: [],
    flowers: [],
    xiapao: xiapaoValue,
    score: initialScores[seat],
    passState: {
      cannotHu: false,
      passedPengKinds: [],
    },
  })) as unknown as readonly [PlayerState, PlayerState, PlayerState, PlayerState];
}

/**
 * Deals 14 tiles to the dealer and 13 tiles to each other player from wall head,
 * optionally pops 1 tile from wall tail as the hun indicator, and enters 'playing_turn'.
 */
export function dealAndStartPlaying(
  state: GameState,
  ruleSet: RuleSet,
): { readonly state: GameState; readonly events: readonly GameEvent[] } {
  const events: GameEvent[] = [];
  let nextSeq = state.eventSeq + 1;

  let cursor = 0;
  const handsBySeat: [TileId[], TileId[], TileId[], TileId[]] = [[], [], [], []];
  for (let offset = 0; offset < 4; offset++) {
    const seat = ((state.dealerSeat + offset) % 4) as SeatIndex;
    const count = seat === state.dealerSeat ? 14 : 13;
    handsBySeat[seat] = state.wall.slice(cursor, cursor + count);
    cursor += count;
  }

  let remainingWall = state.wall.slice(cursor);

  events.push({
    seq: nextSeq++,
    type: 'tiles_dealt',
    hands: [
      handsBySeat[0].slice(),
      handsBySeat[1].slice(),
      handsBySeat[2].slice(),
      handsBySeat[3].slice(),
    ],
    remainingWallCount: remainingWall.length,
  });

  let hunIndicator: TileId | null = null;
  let hunKind: TileKind | null = null;

  if (state.config.enableHun) {
    const indicator = remainingWall[remainingWall.length - 1];
    remainingWall = remainingWall.slice(0, -1);
    hunIndicator = indicator;
    hunKind = ruleSet.resolveHunKind(indicator, state.config);

    if (hunKind !== null) {
      events.push({
        seq: nextSeq++,
        type: 'hun_revealed',
        indicatorTile: indicator,
        hunKind,
        remainingWallCount: remainingWall.length,
      });
    }
  }

  const flowersBySeat: [TileId[], TileId[], TileId[], TileId[]] = [[], [], [], []];
  let dealerLastDrawnTile: TileId | null = null;

  if (state.config.includeFlowers) {
    const dealerHandInitial = handsBySeat[state.dealerSeat];
    const originalDealerLastTile =
      dealerHandInitial.length > 0 ? dealerHandInitial[dealerHandInitial.length - 1] : null;

    for (let offset = 0; offset < 4; offset++) {
      const seat = ((state.dealerSeat + offset) % 4) as SeatIndex;
      const hand = handsBySeat[seat];

      while (true) {
        const flowerIdx = hand.findIndex((t) => getTileInfo(t).isFlower);
        if (flowerIdx === -1) break;

        const flowerTile = hand[flowerIdx];
        hand.splice(flowerIdx, 1);
        flowersBySeat[seat].push(flowerTile);

        if (remainingWall.length === 0) {
          events.push({
            seq: nextSeq++,
            type: 'flower_replaced',
            seat,
            flowerTile,
            replacementTile: null,
            remainingWallCount: 0,
            isInitial: true,
          });

          const playersBeforeDraw = state.players.map((p, idx) => ({
            ...p,
            hand: handsBySeat[idx].slice(),
            flowers: flowersBySeat[idx].slice(),
          })) as unknown as readonly [PlayerState, PlayerState, PlayerState, PlayerState];

          const drawBaseState: GameState = {
            ...state,
            phase: 'playing_turn',
            wall: remainingWall,
            hunIndicator,
            hunKind,
            players: playersBeforeDraw,
            turnSeat: state.dealerSeat,
            turnContext: {
              isFirstTurnForDealer: true,
              isAfterKongDraw: false,
              isAfterPeng: false,
              lastDrawnTile: null,
              lastDiscard: null,
              pendingAddedKong: null,
            },
            pendingClaim: null,
            eventSeq: nextSeq - 1,
          };

          const settlement = ruleSet.scoreCalculator.calculateDrawSettlement(drawBaseState);
          events.push({
            seq: nextSeq++,
            type: 'round_drawn',
            reason: 'wall_empty',
            settlement,
          });

          const settledPlayers = playersBeforeDraw.map((p, idx) => ({
            ...p,
            score: settlement.cumulativeScores[idx],
          })) as unknown as readonly [PlayerState, PlayerState, PlayerState, PlayerState];

          return {
            state: {
              ...drawBaseState,
              phase: 'round_over',
              players: settledPlayers,
              settlement,
              eventSeq: nextSeq - 1,
            },
            events,
          };
        }

        const replacementTile = remainingWall[remainingWall.length - 1];
        remainingWall = remainingWall.slice(0, -1);
        hand.push(replacementTile);

        events.push({
          seq: nextSeq++,
          type: 'flower_replaced',
          seat,
          flowerTile,
          replacementTile,
          remainingWallCount: remainingWall.length,
          isInitial: true,
        });
      }
    }

    for (let s = 0; s < 4; s++) {
      handsBySeat[s].sort(compareTileIds);
    }

    const finalDealerHand = handsBySeat[state.dealerSeat];
    if (
      originalDealerLastTile !== null &&
      !finalDealerHand.includes(originalDealerLastTile) &&
      finalDealerHand.length > 0
    ) {
      dealerLastDrawnTile = finalDealerHand[finalDealerHand.length - 1];
    }
  }

  const nextPlayers = state.players.map((p, idx) => ({
    ...p,
    hand: handsBySeat[idx],
    flowers: flowersBySeat[idx],
  })) as unknown as readonly [PlayerState, PlayerState, PlayerState, PlayerState];

  const nextState: GameState = {
    ...state,
    phase: 'playing_turn',
    wall: remainingWall,
    hunIndicator,
    hunKind,
    players: nextPlayers,
    turnSeat: state.dealerSeat,
    turnContext: {
      isFirstTurnForDealer: true,
      isAfterKongDraw: false,
      isAfterPeng: false,
      lastDrawnTile: dealerLastDrawnTile,
      lastDiscard: null,
      pendingAddedKong: null,
    },
    pendingClaim: null,
    eventSeq: nextSeq - 1,
  };

  return { state: nextState, events };
}

export function initRound(params: InitRoundParams, ruleSet: RuleSet): InitRoundResult {
  const { roundIndex, seed, config } = params;
  assertValidRuleConfig(config);

  const dealerSeat: SeatIndex = params.dealerSeat ?? 0;
  const prevalentWind: Wind = params.prevalentWind ?? 'east';
  const initialScores: readonly [number, number, number, number] = params.initialScores ?? [
    0, 0, 0, 0,
  ];
  const seatWinds = computeSeatWinds(dealerSeat);

  const initialWall: readonly TileId[] = params.initialWall
    ? params.initialWall.slice()
    : shuffleDeterministic(ruleSet.createTilePool(config), seed);

  const roundStartedEvent: GameEvent = {
    seq: 1,
    type: 'round_started',
    roundIndex,
    seed,
    dealerSeat,
    prevalentWind,
    seatWinds,
    config,
    initialScores,
  };

  const baseState: GameState = {
    roundIndex,
    seed,
    config,
    phase: config.enableXiaPao ? 'xiapao' : 'playing_turn',
    dealerSeat,
    prevalentWind,
    seatWinds,
    wall: initialWall,
    hunIndicator: null,
    hunKind: null,
    players: createInitialPlayers(initialScores, config.enableXiaPao ? null : 0),
    turnSeat: dealerSeat,
    turnContext: {
      isFirstTurnForDealer: !config.enableXiaPao,
      isAfterKongDraw: false,
      isAfterPeng: false,
      lastDrawnTile: null,
      lastDiscard: null,
      pendingAddedKong: null,
    },
    pendingClaim: null,
    kongRecords: [],
    settlement: null,
    eventSeq: 1,
  };

  if (config.enableXiaPao) {
    return {
      state: baseState,
      events: [roundStartedEvent],
      initialWall,
    };
  }

  const dealt = dealAndStartPlaying(baseState, ruleSet);
  return {
    state: dealt.state,
    events: [roundStartedEvent, ...dealt.events],
    initialWall,
  };
}
