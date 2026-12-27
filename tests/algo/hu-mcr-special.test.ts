import { describe, expect, it } from 'vitest';
import {
  canFormAllUnmatched,
  canFormKnittedStraight,
  canFormSevenStarsKnitted,
  canFormThirteenOrphans,
  countTilesByKind,
} from '../../src/algo';
import { makePeng, tilesFromKinds } from './helpers';

function countsFromKinds(kinds: readonly number[]): Uint8Array {
  return countTilesByKind(tilesFromKinds(kinds));
}

describe('src/algo/hu-mcr-special', () => {
  describe('canFormThirteenOrphans', () => {
    it('returns pairKind for valid 13-orphan hands', () => {
      // 1w,9w,1t,9t,1p,9p,E,S,W,N,Z,F,B + pair of 1w(0)
      const c1 = countsFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 0]);
      expect(canFormThirteenOrphans(c1, 0)).toBe(0);

      // Pair of White Dragon (33)
      const c2 = countsFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 33]);
      expect(canFormThirteenOrphans(c2, 0)).toBe(33);

      // Also works with plain number[]
      expect(canFormThirteenOrphans(Array.from(c2), 0)).toBe(33);
    });

    it('rejects invalid 13-orphan hands', () => {
      // Missing 9p (26), has two pairs instead
      const twoPairs = countsFromKinds([0, 0, 8, 8, 9, 17, 18, 27, 28, 29, 30, 31, 32, 33]);
      expect(canFormThirteenOrphans(twoPairs, 0)).toBeNull();

      // Contains non-orphan tile (2w = 1)
      const withMiddle = countsFromKinds([0, 1, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]);
      expect(canFormThirteenOrphans(withMiddle, 0)).toBeNull();

      // Only 13 tiles
      const thirteen = countsFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]);
      expect(canFormThirteenOrphans(thirteen, 0)).toBeNull();

      // Has meld (not concealed)
      const valid = countsFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 0]);
      expect(canFormThirteenOrphans(valid, 1)).toBeNull();
    });
  });

  describe('canFormSevenStarsKnitted', () => {
    it('recognizes valid seven stars knitted hands across permutations', () => {
      // Wan: 1,4,7 (0,3,6); Tiao: 2,5,8 (10,13,16); Tong: 3 (20) + all 7 honors (27..33)
      const kinds = [0, 3, 6, 10, 13, 16, 20, 27, 28, 29, 30, 31, 32, 33];
      const res = canFormSevenStarsKnitted(countsFromKinds(kinds), 0);
      expect(res).toEqual(kinds);

      // Different permutation: Wan 3,6 (2,5), Tiao 1,4,7 (9,12,15), Tong 2,8 (19,25) + 7 honors
      const kinds2 = [2, 5, 9, 12, 15, 19, 25, 27, 28, 29, 30, 31, 32, 33];
      expect(canFormSevenStarsKnitted(countsFromKinds(kinds2), 0)).toEqual(kinds2);
    });

    it('rejects non-seven-stars hands', () => {
      // Only 6 honors + 8 knitted suit tiles (all unmatched, not seven stars)
      const sixHonors = [0, 3, 6, 10, 13, 16, 20, 23, 27, 28, 29, 30, 31, 32];
      expect(canFormSevenStarsKnitted(countsFromKinds(sixHonors), 0)).toBeNull();

      // Two suits sharing same residue class (1,4,7 wan + 1,4,7 tiao)
      const sameClass = [0, 3, 6, 9, 12, 15, 20, 27, 28, 29, 30, 31, 32, 33];
      expect(canFormSevenStarsKnitted(countsFromKinds(sameClass), 0)).toBeNull();

      // Duplicate tile
      const dup = [0, 0, 6, 10, 13, 16, 20, 27, 28, 29, 30, 31, 32, 33];
      expect(canFormSevenStarsKnitted(countsFromKinds(dup), 0)).toBeNull();

      // Not concealed
      const valid = [0, 3, 6, 10, 13, 16, 20, 27, 28, 29, 30, 31, 32, 33];
      expect(canFormSevenStarsKnitted(countsFromKinds(valid), 1)).toBeNull();
    });
  });

  describe('canFormAllUnmatched', () => {
    it('recognizes all unmatched with 5, 6, or 7 honors (including seven stars)', () => {
      // 9 suit tiles (full 147w, 258t, 369p) + 5 honors
      const fiveHonors = [0, 3, 6, 10, 13, 16, 20, 23, 26, 27, 28, 29, 30, 31];
      expect(canFormAllUnmatched(countsFromKinds(fiveHonors), 0)).toEqual(fiveHonors);

      // 8 suit tiles + 6 honors
      const sixHonors = [0, 3, 6, 10, 13, 16, 20, 23, 27, 28, 29, 30, 31, 32];
      expect(canFormAllUnmatched(countsFromKinds(sixHonors), 0)).toEqual(sixHonors);

      // 7 suit tiles + 7 honors (Seven Stars Knitted is also All Unmatched)
      const sevenStars = [0, 3, 6, 10, 13, 16, 20, 27, 28, 29, 30, 31, 32, 33];
      expect(canFormAllUnmatched(countsFromKinds(sevenStars), 0)).toEqual(sevenStars);
    });

    it('rejects hands with duplicate tiles, mixed residue classes, or melds', () => {
      // Mixed residue classes within Wan (1w=0 and 2w=1)
      const mixed = [0, 1, 6, 10, 13, 16, 20, 23, 26, 27, 28, 29, 30, 31];
      expect(canFormAllUnmatched(countsFromKinds(mixed), 0)).toBeNull();

      // Duplicate honor
      const dupHonor = [0, 3, 6, 10, 13, 16, 20, 23, 26, 27, 27, 29, 30, 31];
      expect(canFormAllUnmatched(countsFromKinds(dupHonor), 0)).toBeNull();

      // Not concealed
      const valid = [0, 3, 6, 10, 13, 16, 20, 23, 26, 27, 28, 29, 30, 31];
      expect(canFormAllUnmatched(countsFromKinds(valid), 1)).toBeNull();
    });
  });

  describe('canFormKnittedStraight', () => {
    it('decomposes concealed knitted straight (0 melds) with extra sequence or triplet', () => {
      // 147w (0,3,6) + 258t (10,13,16) + 369p (20,23,26) + 123w (0,1,2) + pair 27,27
      const withSeq = [0, 3, 6, 10, 13, 16, 20, 23, 26, 0, 1, 2, 27, 27];
      const resSeq = canFormKnittedStraight(countsFromKinds(withSeq), []);
      expect(resSeq).toEqual([
        {
          pattern: 'knitted_straight',
          knittedKinds: [0, 3, 6, 10, 13, 16, 20, 23, 26],
          extraConcealedMeld: { kind: 'seq', baseKind: 0, tileKinds: [0, 1, 2] },
          pairKind: 27,
        },
      ]);

      // With triplet of Zhong (31,31,31) + pair of 5w (4,4)
      const withTriplet = [2, 5, 8, 9, 12, 15, 19, 22, 25, 31, 31, 31, 4, 4];
      const resTriplet = canFormKnittedStraight(countsFromKinds(withTriplet), []);
      expect(resTriplet).toEqual([
        {
          pattern: 'knitted_straight',
          knittedKinds: [2, 5, 8, 9, 12, 15, 19, 22, 25],
          extraConcealedMeld: { kind: 'triplet', baseKind: 31, tileKinds: [31, 31, 31] },
          pairKind: 4,
        },
      ]);
    });

    it('decomposes knitted straight with 1 open meld (extraConcealedMeld = null)', () => {
      // 11 concealed tiles: 147w + 258t + 369p + pair 33,33 + 1 peng meld
      const hand11 = [0, 3, 6, 10, 13, 16, 20, 23, 26, 33, 33];
      const res = canFormKnittedStraight(countsFromKinds(hand11), [makePeng(27)]);
      expect(res).toEqual([
        {
          pattern: 'knitted_straight',
          knittedKinds: [0, 3, 6, 10, 13, 16, 20, 23, 26],
          extraConcealedMeld: null,
          pairKind: 33,
        },
      ]);
    });

    it('rejects knitted straight with > 1 meld or incomplete knitted set', () => {
      // 2 melds -> impossible
      const hand8 = [0, 3, 6, 10, 13, 16, 20, 23];
      expect(canFormKnittedStraight(countsFromKinds(hand8), [makePeng(27), makePeng(28)])).toEqual(
        [],
      );

      // Missing 9p (26), replaced by 8p (25)
      const missingOne = [0, 3, 6, 10, 13, 16, 20, 23, 25, 0, 1, 2, 27, 27];
      expect(canFormKnittedStraight(countsFromKinds(missingOne), [])).toEqual([]);

      // 1 meld, remaining 2 tiles not a pair
      const notPair = [0, 3, 6, 10, 13, 16, 20, 23, 26, 32, 33];
      expect(canFormKnittedStraight(countsFromKinds(notPair), [makePeng(27)])).toEqual([]);
    });
  });
});
