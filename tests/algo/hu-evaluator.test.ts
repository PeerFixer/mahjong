import { describe, expect, it } from 'vitest';
import { createHuEvaluator, type WinPatternMatcher } from '../../src/algo';
import { makePeng, tilesFromKinds } from './helpers';

const evaluator = createHuEvaluator();

describe('src/algo/hu-evaluator', () => {
  it('triggers four_hun only on self-draw turn when enableHun && enableFourHunWin', () => {
    const hunKind = 0; // 1w
    // Non-standard, non-seven-pairs hand holding 4 hun
    const hand = tilesFromKinds([2, 5, 8, 10, 13, 16, 19, 22, 27, 28, 0, 0, 0, 0]);

    const selfDrawRes = evaluator.evaluateWin({
      hand,
      melds: [],
      winTile: hand[13],
      hunKind,
      enableHun: true,
      enableFourHunWin: true,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(selfDrawRes.canHu).toBe(true);
    expect(selfDrawRes.matchedPatterns).toEqual(['four_hun']);
    expect(selfDrawRes.hunCount).toBe(4);

    // Not self-draw turn -> cannot trigger four_hun
    const discardRes = evaluator.evaluateWin({
      hand,
      melds: [],
      winTile: hand[13],
      hunKind,
      enableHun: true,
      enableFourHunWin: true,
      allowSevenPairs: true,
      isSelfDrawTurn: false,
    });
    expect(discardRes.canHu).toBe(false);

    // enableFourHunWin = false -> cannot trigger four_hun
    const disabledFourHun = evaluator.evaluateWin({
      hand,
      melds: [],
      winTile: hand[13],
      hunKind,
      enableHun: true,
      enableFourHunWin: false,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(disabledFourHun.canHu).toBe(false);

    // enableHun = false -> hunCount is 0, no four_hun
    const noHunRes = evaluator.evaluateWin({
      hand,
      melds: [],
      winTile: hand[13],
      hunKind,
      enableHun: false,
      enableFourHunWin: true,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(noHunRes.canHu).toBe(false);
    expect(noHunRes.hunCount).toBe(0);
  });

  it('returns all matched patterns when four_hun coincides with seven_pairs and/or standard_3n2', () => {
    const hunKind = 33; // Bai

    // 4 hun + 3 pairs + 4 singles => seven_pairs + four_hun (not standard_3n2)
    const sevenAndFour = tilesFromKinds([0, 0, 9, 9, 18, 18, 3, 12, 21, 27, 33, 33, 33, 33]);
    const r1 = evaluator.evaluateWin({
      hand: sevenAndFour,
      melds: [],
      winTile: sevenAndFour[13],
      hunKind,
      enableHun: true,
      enableFourHunWin: true,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(r1.canHu).toBe(true);
    expect(r1.matchedPatterns).toEqual(['seven_pairs', 'four_hun']);

    // 4 hun + 123w 456w 789w + 9p => standard_3n2 + four_hun
    const stdAndFour = tilesFromKinds([0, 1, 2, 3, 4, 5, 6, 7, 8, 26, 33, 33, 33, 33]);
    const r2 = evaluator.evaluateWin({
      hand: stdAndFour,
      melds: [],
      winTile: stdAndFour[13],
      hunKind,
      enableHun: true,
      enableFourHunWin: true,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(r2.canHu).toBe(true);
    expect(r2.matchedPatterns).toEqual(['standard_3n2', 'four_hun']);

    // All three: 11w 22w 33w 5555t + 4 hun =>
    // standard_3n2 (123w + 123w + 555t + 5t,hun,hun + hun,hun)
    // seven_pairs (11w 22w 33w 55t 55t + hun,hun + hun,hun)
    // four_hun
    const allThree = tilesFromKinds([0, 0, 1, 1, 2, 2, 13, 13, 13, 13, 33, 33, 33, 33]);
    const r3 = evaluator.evaluateWin({
      hand: allThree,
      melds: [],
      winTile: allThree[13],
      hunKind,
      enableHun: true,
      enableFourHunWin: true,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(r3.canHu).toBe(true);
    expect(r3.matchedPatterns).toEqual(['standard_3n2', 'seven_pairs', 'four_hun']);
  });

  it('supports four_hun with melds > 0 and rejects invalid hand lengths', () => {
    const hunKind = 31;
    const hand8 = tilesFromKinds([0, 3, 9, 15, 31, 31, 31, 31]);
    const res = evaluator.evaluateWin({
      hand: hand8,
      melds: [makePeng(27), makePeng(28)],
      winTile: hand8[7],
      hunKind,
      enableHun: true,
      enableFourHunWin: true,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(res.canHu).toBe(true);
    expect(res.matchedPatterns).toEqual(['four_hun']);

    // Invalid hand length
    const badLen = evaluator.evaluateWin({
      hand: tilesFromKinds([0, 1, 2]),
      melds: [],
      winTile: 0,
      hunKind: null,
      enableHun: false,
      enableFourHunWin: false,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(badLen.canHu).toBe(false);
    expect(badLen.matchedPatterns).toEqual([]);
  });

  it('supports registering custom extensible pattern matchers', () => {
    const thirteenOrphansMock: WinPatternMatcher = {
      pattern: 'thirteen_orphans',
      matches(input) {
        return input.hand.length === 14 && input.melds.length === 0;
      },
    };
    const customEval = createHuEvaluator([thirteenOrphansMock]);
    const hand = tilesFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 0]);
    const res = customEval.evaluateWin({
      hand,
      melds: [],
      winTile: hand[13],
      hunKind: null,
      enableHun: false,
      enableFourHunWin: false,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(res.canHu).toBe(true);
    expect(res.matchedPatterns).toContain('thirteen_orphans');
  });
});
