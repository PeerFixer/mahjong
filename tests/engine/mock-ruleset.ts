import {
  getNextTileKind,
  tileIdToKind,
  type DiscardTenpaiHint,
  type GameState,
  type KongScoreRecord,
  type KongType,
  type Meld,
  type RoundSettlement,
  type RuleConfig,
  type SeatIndex,
  type TileId,
  type TileKind,
  type WinType,
} from '../../src/core';
import type {
  HuCheckInput,
  HuEvaluationResult,
  HuEvaluator,
  ShantenResult,
  VisibleTilePoolInput,
} from '../../src/algo/types';
import type {
  DealerRotationPolicy,
  RuleSet,
  ScoreCalculator,
  WaitFanEstimate,
  WinContext,
} from '../../src/rules/types';

export interface MockRuleSetControls {
  huPredicate?: (input: HuCheckInput) => HuEvaluationResult;
  tenpaiWaitsFn?: (
    hand13: readonly TileId[],
    melds: readonly Meld[],
    hunKind: TileKind | null,
  ) => readonly TileKind[];
  discardTenpaiFn?: (
    hand14: readonly TileId[],
    melds: readonly Meld[],
    hunKind: TileKind | null,
    visiblePool: VisibleTilePoolInput,
  ) => readonly DiscardTenpaiHint[];
  minThresholdFn?: (ctx: WinContext, config: RuleConfig) => boolean;
  estimateWaitFanFn?: (ctx: WinContext, config: RuleConfig) => WaitFanEstimate;
  recordedWinContexts: WinContext[];
  recordedWaitFanContexts: WinContext[];
  recordedVisiblePools: VisibleTilePoolInput[];
}

