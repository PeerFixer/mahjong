import { MahjongError } from '../../core';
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
import type { DealerRotationPolicy, ScoreCalculator, WinContext } from '../types';
import { HenanDealerRotationPolicy } from './henan-rotation';

const ALL_SEATS: readonly SeatIndex[] = [0, 1, 2, 3];

export class HenanScoreCalculator implements ScoreCalculator {
  private readonly rotationPolicy: DealerRotationPolicy;

  constructor(rotationPolicy: DealerRotationPolicy = new HenanDealerRotationPolicy()) {
    this.rotationPolicy = rotationPolicy;
  }

  meetsMinWinThreshold(_ctx: WinContext, _config: RuleConfig): boolean {
    return true;
  }

  createKongScoreRecord(
    kongType: KongType,
    actorSeat: SeatIndex,
    tileKind: TileKind,
    fromSeat?: SeatIndex,
  ): KongScoreRecord {
    const deltas: [number, number, number, number] = [0, 0, 0, 0];

    switch (kongType) {
      case 'exposed_kong': {
        if (fromSeat === undefined || fromSeat === actorSeat) {
          throw new MahjongError(
            'INVALID_ACTION',
            'exposed_kong requires a valid fromSeat distinct from actorSeat',
            { actorSeat, fromSeat, tileKind },
          );
        }
        deltas[fromSeat] = -2;
        deltas[actorSeat] = 2;
        return {
          kongType,
          actorSeat,
          fromSeat,
          tileKind,
          scoreDeltas: deltas,
        };
      }
      case 'added_kong': {
        for (const seat of ALL_SEATS) {
          if (seat !== actorSeat) {
            deltas[seat] = -1;
          }
        }
        deltas[actorSeat] = 3;
        return {
          kongType,
          actorSeat,
          tileKind,
          scoreDeltas: deltas,
        };
      }
      case 'concealed_kong': {
        for (const seat of ALL_SEATS) {
          if (seat !== actorSeat) {
            deltas[seat] = -2;
          }
        }
        deltas[actorSeat] = 6;
        return {
          kongType,
          actorSeat,
          tileKind,
          scoreDeltas: deltas,
        };
      }
    }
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
        'calculateWinSettlement requires at least one WinContext',
      );
    }

    if ((winType === 'discard_win' || winType === 'robbing_kong') && loserSeat === undefined) {
      throw new MahjongError(
        'INTERNAL_INVARIANT_VIOLATION',
        `${winType} requires loserSeat to be specified`,
      );
    }

    const xiapaoBySeat: [number, number, number, number] = [
      state.config.enableXiaPao ? (state.players[0].xiapao ?? 0) : 0,
      state.config.enableXiaPao ? (state.players[1].xiapao ?? 0) : 0,
      state.config.enableXiaPao ? (state.players[2].xiapao ?? 0) : 0,
      state.config.enableXiaPao ? (state.players[3].xiapao ?? 0) : 0,
    ];

    const netDeltas: [number, number, number, number] = [0, 0, 0, 0];
    const winners: WinnerBreakdown[] = [];

    for (const ctx of winContexts) {
      const winnerSeat = ctx.winnerSeat;
      const multipliers = this.buildMultipliers(state, ctx);
      const totalMultiplier = 2 ** multipliers.length;
      const transfers: TransferDetail[] = [];

      if (winType === 'self_draw') {
        for (const otherSeat of ALL_SEATS) {
          if (otherSeat === winnerSeat) continue;
          const base = this.getPairBaseScore(state, winnerSeat, otherSeat);
          const cardScore = base * totalMultiplier;
          const paoScore = xiapaoBySeat[winnerSeat] + xiapaoBySeat[otherSeat];
          const total = cardScore + paoScore;
          transfers.push({
            fromSeat: otherSeat,
            toSeat: winnerSeat,
            cardScore,
            paoScore,
            total,
          });
          netDeltas[otherSeat] -= total;
          netDeltas[winnerSeat] += total;
        }
      } else if (winType === 'discard_win') {
        const payerSeat = loserSeat!;
        if (payerSeat === winnerSeat) {
          throw new MahjongError(
            'INTERNAL_INVARIANT_VIOLATION',
            'loserSeat cannot be the same as winnerSeat on discard_win',
            { winnerSeat, loserSeat: payerSeat },
          );
        }
        const base = this.getPairBaseScore(state, winnerSeat, payerSeat);
        const cardScore = base * totalMultiplier;
        const paoScore = xiapaoBySeat[winnerSeat] + xiapaoBySeat[payerSeat];
        const total = cardScore + paoScore;
        transfers.push({
          fromSeat: payerSeat,
          toSeat: winnerSeat,
          cardScore,
          paoScore,
          total,
        });
        netDeltas[payerSeat] -= total;
        netDeltas[winnerSeat] += total;
      } else {
        // robbing_kong: loserSeat pays sum of 3 simulated self-draw payments
        const payerSeat = loserSeat!;
        if (payerSeat === winnerSeat) {
          throw new MahjongError(
            'INTERNAL_INVARIANT_VIOLATION',
            'loserSeat cannot be the same as winnerSeat on robbing_kong',
            { winnerSeat, loserSeat: payerSeat },
          );
        }
        let cardScore = 0;
        let paoScore = 0;
        for (const otherSeat of ALL_SEATS) {
          if (otherSeat === winnerSeat) continue;
          const base = this.getPairBaseScore(state, winnerSeat, otherSeat);
          cardScore += base * totalMultiplier;
          paoScore += xiapaoBySeat[winnerSeat] + xiapaoBySeat[otherSeat];
        }
        const total = cardScore + paoScore;
        transfers.push({
          fromSeat: payerSeat,
          toSeat: winnerSeat,
          cardScore,
          paoScore,
          total,
        });
        netDeltas[payerSeat] -= total;
        netDeltas[winnerSeat] += total;
      }

      winners.push({
        seat: winnerSeat,
        winTile: ctx.winTile,
        hand: [...ctx.hand],
        melds: [...ctx.melds],
        baseScore: state.config.baseScore,
        multipliers,
        totalMultiplier,
        transfers,
      });
    }

    const validKongRecords = state.kongRecords.filter((record) => record.invalidated !== true);
    for (const record of validKongRecords) {
      for (const seat of ALL_SEATS) {
        netDeltas[seat] += record.scoreDeltas[seat];
      }
    }

    this.assertZeroSum(netDeltas);

    const cumulativeScores: [number, number, number, number] = [
      state.players[0].score + netDeltas[0],
      state.players[1].score + netDeltas[1],
      state.players[2].score + netDeltas[2],
      state.players[3].score + netDeltas[3],
    ];

    const winnerSeats = winContexts.map((ctx) => ctx.winnerSeat);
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
      xiapaoBySeat,
      kongRecords: validKongRecords,
      kongKept: true,
      netDeltas,
      cumulativeScores,
      nextDealerSeat,
      nextPrevalentWind,
    };
  }

  calculateDrawSettlement(state: GameState): RoundSettlement {
    const xiapaoBySeat: [number, number, number, number] = [
      state.config.enableXiaPao ? (state.players[0].xiapao ?? 0) : 0,
      state.config.enableXiaPao ? (state.players[1].xiapao ?? 0) : 0,
      state.config.enableXiaPao ? (state.players[2].xiapao ?? 0) : 0,
      state.config.enableXiaPao ? (state.players[3].xiapao ?? 0) : 0,
    ];

    const validKongRecords = state.kongRecords.filter((record) => record.invalidated !== true);
    const kongKept = state.config.keepKongOnDraw;
    const netDeltas: [number, number, number, number] = [0, 0, 0, 0];

    if (kongKept) {
      for (const record of validKongRecords) {
        for (const seat of ALL_SEATS) {
          netDeltas[seat] += record.scoreDeltas[seat];
        }
      }
    }

    this.assertZeroSum(netDeltas);

    const cumulativeScores: [number, number, number, number] = [
      state.players[0].score + netDeltas[0],
      state.players[1].score + netDeltas[1],
      state.players[2].score + netDeltas[2],
      state.players[3].score + netDeltas[3],
    ];

    const { nextDealerSeat, nextPrevalentWind } = this.rotationPolicy.getNextRoundDealer(
      state,
      'draw',
      [],
    );

    return {
      outcome: 'draw',
      winners: [],
      xiapaoBySeat,
      kongRecords: kongKept ? validKongRecords : [],
      kongKept,
      netDeltas,
      cumulativeScores,
      nextDealerSeat,
      nextPrevalentWind,
    };
  }

  private getPairBaseScore(state: GameState, winnerSeat: SeatIndex, otherSeat: SeatIndex): number {
    const involvesDealer = winnerSeat === state.dealerSeat || otherSeat === state.dealerSeat;
    return state.config.baseScore + (involvesDealer ? state.config.dealerExtraBase : 0);
  }

  private buildMultipliers(state: GameState, ctx: WinContext): MultiplierItem[] {
    const multipliers: MultiplierItem[] = [];

    if (ctx.isTianHu) {
      multipliers.push({ code: 'tian_hu', label: '天胡', factor: 2 });
    }
    if (ctx.evaluation.matchedPatterns.includes('seven_pairs')) {
      multipliers.push({ code: 'seven_pairs', label: '七对', factor: 2 });
    }
    if (ctx.isGangKai) {
      multipliers.push({ code: 'gang_kai', label: '杠上开花', factor: 2 });
    }
    if (ctx.evaluation.matchedPatterns.includes('four_hun')) {
      multipliers.push({ code: 'four_hun', label: '四混儿', factor: 2 });
    }
    if (state.config.enableHun === true && ctx.evaluation.hunCount === 0) {
      multipliers.push({ code: 'hard_hu', label: '硬胡', factor: 2 });
    }

    return multipliers;
  }

  private assertZeroSum(netDeltas: readonly [number, number, number, number]): void {
    const sum = netDeltas[0] + netDeltas[1] + netDeltas[2] + netDeltas[3];
    if (sum !== 0) {
      throw new MahjongError(
        'INTERNAL_INVARIANT_VIOLATION',
        `Settlement netDeltas must sum to 0, got ${sum}`,
        { netDeltas, sum },
      );
    }
  }
}
