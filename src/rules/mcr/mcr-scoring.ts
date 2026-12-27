import { MahjongError, resolveMinFan } from '../../core';
import type {
  GameState,
  KongScoreRecord,
  KongType,
  MultiplierItem,
  RoundSettlement,
  RuleConfig,
  SeatIndex,
  TileKind,
  TransferDetail,
  WinType,
  WinnerBreakdown,
} from '../../core';
import type {
  DealerRotationPolicy,
  ScoreCalculator,
  WaitFanEstimate,
  WinContext,
} from '../types';
import { evaluateMcrWin } from './mcr-fan-engine';
import { McrDealerRotationPolicy } from './mcr-rotation';
import type { McrFanEngineOptions } from './types';

const ALL_SEATS: readonly SeatIndex[] = [0, 1, 2, 3];

function assertZeroSum(deltas: readonly [number, number, number, number]): void {
  const sum = deltas[0] + deltas[1] + deltas[2] + deltas[3];
  if (sum !== 0) {
    throw new MahjongError(
      'INTERNAL_INVARIANT_VIOLATION',
      `MCR settlement netDeltas must sum to 0, got ${sum}`,
      { deltas },
    );
  }
}

/**
 * 国标麻将（MCR 1998）计分器：
 * - 起胡门槛：不含花牌的基本番 baseFan >= resolveMinFan(config)
 * - 零和计分（底分 B = state.config.baseScore，默认 8）：
 *   - 自摸：其余 3 家各付 B + F，赢家净得 +3 * (B + F)
 *   - 点炮/抢杠（含一炮多响）：放炮/被抢杠者对每位赢家付 B + F_i，其余 2 家各付 B，赢家净得 +3*B + F_i
 *   - 流局：四家净盈亏均为 0，无独立杠分
 */
export class McrScoreCalculator implements ScoreCalculator {
  private readonly rotationPolicy: DealerRotationPolicy;
  private readonly fanEngineOptions?: McrFanEngineOptions;

  constructor(
    rotationPolicy: DealerRotationPolicy = new McrDealerRotationPolicy(),
    fanEngineOptions?: McrFanEngineOptions,
  ) {
    this.rotationPolicy = rotationPolicy;
    this.fanEngineOptions = fanEngineOptions;
  }

  meetsMinWinThreshold(ctx: WinContext, config: RuleConfig): boolean {
    if (!ctx.evaluation.canHu) return false;
    const result = evaluateMcrWin(ctx, this.fanEngineOptions);
    if (!result.isValid) return false;
    return result.baseFan >= resolveMinFan(config);
  }

  estimateWaitFan(ctx: WinContext, config: RuleConfig): WaitFanEstimate {
    const result = evaluateMcrWin(ctx, this.fanEngineOptions);
    const minFan = resolveMinFan(config);
    return {
      baseFan: result.baseFan,
      meetsMinFan: result.isValid && result.baseFan >= minFan,
    };
  }

  createKongScoreRecord(
    kongType: KongType,
    actorSeat: SeatIndex,
    tileKind: TileKind,
    fromSeat?: SeatIndex,
  ): KongScoreRecord {
    // 国标无独立杠分，杠牌仅在胡牌时计入番种
    return {
      kongType,
      actorSeat,
      ...(fromSeat !== undefined ? { fromSeat } : {}),
      tileKind,
      scoreDeltas: [0, 0, 0, 0],
    };
  }