export function createMockRuleSet(
  overrides: Partial<
    Omit<
      MockRuleSetControls,
      'recordedWinContexts' | 'recordedWaitFanContexts' | 'recordedVisiblePools'
    >
  > = {},
): { readonly ruleSet: RuleSet; readonly controls: MockRuleSetControls } {
  const controls: MockRuleSetControls = {
    huPredicate: overrides.huPredicate,
    tenpaiWaitsFn: overrides.tenpaiWaitsFn,
    discardTenpaiFn: overrides.discardTenpaiFn,
    minThresholdFn: overrides.minThresholdFn,
    estimateWaitFanFn: overrides.estimateWaitFanFn,
    recordedWinContexts: [],
    recordedWaitFanContexts: [],
    recordedVisiblePools: [],
  };

  const huEvaluator: HuEvaluator = {
    evaluateWin(input: HuCheckInput): HuEvaluationResult {
      if (controls.huPredicate) {
        return controls.huPredicate(input);
      }
      return { canHu: false, matchedPatterns: [], hunCount: 0 };
    },
    findTenpaiWaits(hand13, melds, _config, hunKind): readonly TileKind[] {
      if (controls.tenpaiWaitsFn) {
        return controls.tenpaiWaitsFn(hand13, melds, hunKind);
      }
      return [];
    },
    analyzeDiscardTenpai(hand14, melds, _config, hunKind, visiblePool): readonly DiscardTenpaiHint[] {
      controls.recordedVisiblePools.push(visiblePool);
      if (controls.discardTenpaiFn) {
        return controls.discardTenpaiFn(hand14, melds, hunKind, visiblePool);
      }
      return [];
    },
    computeShanten(): ShantenResult {
      return { shanten: 1, ukeireKinds: [] };
    },
  };

  const dealerRotationPolicy: DealerRotationPolicy = {
    getNextRoundDealer(state, outcome, winnerSeats, loserSeat) {
      if (outcome === 'draw' || winnerSeats.length === 0) {
        return { nextDealerSeat: state.dealerSeat, nextPrevalentWind: state.prevalentWind };
      }
      if (winnerSeats.length === 1 || loserSeat === undefined) {
        return { nextDealerSeat: winnerSeats[0], nextPrevalentWind: state.prevalentWind };
      }
      for (let offset = 1; offset <= 3; offset++) {
        const candidate = ((loserSeat + offset) % 4) as SeatIndex;
        if (winnerSeats.includes(candidate)) {
          return { nextDealerSeat: candidate, nextPrevalentWind: state.prevalentWind };
        }
      }
      return { nextDealerSeat: winnerSeats[0], nextPrevalentWind: state.prevalentWind };
    },
  };

  const scoreCalculator: ScoreCalculator = {
    meetsMinWinThreshold(ctx, config) {
      if (controls.minThresholdFn) {
        return controls.minThresholdFn(ctx, config);
      }
      return true;
    },

    ...(overrides.estimateWaitFanFn
      ? {
          estimateWaitFan(ctx: WinContext, config: RuleConfig): WaitFanEstimate {
            controls.recordedWaitFanContexts.push(ctx);
            return controls.estimateWaitFanFn!(ctx, config);
          },
        }
      : {}),

    createKongScoreRecord(
      kongType: KongType,
      actorSeat: SeatIndex,
      tileKind: TileKind,
      fromSeat?: SeatIndex,
    ): KongScoreRecord {
      const deltas: [number, number, number, number] = [0, 0, 0, 0];
      if (kongType === 'exposed_kong' && fromSeat !== undefined) {
        deltas[actorSeat] += 2;
        deltas[fromSeat] -= 2;
      } else if (kongType === 'added_kong') {
        for (let s = 0; s < 4; s++) {
          if (s === actorSeat) deltas[s] += 3;
          else deltas[s] -= 1;
        }
      } else if (kongType === 'concealed_kong') {
        for (let s = 0; s < 4; s++) {
          if (s === actorSeat) deltas[s] += 6;
          else deltas[s] -= 2;
        }
      }
      return {
        kongType,
        actorSeat,
        fromSeat,
        tileKind,
        scoreDeltas: deltas,
      };
    },

    calculateWinSettlement(
      state: GameState,
      winContexts: readonly WinContext[],
      winType: WinType,
      loserSeat?: SeatIndex,
    ): RoundSettlement {
      controls.recordedWinContexts.push(...winContexts);

      const xiapaoBySeat: [number, number, number, number] = [
        state.players[0].xiapao ?? 0,
        state.players[1].xiapao ?? 0,
        state.players[2].xiapao ?? 0,
        state.players[3].xiapao ?? 0,
      ];

      const netDeltas: [number, number, number, number] = [0, 0, 0, 0];
      const validKongRecords = state.kongRecords.filter((k) => !k.invalidated);
      for (const k of validKongRecords) {
        for (let i = 0; i < 4; i++) {
          netDeltas[i] += k.scoreDeltas[i];
        }
      }

      const winners = winContexts.map((ctx) => {
        const baseScore = state.config.baseScore;
        const transfers = [];

        if (winType === 'self_draw') {
          for (let s = 0; s < 4; s++) {
            if (s === ctx.winnerSeat) continue;
            const paoScore = state.config.enableXiaPao
              ? xiapaoBySeat[ctx.winnerSeat] + xiapaoBySeat[s]
              : 0;
            const total = baseScore + paoScore;
            netDeltas[s] -= total;
            netDeltas[ctx.winnerSeat] += total;
            transfers.push({
              fromSeat: s as SeatIndex,
              toSeat: ctx.winnerSeat,
              cardScore: baseScore,
              paoScore,
              total,
            });
          }
        } else if (winType === 'discard_win' && loserSeat !== undefined) {
          const paoScore = state.config.enableXiaPao
            ? xiapaoBySeat[ctx.winnerSeat] + xiapaoBySeat[loserSeat]
            : 0;
          const total = baseScore + paoScore;
          netDeltas[loserSeat] -= total;
          netDeltas[ctx.winnerSeat] += total;
          transfers.push({
            fromSeat: loserSeat,
            toSeat: ctx.winnerSeat,
            cardScore: baseScore,
            paoScore,
            total,
          });
        } else if (winType === 'robbing_kong' && loserSeat !== undefined) {
          const cardScore = 3 * baseScore;
          let paoSum = 0;
          if (state.config.enableXiaPao) {
            for (let s = 0; s < 4; s++) {
              if (s !== ctx.winnerSeat) {
                paoSum += xiapaoBySeat[ctx.winnerSeat] + xiapaoBySeat[s];
              }
            }
          }
          const total = cardScore + paoSum;
          netDeltas[loserSeat] -= total;
          netDeltas[ctx.winnerSeat] += total;
          transfers.push({
            fromSeat: loserSeat,
            toSeat: ctx.winnerSeat,
            cardScore,
            paoScore: paoSum,
            total,
          });
        }

        return {
          seat: ctx.winnerSeat,
          winTile: ctx.winTile,
          hand: ctx.hand,
          melds: ctx.melds,
          baseScore,
          multipliers: [],
          totalMultiplier: 1,
          transfers,
        };
      });

      const cumulativeScores: [number, number, number, number] = [
        state.players[0].score + netDeltas[0],
        state.players[1].score + netDeltas[1],
        state.players[2].score + netDeltas[2],
        state.players[3].score + netDeltas[3],
      ];

      const { nextDealerSeat, nextPrevalentWind } = dealerRotationPolicy.getNextRoundDealer(
        state,
        'win',
        winContexts.map((c) => c.winnerSeat),
        loserSeat,
      );

      return {
        outcome: 'win',
        winType,
        loserSeat,
        winners,
        xiapaoBySeat,
        kongRecords: validKongRecords,
        kongKept: true,
        netDeltas,
        cumulativeScores,
        nextDealerSeat,
        nextPrevalentWind,
      };
    },

    calculateDrawSettlement(state: GameState): RoundSettlement {
      const xiapaoBySeat: [number, number, number, number] = [
        state.players[0].xiapao ?? 0,
        state.players[1].xiapao ?? 0,
        state.players[2].xiapao ?? 0,
        state.players[3].xiapao ?? 0,
      ];
      const validKongRecords = state.kongRecords.filter((k) => !k.invalidated);
      const netDeltas: [number, number, number, number] = [0, 0, 0, 0];

      if (state.config.keepKongOnDraw) {
        for (const k of validKongRecords) {
          for (let i = 0; i < 4; i++) {
            netDeltas[i] += k.scoreDeltas[i];
          }
        }
      }

      const cumulativeScores: [number, number, number, number] = [
        state.players[0].score + netDeltas[0],
        state.players[1].score + netDeltas[1],
        state.players[2].score + netDeltas[2],
        state.players[3].score + netDeltas[3],
      ];

      return {
        outcome: 'draw',
        winners: [],
        xiapaoBySeat,
        kongRecords: state.config.keepKongOnDraw ? validKongRecords : [],
        kongKept: state.config.keepKongOnDraw,
        netDeltas,
        cumulativeScores,
        nextDealerSeat: state.dealerSeat,
        nextPrevalentWind: state.prevalentWind,
      };
    },
  };

  const ruleSet: RuleSet = {
    id: 'henan',
    name: 'MockHenanRuleSet',
    huEvaluator,
    scoreCalculator,
    dealerRotationPolicy,

    createTilePool(config: RuleConfig): readonly TileId[] {
      if (config.includeFlowers) {
        return Array.from({ length: 144 }, (_, i) => i);
      }
      const count = config.includeHonors ? 136 : 108;
      return Array.from({ length: count }, (_, i) => i);
    },

    resolveHunKind(indicatorTile: TileId | null, config: RuleConfig): TileKind | null {
      if (!config.enableHun || indicatorTile === null) return null;
      return getNextTileKind(tileIdToKind(indicatorTile));
    },

    canDiscardTile(state: GameState, _seat: SeatIndex, tile: TileId): boolean {
      if (state.config.enableHun && !state.config.allowDiscardHun && state.hunKind !== null) {
        return tileIdToKind(tile) !== state.hunKind;
      }
      return true;
    },

    canMeldWithTiles(state: GameState, _seat: SeatIndex, tiles: readonly TileId[]): boolean {
      if (state.config.enableHun && !state.config.allowMeldWithHun && state.hunKind !== null) {
        return !tiles.some((t) => tileIdToKind(t) === state.hunKind);
      }
      return true;
    },
  };

  return { ruleSet, controls };
}

