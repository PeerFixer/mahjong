import { describe, expect, it } from 'vitest';
import {
  canFormStandard3n2,
  createHuEvaluator,
  splitHandCounts,
} from '../../src/algo';
import { tileKindToId } from '../../src/core';
import { makeConcealedKong, makePeng, tilesFromKinds } from './helpers';

const evaluator = createHuEvaluator();

describe('src/algo/hu-standard', () => {
  it('evaluates basic 0-hun 3n+2 hands across suits and honors', () => {
    // 123w 456t 789p EEE ZZ
    const hand = tilesFromKinds([0, 1, 2, 12, 13, 14, 24, 25, 26, 27, 27, 27, 31, 31]);
    const res = evaluator.evaluateWin({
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
    expect(res.matchedPatterns).toEqual(['standard_3n2']);
    expect(res.hunCount).toBe(0);
  });

  it('rejects cross-suit sequences and honor sequences', () => {
    // 8w-9w-1t (7,8,9) is NOT a valid sequence
    const crossSuit1 = tilesFromKinds([7, 8, 9, 0, 1, 2, 12, 13, 14, 18, 19, 20, 31, 31]);
    expect(
      evaluator.evaluateWin({
        hand: crossSuit1,
        melds: [],
        winTile: crossSuit1[0],
        hunKind: null,
        enableHun: false,
        enableFourHunWin: false,
        allowSevenPairs: true,
        isSelfDrawTurn: false,
      }).canHu,
    ).toBe(false);

    // 8t-9t-1p (16,17,18) is NOT a valid sequence
    const crossSuit2 = tilesFromKinds([16, 17, 18, 0, 1, 2, 3, 4, 5, 18, 19, 20, 31, 31]);
    expect(
      evaluator.evaluateWin({
        hand: crossSuit2,
        melds: [],
        winTile: crossSuit2[0],
        hunKind: null,
        enableHun: false,
        enableFourHunWin: false,
        allowSevenPairs: true,
        isSelfDrawTurn: false,
      }).canHu,
    ).toBe(false);

    // E-S-W (27,28,29) and Zhong-Fa-Bai (31,32,33) are NOT sequences
    const honorSeq = tilesFromKinds([27, 28, 29, 31, 32, 33, 0, 1, 2, 9, 10, 11, 18, 18]);
    expect(
      evaluator.evaluateWin({
        hand: honorSeq,
        melds: [],
        winTile: honorSeq[0],
        hunKind: null,
        enableHun: false,
        enableFourHunWin: false,
        allowSevenPairs: true,
        isSelfDrawTurn: false,
      }).canHu,
    ).toBe(false);
  });

  it('handles 4 identical non-hun tiles split across triplet + sequence/pair', () => {
    // 1111w 23w 456t 789p 22p -> 111w + 123w + 456t + 789p + 22p
    const hand = tilesFromKinds([0, 0, 0, 0, 1, 2, 12, 13, 14, 24, 25, 26, 19, 19]);
    const res = evaluator.evaluateWin({
      hand,
      melds: [],
      winTile: hand[0],
      hunKind: null,
      enableHun: false,
      enableFourHunWin: false,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(res.canHu).toBe(true);
    expect(res.matchedPatterns).toContain('standard_3n2');
  });

  it('supports 1..4 hun wildcards including 8-9 + hun backward sequence and honor filling', () => {
    const hunKind = 31; // Red Dragon

    // 1 hun completing 8w-9w -> 7(hun)-8-9w!
    const hand1 = tilesFromKinds([7, 8, 0, 1, 2, 12, 13, 14, 18, 19, 20, 27, 27, hunKind]);
    const s1 = splitHandCounts(hand1, hunKind, true);
    expect(canFormStandard3n2(s1.nonHunCounts, s1.hunCount, 4)).toBe(true);

    // 2 hun completing an honor triplet (1 East + 2 hun) and a pair (1 Fa + 1 hun)
    // Wait: 1 East + 1 Fa + 2 hun -> needs 3 hun; with 2 hun: 123w 456w 789w 123t + 27(East) + hun + hun -> 123w 456w 789w 123t + (East+hun=pair? No, 12+3=15).
    // 3 melds + East,East + Fa + 3 hun -> East,East,East(hun) + Fa,Fa(hun)? Let's do:
    // 123w 456w 789w + East,East + Fa + 2 hun => East+East+hun (triplet), Fa+hun (pair)
    const hand2 = tilesFromKinds([0, 1, 2, 3, 4, 5, 6, 7, 8, 27, 27, 32, hunKind, hunKind]);
    const s2 = splitHandCounts(hand2, hunKind, true);
    expect(canFormStandard3n2(s2.nonHunCounts, s2.hunCount, 4)).toBe(true);

    // 3 hun completing 3 disjoint melds/pairs:
    // 123w 456w + 1t,3t(needs 2t) + 5p,6p(needs 4p/7p) + 27,27 + 28(single) + 3 hun?
    // Total: 6 + 2 + 2 + 2 + 0 + 3 = 15 (too many). Let's do 6 + 2 + 2 + 1(single 27) + 3 hun = 14:
    // 123w 456w + 1t,3t + 5p,6p + 27 + 3 hun => 1t+2t(hun)+3t, 5p+6p+4p(hun), 27+27(hun) pair... wait 1t,3t(1h), 5p,6p(1h), 27(1h pair) = 3 hun!
    const hand3 = tilesFromKinds([0, 1, 2, 3, 4, 5, 9, 11, 22, 23, 27, hunKind, hunKind, hunKind]);
    const s3 = splitHandCounts(hand3, hunKind, true);
    expect(canFormStandard3n2(s3.nonHunCounts, s3.hunCount, 4)).toBe(true);

    // 4 hun forming pure triplet + completing pair/sequence:
    // 123w 456w 789w + 9p + 4 hun => 123w 456w 789w + (hun,hun,hun) + (9p, hun pair)
    const hand4 = tilesFromKinds([0, 1, 2, 3, 4, 5, 6, 7, 8, 26, hunKind, hunKind, hunKind, hunKind]);
    const s4 = splitHandCounts(hand4, hunKind, true);
    expect(canFormStandard3n2(s4.nonHunCounts, s4.hunCount, 4)).toBe(true);

    // 4 hun does NOT falsely match standard_3n2 if non-hun tiles cannot form 3n+2 even with 4 hun:
    // 1w, 4w, 7w, 1t, 4t, 7t, 1p, 4p, 7p, 27 + 4 hun = 10 completely isolated tiles + 4 hun
    // Needs >= 11 hun to complete 4 melds + 1 pair!
    const badHand4 = tilesFromKinds([0, 3, 6, 9, 12, 15, 18, 21, 24, 27, hunKind, hunKind, hunKind, hunKind]);
    const sb4 = splitHandCounts(badHand4, hunKind, true);
    expect(canFormStandard3n2(sb4.nonHunCounts, sb4.hunCount, 4)).toBe(false);
  });

  it('handles 1..4 melds (reduced hand sizes 11, 8, 5, 2)', () => {
    const hunKind = 33; // Bai

    // 1 meld -> 11 tiles
    const res1 = evaluator.evaluateWin({
      hand: tilesFromKinds([0, 1, 2, 3, 4, 5, 9, 10, 11, 27, 27]),
      melds: [makePeng(18)],
      winTile: tileKindToId(27, 0),
      hunKind,
      enableHun: true,
      enableFourHunWin: true,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(res1.canHu).toBe(true);

    // 2 melds -> 8 tiles with 1 hun
    const res2 = evaluator.evaluateWin({
      hand: tilesFromKinds([0, 1, 2, 9, 11, 28, 28, hunKind]),
      melds: [makePeng(18), makeConcealedKong(19)],
      winTile: tileKindToId(hunKind, 0),
      hunKind,
      enableHun: true,
      enableFourHunWin: true,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(res2.canHu).toBe(true);

    // 3 melds -> 5 tiles
    const res3 = evaluator.evaluateWin({
      hand: tilesFromKinds([7, 8, 27, 27, hunKind]),
      melds: [makePeng(18), makePeng(19), makePeng(20)],
      winTile: tileKindToId(7, 0),
      hunKind,
      enableHun: true,
      enableFourHunWin: true,
      allowSevenPairs: false,
      isSelfDrawTurn: false,
    });
    expect(res3.canHu).toBe(true);

    // 4 melds -> 2 tiles (pair of 1 tile + 1 hun, and pair of 2 hun)
    const res4a = evaluator.evaluateWin({
      hand: tilesFromKinds([0, hunKind]),
      melds: [makePeng(18), makePeng(19), makePeng(20), makePeng(21)],
      winTile: tileKindToId(0, 0),
      hunKind,
      enableHun: true,
      enableFourHunWin: true,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(res4a.canHu).toBe(true);

    const res4b = evaluator.evaluateWin({
      hand: tilesFromKinds([hunKind, hunKind]),
      melds: [makePeng(18), makePeng(19), makePeng(20), makePeng(21)],
      winTile: tileKindToId(hunKind, 1),
      hunKind,
      enableHun: true,
      enableFourHunWin: true,
      allowSevenPairs: true,
      isSelfDrawTurn: true,
    });
    expect(res4b.canHu).toBe(true);
  });
});
