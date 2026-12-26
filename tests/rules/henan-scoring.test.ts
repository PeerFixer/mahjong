import { describe, expect, it } from 'vitest';
import { MahjongError } from '../../src/core';
import type { RoundSettlement } from '../../src/core';
import { HenanScoreCalculator } from '../../src/rules';
import { createTestGameState, createTestWinContext } from './helpers';

function expectZeroSum(settlement: RoundSettlement): void {
  const sum =
    settlement.netDeltas[0] +
    settlement.netDeltas[1] +
    settlement.netDeltas[2] +
    settlement.netDeltas[3];
  expect(sum).toBe(0);
}

describe('HenanScoreCalculator', () => {
  const calc = new HenanScoreCalculator();

  it('always meets min win threshold for Henan', () => {
    const state = createTestGameState();
    const ctx = createTestWinContext(0);
    expect(calc.meetsMinWinThreshold(ctx, state.config)).toBe(true);
  });

  it('creates zero-sum kong score records for exposed (+2), added (+3), concealed (+6)', () => {
    const exposed = calc.createKongScoreRecord('exposed_kong', 1, 5, 3);
    expect(exposed.scoreDeltas).toEqual([0, 2, 0, -2]);
    expect(exposed.scoreDeltas.reduce((a, b) => a + b, 0)).toBe(0);

    const added = calc.createKongScoreRecord('added_kong', 2, 8);
    expect(added.scoreDeltas).toEqual([-1, -1, 3, -1]);
    expect(added.scoreDeltas.reduce((a, b) => a + b, 0)).toBe(0);

    const concealed = calc.createKongScoreRecord('concealed_kong', 0, 12);
    expect(concealed.scoreDeltas).toEqual([6, -2, -2, -2]);
    expect(concealed.scoreDeltas.reduce((a, b) => a + b, 0)).toBe(0);

    expect(() => calc.createKongScoreRecord('exposed_kong', 1, 5)).toThrowError(MahjongError);
    expect(() => calc.createKongScoreRecord('exposed_kong', 1, 5, 1)).toThrowError(MahjongError);
  });

  it('calculates self-draw settlement with multipliers and unmultiplied xiapao', () => {
    const state = createTestGameState({
      config: { enableHun: true, enableXiaPao: true, baseScore: 1, dealerExtraBase: 0 },
      dealerSeat: 0,
      players: {
        0: { xiapao: 2, score: 10 },
        1: { xiapao: 1, score: -5 },
        2: { xiapao: 0, score: 0 },
        3: { xiapao: 3, score: -5 },
      },
    });

    // Seat 0 self-draws with hard_hu (hunCount=0 with enableHun=true) -> M = 2
    // Card score = 1 * 2 = 2 from each loser.
    // Pao: 0->1: 2+1=3 (total 5), 0->2: 2+0=2 (total 4), 0->3: 2+3=5 (total 7).
    const ctx = createTestWinContext(0, { winType: 'self_draw', hunCount: 0 });
    const settlement = calc.calculateWinSettlement(state, [ctx], 'self_draw');

    expectZeroSum(settlement);
    expect(settlement.winners).toHaveLength(1);
    expect(settlement.winners[0].multipliers.map((m) => m.code)).toEqual(['hard_hu']);
    expect(settlement.winners[0].totalMultiplier).toBe(2);
    expect(settlement.netDeltas).toEqual([16, -5, -4, -7]);
    expect(settlement.cumulativeScores).toEqual([26, -10, -4, -12]);
    expect(settlement.nextDealerSeat).toBe(0);
  });

  it('triggers all 5 multipliers accurately and NEVER triggers hard_hu when enableHun=false', () => {
    // 1) enableHun=true, tian_hu + seven_pairs + four_hun (hunCount=4 -> NO hard_hu)
    const hunState = createTestGameState({
      config: { enableHun: true, enableXiaPao: false, baseScore: 1 },
      dealerSeat: 0,
    });
    const hunCtx = createTestWinContext(0, {
      isTianHu: true,
      matchedPatterns: ['seven_pairs', 'four_hun'],
      hunCount: 4,
    });
    const hunSettlement = calc.calculateWinSettlement(hunState, [hunCtx], 'self_draw');
    expectZeroSum(hunSettlement);
    expect(hunSettlement.winners[0].multipliers.map((m) => m.code)).toEqual([
      'tian_hu',
      'seven_pairs',
      'four_hun',
    ]);
    expect(hunSettlement.winners[0].totalMultiplier).toBe(8);
    expect(hunSettlement.netDeltas).toEqual([24, -8, -8, -8]);

    // 2) enableHun=true, gang_kai + hard_hu (hunCount=0) -> M = 4
    const gangKaiCtx = createTestWinContext(1, {
      isGangKai: true,
      hunCount: 0,
    });
    const gangKaiSettlement = calc.calculateWinSettlement(hunState, [gangKaiCtx], 'self_draw');
    expectZeroSum(gangKaiSettlement);
    expect(gangKaiSettlement.winners[0].multipliers.map((m) => m.code)).toEqual([
      'gang_kai',
      'hard_hu',
    ]);
    expect(gangKaiSettlement.winners[0].totalMultiplier).toBe(4);
    expect(gangKaiSettlement.netDeltas).toEqual([-4, 12, -4, -4]);

    // 3) enableHun=false, hunCount=0 -> MUST NOT trigger hard_hu!
    const plainState = createTestGameState({
      config: { enableHun: false, enableXiaPao: false, baseScore: 1 },
      dealerSeat: 0,
    });
    const plainCtx = createTestWinContext(0, { hunCount: 0 });
    const plainSettlement = calc.calculateWinSettlement(plainState, [plainCtx], 'self_draw');
    expectZeroSum(plainSettlement);
    expect(plainSettlement.winners[0].multipliers).toEqual([]);
    expect(plainSettlement.winners[0].totalMultiplier).toBe(1);
    expect(plainSettlement.netDeltas).toEqual([3, -1, -1, -1]);
  });

  it('calculates discard_win and multi-win (一炮多响) with dealerExtraBase=1', () => {
    const state = createTestGameState({
      config: { enableHun: false, enableXiaPao: true, baseScore: 1, dealerExtraBase: 1 },
      dealerSeat: 0,
      players: {
        0: { xiapao: 1 },
        1: { xiapao: 2 },
        2: { xiapao: 3 },
        3: { xiapao: 0 },
      },
    });

    // Seat 2 discards, Seat 0 (dealer) and Seat 1 win (multi-win).
    // 2 -> 0: B(0,2) = 1+1 = 2, M=1 -> card=2, pao=1+3=4 -> total=6
    // 2 -> 1: B(1,2) = 1+0 = 1, M=1 -> card=1, pao=2+3=5 -> total=6
    // Closest CCW from loserSeat=2 among [0, 1] is seat 0.
    const ctx0 = createTestWinContext(0, { winType: 'discard_win', loserSeat: 2 });
    const ctx1 = createTestWinContext(1, { winType: 'discard_win', loserSeat: 2 });

    const settlement = calc.calculateWinSettlement(state, [ctx0, ctx1], 'discard_win', 2);
    expectZeroSum(settlement);
    expect(settlement.netDeltas).toEqual([6, 6, -12, 0]);
    expect(settlement.nextDealerSeat).toBe(0);
  });

  it('calculates robbing_kong (3x package pay) and ignores invalidated kong records', () => {
    const validKong = calc.createKongScoreRecord('concealed_kong', 0, 1); // [6, -2, -2, -2]
    const robbedKong = {
      ...calc.createKongScoreRecord('added_kong', 2, 5), // [-1, -1, 3, -1]
      invalidated: true,
    };

    const state = createTestGameState({
      config: { enableHun: true, enableXiaPao: true, baseScore: 1, dealerExtraBase: 1 },
      dealerSeat: 0,
      players: {
        0: { xiapao: 1 },
        1: { xiapao: 2 },
        2: { xiapao: 0 },
        3: { xiapao: 3 },
      },
      kongRecords: [validKong, robbedKong],
    });

    // Seat 1 robs Seat 2's added_kong (hunCount=1, so no hard_hu, M=1).
    // Simulated self-draw payments to Seat 1:
    //   from 0 (dealer): B(1,0) = 1+1 = 2, pao = 2+1 = 3
    //   from 2:          B(1,2) = 1+0 = 1, pao = 2+0 = 2
    //   from 3:          B(1,3) = 1+0 = 1, pao = 2+3 = 5
    // Seat 2 pays sum: cardScore = 2+1+1 = 4, paoScore = 3+2+5 = 10, total = 14.
    // Plus validKong [6, -2, -2, -2] (robbedKong invalidated and excluded):
    // netDeltas = [6, 14-2, -14-2, -2] = [6, 12, -16, -2].
    const ctx = createTestWinContext(1, {
      winType: 'robbing_kong',
      loserSeat: 2,
      hunCount: 1,
      isRobbingKong: true,
    });
    const settlement = calc.calculateWinSettlement(state, [ctx], 'robbing_kong', 2);

    expectZeroSum(settlement);
    expect(settlement.kongRecords).toHaveLength(1);
    expect(settlement.kongRecords[0]).toEqual(validKong);
    expect(settlement.winners[0].transfers).toEqual([
      { fromSeat: 2, toSeat: 1, cardScore: 4, paoScore: 10, total: 14 },
    ]);
    expect(settlement.netDeltas).toEqual([6, 12, -16, -2]);
    expect(settlement.nextDealerSeat).toBe(1);
  });

  it('calculates draw settlement with keepKongOnDraw=true vs false and ignores xiapao', () => {
    const kong1 = calc.createKongScoreRecord('exposed_kong', 1, 2, 0); // [-2, 2, 0, 0]
    const kong2 = calc.createKongScoreRecord('concealed_kong', 3, 4); // [-2, -2, -2, 6]
    const invalidatedKong = {
      ...calc.createKongScoreRecord('added_kong', 2, 9),
      invalidated: true,
    };

    const basePlayers = {
      0: { xiapao: 3, score: 10 },
      1: { xiapao: 2, score: 0 },
      2: { xiapao: 1, score: -5 },
      3: { xiapao: 0, score: -5 },
    };

    // keepKongOnDraw = true
    const keepState = createTestGameState({
      config: { enableXiaPao: true, keepKongOnDraw: true },
      dealerSeat: 2,
      players: basePlayers,
      kongRecords: [kong1, kong2, invalidatedKong],
    });
    const keepDraw = calc.calculateDrawSettlement(keepState);
    expectZeroSum(keepDraw);
    expect(keepDraw.outcome).toBe('draw');
    expect(keepDraw.winners).toEqual([]);
    expect(keepDraw.kongKept).toBe(true);
    expect(keepDraw.kongRecords).toHaveLength(2);
    expect(keepDraw.netDeltas).toEqual([-4, 0, -2, 6]);
    expect(keepDraw.cumulativeScores).toEqual([6, 0, -7, 1]);
    expect(keepDraw.nextDealerSeat).toBe(2);

    // keepKongOnDraw = false
    const voidState = createTestGameState({
      config: { enableXiaPao: true, keepKongOnDraw: false },
      dealerSeat: 2,
      players: basePlayers,
      kongRecords: [kong1, kong2, invalidatedKong],
    });
    const voidDraw = calc.calculateDrawSettlement(voidState);
    expectZeroSum(voidDraw);
    expect(voidDraw.outcome).toBe('draw');
    expect(voidDraw.kongKept).toBe(false);
    expect(voidDraw.kongRecords).toEqual([]);
    expect(voidDraw.netDeltas).toEqual([0, 0, 0, 0]);
    expect(voidDraw.cumulativeScores).toEqual([10, 0, -5, -5]);
    expect(voidDraw.nextDealerSeat).toBe(2);
  });
});
