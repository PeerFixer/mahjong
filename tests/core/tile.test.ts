import { describe, expect, it } from 'vitest';
import {
  FULL_TILE_COUNT,
  MahjongError,
  MAX_TILE_ID,
  MAX_TILE_KIND,
  STANDARD_TILE_COUNT,
  compareTileIds,
  getNextTileKind,
  getTileInfo,
  getTileLabel,
  getTileRank,
  getTileSuit,
  isValidTileId,
  isValidTileKind,
  tileIdToKind,
  tileKindToId,
} from '../../src/core';

describe('src/core/tile', () => {
  it('encodes and decodes all 144 physical TileIds (0..143)', () => {
    const seenIds = new Set<number>();

    // 0..135: 34 standard kinds x 4 copies
    for (let id = 0; id < STANDARD_TILE_COUNT; id++) {
      expect(isValidTileId(id)).toBe(true);
      const kind = tileIdToKind(id);
      const info = getTileInfo(id);

      expect(kind).toBe(Math.floor(id / 4));
      expect(info.id).toBe(id);
      expect(info.kind).toBe(kind);
      expect(info.copyIndex).toBe(id % 4);
      expect(info.isFlower).toBe(false);
      expect(info.isHonor).toBe(kind >= 27 && kind <= 33);
      expect(tileKindToId(kind, info.copyIndex)).toBe(id);
      seenIds.add(id);
    }

    // 136..143: 8 flower kinds x 1 copy
    for (let id = STANDARD_TILE_COUNT; id < FULL_TILE_COUNT; id++) {
      expect(isValidTileId(id)).toBe(true);
      const kind = tileIdToKind(id);
      const info = getTileInfo(id);

      expect(kind).toBe(34 + (id - 136));
      expect(info.suit).toBe('flower');
      expect(info.rank).toBe(id - 135);
      expect(info.copyIndex).toBe(0);
      expect(info.isFlower).toBe(true);
      expect(info.isHonor).toBe(false);
      expect(tileKindToId(kind, 0)).toBe(id);
      seenIds.add(id);
    }

    expect(seenIds.size).toBe(FULL_TILE_COUNT);
  });

  it('maps suits, ranks, and labels accurately across all 42 TileKinds', () => {
    expect(getTileSuit(0)).toBe('wan');
    expect(getTileRank(0)).toBe(1);
    expect(getTileLabel(0)).toBe('一万');
    expect(getTileLabel(8)).toBe('九万');

    expect(getTileSuit(9)).toBe('tiao');
    expect(getTileRank(9)).toBe(1);
    expect(getTileLabel(9)).toBe('一条');
    expect(getTileLabel(17)).toBe('九条');

    expect(getTileSuit(18)).toBe('tong');
    expect(getTileRank(18)).toBe(1);
    expect(getTileLabel(18)).toBe('一筒');
    expect(getTileLabel(26)).toBe('九筒');

    expect(getTileSuit(27)).toBe('wind');
    expect(getTileLabel(27)).toBe('东');
    expect(getTileLabel(28)).toBe('南');
    expect(getTileLabel(29)).toBe('西');
    expect(getTileLabel(30)).toBe('北');

    expect(getTileSuit(31)).toBe('dragon');
    expect(getTileLabel(31)).toBe('中');
    expect(getTileLabel(32)).toBe('发');
    expect(getTileLabel(33)).toBe('白');

    expect(getTileSuit(34)).toBe('flower');
    expect(getTileLabel(34)).toBe('春');
    expect(getTileLabel(41)).toBe('菊');
  });

  it('follows SPEC 4.1 cyclic hun order for suits, winds, and dragons', () => {
    // 数牌同花色循环：1->2->...->9->1
    expect(getNextTileKind(0)).toBe(1); // 一万 -> 二万
    expect(getNextTileKind(8)).toBe(0); // 九万 -> 一万
    expect(getNextTileKind(9)).toBe(10); // 一条 -> 二条
    expect(getNextTileKind(17)).toBe(9); // 九条 -> 一条
    expect(getNextTileKind(18)).toBe(19); // 一筒 -> 二筒
    expect(getNextTileKind(26)).toBe(18); // 九筒 -> 一筒

    // 风牌循环：东->南->西->北->东
    expect(getNextTileKind(27)).toBe(28);
    expect(getNextTileKind(28)).toBe(29);
    expect(getNextTileKind(29)).toBe(30);
    expect(getNextTileKind(30)).toBe(27);

    // 箭牌循环：中->发->白->中
    expect(getNextTileKind(31)).toBe(32);
    expect(getNextTileKind(32)).toBe(33);
    expect(getNextTileKind(33)).toBe(31);
  });

  it('throws INVALID_HUN_INDICATOR for all flower tiles', () => {
    for (let kind = 34; kind <= MAX_TILE_KIND; kind++) {
      expect(() => getNextTileKind(kind)).toThrowError(MahjongError);
      try {
        getNextTileKind(kind);
      } catch (err) {
        expect(err).toBeInstanceOf(MahjongError);
        expect((err as MahjongError).code).toBe('INVALID_HUN_INDICATOR');
      }
    }
  });

  it('rejects out-of-range or non-integer TileId and TileKind values', () => {
    for (const badId of [-1, MAX_TILE_ID + 1, 1.5, Number.NaN]) {
      expect(isValidTileId(badId)).toBe(false);
      expect(() => tileIdToKind(badId)).toThrowError(MahjongError);
    }

    for (const badKind of [-1, MAX_TILE_KIND + 1, 2.5, Number.NaN]) {
      expect(isValidTileKind(badKind)).toBe(false);
      expect(() => getTileSuit(badKind)).toThrowError(MahjongError);
      expect(() => getNextTileKind(badKind)).toThrowError(MahjongError);
    }

    expect(() => tileKindToId(0, 4)).toThrowError(MahjongError);
    expect(() => tileKindToId(34, 1)).toThrowError(MahjongError);
    expect(compareTileIds(10, 2)).toBeGreaterThan(0);
  });
});
