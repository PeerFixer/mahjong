import { describe, expect, it } from 'vitest';
import type { GameState } from '../../src/core';
import { HenanDealerRotationPolicy } from '../../src/rules';
import { createTestGameState } from './helpers';

describe('HenanDealerRotationPolicy', () => {
  const policy = new HenanDealerRotationPolicy();

  it('keeps dealer and prevalent wind on draw', () => {
    const state = createTestGameState({ dealerSeat: 2, prevalentWind: 'south' });
    const next = policy.getNextRoundDealer(state, 'draw', []);
    expect(next).toEqual({
      nextDealerSeat: 2,
      nextPrevalentWind: 'south',
    });
  });

  it('assigns single winner as next dealer (including dealer连庄)', () => {
    const state = createTestGameState({ dealerSeat: 1, prevalentWind: 'east' });

    // Non-dealer wins -> winner becomes dealer
    expect(policy.getNextRoundDealer(state, 'win', [3], 0)).toEqual({
      nextDealerSeat: 3,
      nextPrevalentWind: 'east',
    });

    // Dealer wins -> keeps dealer (连庄)
    expect(policy.getNextRoundDealer(state, 'win', [1])).toEqual({
      nextDealerSeat: 1,
      nextPrevalentWind: 'east',
    });
  });

  it('picks closest counter-clockwise winner from loserSeat on multi-win', () => {
    const state: GameState = createTestGameState({ dealerSeat: 0, prevalentWind: 'east' });

    // Loser = 0; CCW order from 0 is 1 -> 2 -> 3
    expect(policy.getNextRoundDealer(state, 'win', [3, 1], 0).nextDealerSeat).toBe(1);
    expect(policy.getNextRoundDealer(state, 'win', [3, 2], 0).nextDealerSeat).toBe(2);

    // Loser = 2; CCW order from 2 is 3 -> 0 -> 1
    expect(policy.getNextRoundDealer(state, 'win', [1, 0], 2).nextDealerSeat).toBe(0);
    expect(policy.getNextRoundDealer(state, 'win', [1, 3], 2).nextDealerSeat).toBe(3);

    // Loser = 3; CCW order from 3 is 0 -> 1 -> 2
    expect(policy.getNextRoundDealer(state, 'win', [2, 0, 1], 3).nextDealerSeat).toBe(0);
  });
});