  calculateWinSettlement(
    state: GameState,
    winContexts: readonly WinContext[],
    winType: WinType,
    loserSeat?: SeatIndex,
  ): RoundSettlement {
    if (winContexts.length === 0) {
      throw new MahjongError(
        'INTERNAL_INVARIANT_VIOLATION',
        'McrScoreCalculator requires at least one WinContext',
      );
    }

    const baseScore = state.config.baseScore;
    const netDeltas: [number, number, number, number] = [0, 0, 0, 0];
    const winners: WinnerBreakdown[] = [];

    for (const ctx of winContexts) {
      const winnerSeat = ctx.winnerSeat;
      const fanResult = evaluateMcrWin(ctx, this.fanEngineOptions);
      if (!fanResult.isValid) {
        throw new MahjongError(
          'INTERNAL_INVARIANT_VIOLATION',
          `Invalid MCR winning hand for seat ${winnerSeat}`,
          { winnerSeat },
        );
      }

      const totalFan = fanResult.totalFan;
      const transfers: TransferDetail[] = [];

      if (winType === 'self_draw') {
        const payEach = baseScore + totalFan;
        for (const otherSeat of ALL_SEATS) {
          if (otherSeat === winnerSeat) continue;
          transfers.push({
            fromSeat: otherSeat,
            toSeat: winnerSeat,
            cardScore: payEach,
            paoScore: 0,
            total: payEach,
          });
          netDeltas[otherSeat] -= payEach;
          netDeltas[winnerSeat] += payEach;
        }
      } else {
        const payerSeat = loserSeat ?? ctx.loserSeat;
        if (payerSeat === undefined) {
          throw new MahjongError(
            'INTERNAL_INVARIANT_VIOLATION',
            'Discard/robbing-kong win settlement requires loserSeat',
            { winnerSeat, winType },
          );
        }

        for (const otherSeat of ALL_SEATS) {
          if (otherSeat === winnerSeat) continue;
          const amount = otherSeat === payerSeat ? baseScore + totalFan : baseScore;
          transfers.push({
            fromSeat: otherSeat,
            toSeat: winnerSeat,
            cardScore: amount,
            paoScore: 0,
            total: amount,
          });
          netDeltas[otherSeat] -= amount;
          netDeltas[winnerSeat] += amount;
        }
      }

      const multipliers: MultiplierItem[] = fanResult.fans.map((m) => ({
        code: m.id,
        label: m.name,
        factor: 1,
        fan: m.totalFan,
        ...(m.count > 1 ? { count: m.count } : {}),
      }));

      winners.push({
        seat: winnerSeat,
        winTile: ctx.winTile,
        hand: [...ctx.hand],
        melds: [...ctx.melds],
        baseScore,
        multipliers,
        totalMultiplier: 1,
        baseFan: fanResult.baseFan,
        flowerFan: fanResult.flowerFan,
        totalFan: fanResult.totalFan,
        flowers: [...state.players[winnerSeat].flowers],
        transfers,
      });
    }

    assertZeroSum(netDeltas);

    const cumulativeScores: [number, number, number, number] = [
      state.players[0].score + netDeltas[0],
      state.players[1].score + netDeltas[1],
      state.players[2].score + netDeltas[2],
      state.players[3].score + netDeltas[3],
    ];

    const winnerSeats = winContexts.map((c) => c.winnerSeat);
    const { nextDealerSeat, nextPrevalentWind } = this.rotationPolicy.getNextRoundDealer(
      state,
      'win',
      winnerSeats,
      loserSeat,
    );

    return {
      outcome: 'win',
      winType,
      ...(loserSeat !== undefined ? { loserSeat } : {}),
      winners,
      xiapaoBySeat: [0, 0, 0, 0],
      kongRecords: [],
      kongKept: false,
      netDeltas,
      cumulativeScores,
      nextDealerSeat,
      nextPrevalentWind,
    };
  }

  calculateDrawSettlement(state: GameState): RoundSettlement {
    const netDeltas: [number, number, number, number] = [0, 0, 0, 0];
    assertZeroSum(netDeltas);

    const cumulativeScores: [number, number, number, number] = [
      state.players[0].score,
      state.players[1].score,
      state.players[2].score,
      state.players[3].score,
    ];
    const { nextDealerSeat, nextPrevalentWind } = this.rotationPolicy.getNextRoundDealer(
      state,
      'draw',
      [],
    );

    return {
      outcome: 'draw',
      winners: [],
      xiapaoBySeat: [0, 0, 0, 0],
      kongRecords: [],
      kongKept: false,
      netDeltas,
      cumulativeScores,
      nextDealerSeat,
      nextPrevalentWind,
    };
  }
}
