import { describe, expect, it } from 'vitest';
import { canFormSevenPairs, createHuEvaluator } from '../../src/algo';
import { makePeng, tilesFromKinds } from './helpers';

const evaluator = createHuEvaluator();

describe('src/algo/hu-seven-pairs', () => {
  it('detects 0-hun seven pairs including 4-of-a-kind split into 2 pairs', () => {
    const hand = tilesFromKinds([0, 0, 0, 0, 4, 4, 9, 9, 15, 15, 27, 27, 31, 31]);
    expect(canFormSevenPairs(hand, [], null, false)).toBe(true);

    const res = evaluator.evaluateWin({
      hand,
      melds: [],
      winTile: hand[13],
      hunKind: null,
      enableHun: false,
      enableFourHunWin: false,
      allowSevenPairs: true,
      isSelfDrawTurn: false,
    });
    expect(res.canHu).toBe(true);
    expect(res.matchedPatterns).toEqual(['seven_pairs']);
  });

  it('supports 1..4 hun wildcards in seven pairs', () => {
    const hunKind = 32; // Fa

    // 1 hun + 1 single + 6 pairs
    const hand1 = tilesFromKinds([0, 0, 2, 2, 4, 4, 9, 9, 15, 15, 27, 27, 31, hunKind]);
    expect(canFormSevenPairs(hand1, [], hunKind, true)).toBe(true);

    // 2 hun + 6 pairs (two hun form a pair together)
    const hand2a = tilesFromKinds([0, 0, 2, 2, 4, 4, 9, 9, 15, 15, 27, 27, hunKind, hunKind]);
    expect(canFormSevenPairs(hand2a, [], hunKind, true)).toBe(true);

    // 2 hun + 2 singles + 5 pairs
    const hand2b = tilesFromKinds([0, 0, 2, 2, 4, 4, 9, 9, 15, 15, 27, 31, hunKind, hunKind]);
    expect(canFormSevenPairs(hand2b, [], hunKind, true)).toBe(true);

    // 3 hun + 3 singles + 4 pairs
    const hand3 = tilesFromKinds([0, 0, 2, 2, 4, 4, 9, 9, 15, 27, 31, hunKind, hunKind, hunKind]);
    expect(canFormSevenPairs(hand3, [], hunKind, true)).toBe(true);

    // 4 hun + 4 singles + 3 pairs
    const hand4 = tilesFromKinds([0, 0, 2, 2, 4, 4, 9, 15, 27, 31, hunKind, hunKind, hunKind, hunKind]);
    expect(canFormSevenPairs(hand4, [], hunKind, true)).toBe(true);

    // 1 hun cannot fix 3 singles
    const fail1 = tilesFromKinds([0, 0, 2, 2, 4, 4, 9, 9, 15, 15, 27, 28, 31, hunKind]);
    expect(canFormSevenPairs(fail1, [], hunKind, true)).toBe(false);
  });

  it('rejects seven pairs when melds exist or allowSevenPairs is false', () => {
    const hand11 = tilesFromKinds([0, 0, 2, 2, 4, 4, 9, 9, 15, 15, 27]);
    expect(canFormSevenPairs(hand11, [makePeng(31)], null, false)).toBe(false);

    const hand14 = tilesFromKinds([0, 0, 2, 2, 4, 4, 9, 9, 15, 15, 27, 27, 31, 31]);
    const res = evaluator.evaluateWin({
      hand: hand14,
      melds: [],
      winTile: hand14[0],
      hunKind: null,
      enableHun: false,
      enableFourHunWin: false,
      allowSevenPairs: false,
      isSelfDrawTurn: true,
    });
    expect(res.canHu).toBe(false);
    expect(res.matchedPatterns).toEqual([]);
  });
});
