import { describe, expect, it } from 'vitest';
import {
  countTilesByKind,
  decomposeMcrHand,
  decomposeStandard3n2,
} from '../../src/algo';
import { tileKindToId } from '../../src/core';
import { makePeng, tilesFromKinds } from './helpers';

describe('src/algo/decompose', () => {
  describe('decomposeStandard3n2', () => {
    it('enumerates both 3-sequences and 3-triplets for 111222333w', () => {
      // 111222333w + 456t + 55p
      const counts = countTilesByKind(
        tilesFromKinds([0, 0, 0, 1, 1, 1, 2, 2, 2, 12, 13, 14, 22, 22]),
      );
      const decomps = decomposeStandard3n2(counts);
      expect(decomps).toHaveLength(2);

      const seqOnly = decomps.find(
        (d) => d.concealedMelds.filter((m) => m.kind === 'seq').length === 4,
      );
      const withTriplets = decomps.find(
        (d) => d.concealedMelds.filter((m) => m.kind === 'triplet').length === 3,
      );
      expect(seqOnly).toBeDefined();
      expect(withTriplets).toBeDefined();
      expect(seqOnly?.pairKind).toBe(22);
      expect(withTriplets?.pairKind).toBe(22);
    });

    it('deduplicates [triplet(0), seq(0)] vs [seq(0), triplet(0)] when 4 copies exist', () => {
      // 1111w + 2w + 3w + 456t + 789p + 27,27
      const counts = countTilesByKind(
        tilesFromKinds([0, 0, 0, 0, 1, 2, 12, 13, 14, 24, 25, 26, 27, 27]),
      );
      const decomps = decomposeStandard3n2(counts);
      expect(decomps).toHaveLength(1);
      expect(decomps[0].pairKind).toBe(27);
      expect(decomps[0].concealedMelds).toEqual([
        { kind: 'seq', baseKind: 0, tileKinds: [0, 1, 2] },
        { kind: 'triplet', baseKind: 0, tileKinds: [0, 0, 0] },
        { kind: 'seq', baseKind: 12, tileKinds: [12, 13, 14] },
        { kind: 'seq', baseKind: 24, tileKinds: [24, 25, 26] },
      ]);
    });

    it('enumerates both 4-identical-sequences and triplet+seq decompositions for 111122223333w+55p', () => {
      const counts = countTilesByKind(
        tilesFromKinds([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 22, 22]),
      );
      const decomps = decomposeStandard3n2(counts);
      expect(decomps).toHaveLength(2);
      expect(
        decomps.some((d) => d.concealedMelds.every((m) => m.kind === 'seq' && m.baseKind === 0)),
      ).toBe(true);
      expect(
        decomps.some(
          (d) =>
            d.concealedMelds.filter((m) => m.kind === 'triplet').length === 3 &&
            d.concealedMelds.filter((m) => m.kind === 'seq').length === 1,
        ),
      ).toBe(true);
    });

    it('handles 2-tile hand (4 open melds)', () => {
      const counts = countTilesByKind(tilesFromKinds([31, 31]));
      const decomps = decomposeStandard3n2(counts);
      expect(decomps).toEqual([
        {
          pattern: 'standard_3n2',
          concealedMelds: [],
          pairKind: 31,
        },
      ]);
    });
  });

  describe('decomposeMcrHand', () => {
    it('emits both standard_3n2 and seven_pairs for ryanpeikou (两般高)', () => {
      // 112233w 445566t 77p
      const hand = tilesFromKinds([0, 0, 1, 1, 2, 2, 12, 12, 13, 13, 14, 14, 24, 24]);
      const decomps = decomposeMcrHand(hand, []);
      const patterns = decomps.map((d) => d.pattern);
      expect(patterns).toContain('standard_3n2');
      expect(patterns).toContain('seven_pairs');

      const sevenPairs = decomps.find((d) => d.pattern === 'seven_pairs');
      expect(sevenPairs).toEqual({
        pattern: 'seven_pairs',
        pairKinds: [0, 1, 2, 12, 13, 14, 24],
      });
    });

    it('emits both seven_stars_knitted and all_unmatched for seven stars hand', () => {
      const hand = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 27, 28, 29, 30, 31, 32, 33]);
      const decomps = decomposeMcrHand(hand, []);
      const patterns = decomps.map((d) => d.pattern);
      expect(patterns).toEqual(['seven_stars_knitted', 'all_unmatched']);
    });

    it('emits only all_unmatched when fewer than 7 honors', () => {
      const hand = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 23, 27, 28, 29, 30, 31, 32]);
      const decomps = decomposeMcrHand(hand, []);
      expect(decomps.map((d) => d.pattern)).toEqual(['all_unmatched']);
    });

    it('emits thirteen_orphans for valid 13-orphan hand', () => {
      const hand = tilesFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 27]);
      const decomps = decomposeMcrHand(hand, []);
      expect(decomps).toEqual([{ pattern: 'thirteen_orphans', pairKind: 27 }]);
    });

    it('emits knitted_straight with both 0 melds and 1 meld', () => {
      const handConcealed = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 23, 26, 31, 31, 31, 27, 27]);
      const d0 = decomposeMcrHand(handConcealed, []);
      expect(d0.map((d) => d.pattern)).toEqual(['knitted_straight']);

      const handWithMeld = tilesFromKinds([0, 3, 6, 10, 13, 16, 20, 23, 26, 27, 27]);
      const d1 = decomposeMcrHand(handWithMeld, [makePeng(31)]);
      expect(d1.map((d) => d.pattern)).toEqual(['knitted_straight']);
    });

    it('returns empty array if hand contains any flower tile', () => {
      const flowerId = tileKindToId(34, 0); // Spring (TileId 136)
      const handWithFlower = [
        ...tilesFromKinds([0, 1, 2, 12, 13, 14, 24, 25, 26, 27, 27, 27, 31]),
        flowerId,
      ];
      expect(decomposeMcrHand(handWithFlower, [])).toEqual([]);
    });
  });
});
