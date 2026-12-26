import { MahjongError } from '../../core';
import type { GameState, SeatIndex, Wind } from '../../core';
import type { DealerRotationPolicy } from '../types';

/**
 * 河南麻将轮庄策略（SPEC §4.7）：
 * - 流局（荒庄）：本局庄家继续连庄
 * - 单人胡牌：下局由本局胡牌者坐庄（庄家胡牌则连庄）
 * - 一炮多响：下局由距离放炮者/被抢杠者逆时针方向最近的胡牌者坐庄
 * - 圈风维持不变
 */
export class HenanDealerRotationPolicy implements DealerRotationPolicy {
  getNextRoundDealer(
    state: GameState,
    outcome: 'win' | 'draw',
    winnerSeats: readonly SeatIndex[],
    loserSeat?: SeatIndex,
  ): { readonly nextDealerSeat: SeatIndex; readonly nextPrevalentWind: Wind } {
    if (outcome === 'draw') {
      return {
        nextDealerSeat: state.dealerSeat,
        nextPrevalentWind: state.prevalentWind,
      };
    }

    if (winnerSeats.length === 0) {
      throw new MahjongError(
        'INTERNAL_INVARIANT_VIOLATION',
        'HenanDealerRotationPolicy requires at least one winner on win outcome',
      );
    }

    if (winnerSeats.length === 1) {
      return {
        nextDealerSeat: winnerSeats[0],
        nextPrevalentWind: state.prevalentWind,
      };
    }

    if (loserSeat === undefined) {
      throw new MahjongError(
        'INTERNAL_INVARIANT_VIOLATION',
        'Multi-win dealer rotation requires loserSeat',
        { winnerSeats },
      );
    }

    let closestSeat: SeatIndex | null = null;
    let smallestDistance = Number.POSITIVE_INFINITY;

    for (const seat of winnerSeats) {
      const distance = (seat - loserSeat + 4) % 4;
      if (distance > 0 && distance < smallestDistance) {
        smallestDistance = distance;
        closestSeat = seat;
      }
    }

    if (closestSeat === null) {
      throw new MahjongError(
        'INTERNAL_INVARIANT_VIOLATION',
        'Failed to resolve closest counter-clockwise winner for multi-win',
        { winnerSeats, loserSeat },
      );
    }

    return {
      nextDealerSeat: closestSeat,
      nextPrevalentWind: state.prevalentWind,
    };
  }
}
