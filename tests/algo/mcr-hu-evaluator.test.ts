import { describe, expect, it } from 'vitest';
import { createMcrHuEvaluator } from '../../src/algo';
import { tileKindToId } from '../../src/core';
import { makeConcealedKong, makePeng, tilesFromKinds } from './helpers';

const mcrEvaluator = createMcrHuEvaluator();

const mcrConfig = {
  includeHonors: true,
  enableHun: false,
  enableFourHunWin: false,
  allowDiscardHun: false,
} as const;

describe('src/algo/hu-evaluator (MCR)', () => {
  describe('evaluateWin', () => {
    it('recognizes all 6 MCR winning patterns', () => {
      // 1. standard_3n2
      const std = tilesFromKinds([0, 1, 2, 12, 13, 14, 24, 25, 26, 27, 27, 27, 31, 31]);
      expect(
        mcrEvaluator.evaluateWin({
          hand: std,
          melds: [],
          winTile: std[13],
          hunKind: null,
          enableHun: false,
          enableFourHunWin: false,
          allowSevenPairs: true,
          isSelfDrawTurn: true,
        }),
      ).toEqual({ canHu: true, matchedPatterns: ['standard_3n2'], hunCount: 0 });

      // 2. seven_pairs + standard_3n2 (两般高)
      const both = tilesFromKinds([0, 0, 1, 1, 2, 2, 12, 12, 13, 13, 14, 14, 24, 24]);
      expect(
        mcrEvaluator.evaluateWin({
          hand: both,
          melds: [],
          winTile: both[13],
          hunKind: null,
          enableHun: false,
          enableFourHunWin: false,
          allowSevenPairs: true,
          isSelfDrawTurn: true,
        }),
      ).toEqual({
        canHu: true,
        matchedPatterns: ['standard_3n2', 'seven_pairs'],
        hunCount: 0,
      });

      // 3. thirteen_orphans
      const orphans = tilesFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 8]);
      expect(
        mcrEvaluator.evaluateWin({
          hand: orphans,
          melds: [],
          winTile: orphans[13],
          hunKind: null,
          enableHun: false,
          enableFourHunWin: false,
          allowSevenPairs: true,
          isSelfDrawTurn: false,
        }),
      ).toEqual({
        canHu: true,
        matchedPatterns: ['thirteen_orphans'],
        hunCount: 0,
      });

      // 4. seven_stars_knitted + all_unmatched
      const sevenStars = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 27, 28, 29, 30, 31, 32, 33]);
      expect(
        mcrEvaluator.evaluateWin({
          hand: sevenStars,
          melds: [],
          winTile: sevenStars[13],
          hunKind: null,
          enableHun: false,
          enableFourHunWin: false,
          allowSevenPairs: true,
          isSelfDrawTurn: true,
        }),
      ).toEqual({
        canHu: true,
        matchedPatterns: ['seven_stars_knitted', 'all_unmatched'],
        hunCount: 0,
      });

      // 5. all_unmatched only
      const unmatched = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 23, 26, 27, 28, 29, 30, 31]);
      expect(
        mcrEvaluator.evaluateWin({
          hand: unmatched,
          melds: [],
          winTile: unmatched[13],
          hunKind: null,
          enableHun: false,
          enableFourHunWin: false,
          allowSevenPairs: true,
          isSelfDrawTurn: true,
        }),
      ).toEqual({
        canHu: true,
        matchedPatterns: ['all_unmatched'],
        hunCount: 0,
      });

      // 6. knitted_straight (with 1 meld)
      const knitted = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 23, 26, 27, 27]);
      expect(
        mcrEvaluator.evaluateWin({
          hand: knitted,
          melds: [makePeng(31)],
          winTile: knitted[10],
          hunKind: null,
          enableHun: false,
          enableFourHunWin: false,
          allowSevenPairs: true,
          isSelfDrawTurn: false,
        }),
      ).toEqual({
        canHu: true,
        matchedPatterns: ['knitted_straight'],
        hunCount: 0,
      });
    });

    it('rejects hands containing flower tiles and ignores hun wildcards', () => {
      const flowerId = tileKindToId(35, 0);
      const handWithFlower = [
        ...tilesFromKinds([0, 1, 2, 12, 13, 14, 24, 25, 26, 27, 27, 27, 31]),
        flowerId,
      ];
      const res = mcrEvaluator.evaluateWin({
        hand: handWithFlower,
        melds: [],
        winTile: flowerId,
        hunKind: null,
        enableHun: false,
        enableFourHunWin: false,
        allowSevenPairs: true,
        isSelfDrawTurn: true,
      });
      expect(res).toEqual({ canHu: false, matchedPatterns: [], hunCount: 0 });

      // Non-winning hand with 4 copies of "hunKind" must NOT trigger four_hun in MCR
      const nonWin = tilesFromKinds([0, 0, 0, 0, 2, 5, 8, 10, 13, 16, 19, 22, 27, 28]);
      const resNoHun = mcrEvaluator.evaluateWin({
        hand: nonWin,
        melds: [],
        winTile: nonWin[13],
        hunKind: 0,
        enableHun: true,
        enableFourHunWin: true,
        allowSevenPairs: true,
        isSelfDrawTurn: true,
      });
      expect(resNoHun).toEqual({ canHu: false, matchedPatterns: [], hunCount: 0 });
    });
  });

  describe('findTenpaiWaits', () => {
    it('finds 13-way wait and 1-way wait for thirteen orphans', () => {
      // 13 distinct orphans -> waits on all 13
      const thirteenWay = tilesFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]);
      expect(mcrEvaluator.findTenpaiWaits(thirteenWay, [], mcrConfig, null)).toEqual([
        0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33,
      ]);

      // Missing 9p (26), already has pair of 1w (0) -> waits only on 26
      const oneWay = tilesFromKinds([0, 0, 8, 9, 17, 18, 27, 28, 29, 30, 31, 32, 33]);
      expect(mcrEvaluator.findTenpaiWaits(oneWay, [], mcrConfig, null)).toEqual([26]);
    });

    it('finds waits for seven stars knitted / all unmatched', () => {
      // 147w (0,3,6) + 258t (10,13,16) + 3p (20) + 6 honors (27..32) = 13 tiles
      // Missing: 6p(23), 9p(26), Bai(33)
      const hand13 = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 27, 28, 29, 30, 31, 32]);
      expect(mcrEvaluator.findTenpaiWaits(hand13, [], mcrConfig, null)).toEqual([23, 26, 33]);
    });

    it('finds waits for knitted straight (both concealed and with 1 meld)', () => {
      // Concealed: missing 9p (26) from 147w + 258t + 36p + 31,31,31 + 27,27
      const missingKnitted = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 23, 31, 31, 31, 27, 27]);
      expect(mcrEvaluator.findTenpaiWaits(missingKnitted, [], mcrConfig, null)).toEqual([26]);

      // With 1 meld: 147w + 258t + 369p + single 27 (10 tiles) -> tanki wait on 27
      const tankiWithMeld = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 23, 26, 27]);
      expect(
        mcrEvaluator.findTenpaiWaits(tankiWithMeld, [makePeng(31)], mcrConfig, null),
      ).toEqual([27]);
    });

    it('does not include impossible 5th-copy waits when 4 copies are in hand', () => {
      // 1111w + 23w + 23w + 456t + 77p = 13 tiles
      // Structurally 1w(0) would make 111w+123w+123w+456t+77p, but 4 copies of 1w are already in hand!
      // Valid waits: 4w(3) -> 111w+123w+234w+456t+77p, and 7p(24) -> 11w+123w+123w+456t+777p.
      const fourInHand = tilesFromKinds([0, 0, 0, 0, 1, 2, 1, 2, 12, 13, 14, 24, 24]);
      const waits = mcrEvaluator.findTenpaiWaits(fourInHand, [], mcrConfig, null);
      expect(waits).toEqual([3, 24]);
      expect(waits).not.toContain(0);
    });
  });

  describe('analyzeDiscardTenpai', () => {
    it('finds discard hints for MCR special patterns and respects visiblePool isolation', () => {
      // 13 distinct orphans + 1 junk tile 5w (4)
      const hand14 = tilesFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 4]);
      const junkTile = hand14[13];

      const visiblePool = {
        ownHand: hand14,
        ownMelds: [],
        allDiscards: [tileKindToId(0, 1)], // 1w copy 1 discarded -> 2 left (copy 0 in hand)
        otherPublicMelds: [makeConcealedKong(8)], // concealed kong of 9w MUST NOT be deducted
        hunIndicator: null,
      };

      const hints = mcrEvaluator.analyzeDiscardTenpai(hand14, [], mcrConfig, null, visiblePool);
      expect(hints).toHaveLength(1);
      expect(hints[0].discardTile).toBe(junkTile);
      expect(hints[0].waits).toHaveLength(13);

      const wait1w = hints[0].waits.find((w) => w.tileKind === 0);
      const wait9w = hints[0].waits.find((w) => w.tileKind === 8);
      expect(wait1w?.remainingCount).toBe(2); // 4 - 1(own) - 1(discard)
      expect(wait9w?.remainingCount).toBe(3); // 4 - 1(own), concealed kong ignored
    });
  });

  describe('computeShanten', () => {
    it('computes exact shanten for thirteen orphans, all unmatched, and knitted straight', () => {
      // Thirteen orphans tenpai (13 distinct) -> shanten 0, 13 ukeire
      const orphanTenpai = tilesFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]);
      const sOrphan = mcrEvaluator.computeShanten(orphanTenpai, [], null, false);
      expect(sOrphan.shanten).toBe(0);
      expect(sOrphan.ukeireKinds).toEqual([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]);

      // Thirteen orphans win -> shanten -1
      const orphanWin = tilesFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 0]);
      expect(mcrEvaluator.computeShanten(orphanWin, [], null, false)).toEqual({
        shanten: -1,
        ukeireKinds: [],
      });

      // All unmatched tenpai -> shanten 0, ukeire [23, 26, 33]
      const unmatchedTenpai = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 27, 28, 29, 30, 31, 32]);
      const sUnmatched = mcrEvaluator.computeShanten(unmatchedTenpai, [], null, false);
      expect(sUnmatched.shanten).toBe(0);
      expect(sUnmatched.ukeireKinds).toEqual([23, 26, 33]);

      // Knitted straight tenpai (0 melds) -> shanten 0, ukeire [26]
      const knittedTenpai = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 23, 31, 31, 31, 27, 27]);
      const sKnitted = mcrEvaluator.computeShanten(knittedTenpai, [], null, false);
      expect(sKnitted.shanten).toBe(0);
      expect(sKnitted.ukeireKinds).toEqual([26]);

      // Knitted straight win (1 meld) -> shanten -1
      const knittedWin = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 23, 26, 27, 27]);
      expect(mcrEvaluator.computeShanten(knittedWin, [makePeng(31)], null, false)).toEqual({
        shanten: -1,
        ukeireKinds: [],
      });
    });
  });
});