/**
 * Helper to create a clean deterministic 136-tile wall (or 108-tile wall) where specific
 * prefix/suffix tiles are placed while preserving every TileId exactly once.
 */
export function buildControlledWall(params: {
  totalTiles?: 108 | 136 | 144;
  dealerHand: readonly TileId[]; // 14 tiles
  seat1Hand?: readonly TileId[]; // up to 13 tiles
  seat2Hand?: readonly TileId[]; // up to 13 tiles
  seat3Hand?: readonly TileId[]; // up to 13 tiles
  tailTiles?: readonly TileId[]; // placed at end of wall (last element is hunIndicator if enableHun, or tail draw)
  nextDraws?: readonly TileId[]; // placed immediately after the 53 dealt tiles (wall[0..])
}): TileId[] {
  const total = params.totalTiles ?? 136;
  const used = new Set<TileId>();
  const addUnique = (arr: readonly TileId[]) => {
    for (const id of arr) {
      if (used.has(id)) {
        throw new Error(`Duplicate TileId ${id} in buildControlledWall`);
      }
      used.add(id);
    }
  };

  const dealerHand = params.dealerHand.slice();
  const seat1Hand = (params.seat1Hand ?? []).slice();
  const seat2Hand = (params.seat2Hand ?? []).slice();
  const seat3Hand = (params.seat3Hand ?? []).slice();
  const nextDraws = (params.nextDraws ?? []).slice();
  const tailTiles = (params.tailTiles ?? []).slice();

  addUnique(dealerHand);
  addUnique(seat1Hand);
  addUnique(seat2Hand);
  addUnique(seat3Hand);
  addUnique(nextDraws);
  addUnique(tailTiles);

  const remaining: TileId[] = [];
  for (let id = 0; id < total; id++) {
    if (!used.has(id)) remaining.push(id);
  }

  const takeRemaining = (count: number): TileId[] => {
    const out = remaining.splice(0, count);
    if (out.length < count) throw new Error('Not enough remaining tiles');
    return out;
  };

  if (dealerHand.length !== 14) throw new Error('dealerHand must have 14 tiles');
  const full1 = [...seat1Hand, ...takeRemaining(13 - seat1Hand.length)];
  const full2 = [...seat2Hand, ...takeRemaining(13 - seat2Hand.length)];
  const full3 = [...seat3Hand, ...takeRemaining(13 - seat3Hand.length)];

  return [...dealerHand, ...full1, ...full2, ...full3, ...nextDraws, ...remaining, ...tailTiles];
}
