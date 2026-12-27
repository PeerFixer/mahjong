import type { GameState, SeatIndex, Wind } from '../../core';
import type { DealerRotationPolicy } from '../types';

const WIND_CYCLE: readonly Wind[] = ['east', 'south', 'west', 'north'];

/**
 * 国标麻将（MCR 1998）轮庄策略：
 * - 严格每局逆时针轮庄（无论谁胡牌或流局，无连庄）
 * - 每完成 4 局推进 1 个圈风（east -> south -> west -> north -> east）
 */
export class McrDealerRotationPolicy implements DealerRotationPolicy {
  getNextRoundDealer(
    state: GameState,
    _outcome: 'win' | 'draw',
    _winnerSeats: readonly SeatIndex[],
    _loserSeat?: SeatIndex,
  ): { readonly nextDealerSeat: SeatIndex; readonly nextPrevalentWind: Wind } {
    const nextDealerSeat = ((state.dealerSeat + 1) % 4) as SeatIndex;
    const currentWindIdx = WIND_CYCLE.indexOf(state.prevalentWind);
    const shouldAdvanceWind = state.roundIndex % 4 === 0;
    const nextPrevalentWind = shouldAdvanceWind
      ? WIND_CYCLE[(currentWindIdx + 1) % WIND_CYCLE.length]
      : state.prevalentWind;

    return {
      nextDealerSeat,
      nextPrevalentWind,
    };
  }
}
