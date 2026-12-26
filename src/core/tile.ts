import { MahjongError } from './errors';

export type TileKind = number; // 0..41 (MVP 有效范围 0..33)
export type TileId = number; // 0..143 (MVP 有效范围 0..135)

export type TileSuit = 'wan' | 'tiao' | 'tong' | 'wind' | 'dragon' | 'flower';

export interface TileInfo {
  readonly id: TileId;
  readonly kind: TileKind;
  readonly suit: TileSuit;
  /** 数牌 1..9；风牌 1..4(东南西北)；箭牌 1..3(中发白)；花牌 1..8 */
  readonly rank: number;
  readonly copyIndex: number; // 0..3
  readonly isHonor: boolean;
  readonly isFlower: boolean;
}

export const MIN_TILE_KIND = 0;
export const MAX_SUIT_TILE_KIND = 26;
export const MAX_STANDARD_TILE_KIND = 33;
export const MAX_TILE_KIND = 41;

export const MIN_TILE_ID = 0;
export const MAX_STANDARD_TILE_ID = 135;
export const MAX_TILE_ID = 143;

export const NO_WIND_TILE_COUNT = 108;
export const STANDARD_TILE_COUNT = 136;
export const FULL_TILE_COUNT = 144;

export const WIND_KIND_START = 27;
export const DRAGON_KIND_START = 31;
export const FLOWER_KIND_START = 34;

const SUIT_NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;
const WIND_LABELS = ['东', '南', '西', '北'] as const;
const DRAGON_LABELS = ['中', '发', '白'] as const;
const FLOWER_LABELS = ['春', '夏', '秋', '冬', '梅', '兰', '竹', '菊'] as const;

export function isValidTileId(id: number): boolean {
  return Number.isInteger(id) && id >= MIN_TILE_ID && id <= MAX_TILE_ID;
}

export function isValidTileKind(kind: number): boolean {
  return Number.isInteger(kind) && kind >= MIN_TILE_KIND && kind <= MAX_TILE_KIND;
}

export function tileIdToKind(id: TileId): TileKind {
  if (!isValidTileId(id)) {
    throw new MahjongError('INVALID_TILE_ID', `TileId must be an integer in 0..143, got ${id}`, {
      id,
    });
  }
  if (id <= MAX_STANDARD_TILE_ID) {
    return Math.floor(id / 4);
  }
  return FLOWER_KIND_START + (id - (MAX_STANDARD_TILE_ID + 1));
}

export function tileKindToId(kind: TileKind, copyIndex = 0): TileId {
  if (!isValidTileKind(kind)) {
    throw new MahjongError(
      'INVALID_TILE_KIND',
      `TileKind must be an integer in 0..41, got ${kind}`,
      { kind },
    );
  }
  if (kind <= MAX_STANDARD_TILE_KIND) {
    if (!Number.isInteger(copyIndex) || copyIndex < 0 || copyIndex > 3) {
      throw new MahjongError(
        'INVALID_TILE_ID',
        `copyIndex for standard tile kind ${kind} must be 0..3, got ${copyIndex}`,
        { kind, copyIndex },
      );
    }
    return kind * 4 + copyIndex;
  }
  if (copyIndex !== 0) {
    throw new MahjongError(
      'INVALID_TILE_ID',
      `copyIndex for flower tile kind ${kind} must be 0, got ${copyIndex}`,
      { kind, copyIndex },
    );
  }
  return MAX_STANDARD_TILE_ID + 1 + (kind - FLOWER_KIND_START);
}

export function getTileSuit(kind: TileKind): TileSuit {
  if (!isValidTileKind(kind)) {
    throw new MahjongError(
      'INVALID_TILE_KIND',
      `TileKind must be an integer in 0..41, got ${kind}`,
      { kind },
    );
  }
  if (kind <= 8) return 'wan';
  if (kind <= 17) return 'tiao';
  if (kind <= 26) return 'tong';
  if (kind <= 30) return 'wind';
  if (kind <= 33) return 'dragon';
  return 'flower';
}

export function getTileRank(kind: TileKind): number {
  if (!isValidTileKind(kind)) {
    throw new MahjongError(
      'INVALID_TILE_KIND',
      `TileKind must be an integer in 0..41, got ${kind}`,
      { kind },
    );
  }
  if (kind <= 8) return kind + 1;
  if (kind <= 17) return kind - 9 + 1;
  if (kind <= 26) return kind - 18 + 1;
  if (kind <= 30) return kind - WIND_KIND_START + 1;
  if (kind <= 33) return kind - DRAGON_KIND_START + 1;
  return kind - FLOWER_KIND_START + 1;
}

export function getTileInfo(id: TileId): TileInfo {
  const kind = tileIdToKind(id);
  const suit = getTileSuit(kind);
  const rank = getTileRank(kind);
  const copyIndex = id <= MAX_STANDARD_TILE_ID ? id % 4 : 0;
  return {
    id,
    kind,
    suit,
    rank,
    copyIndex,
    isHonor: suit === 'wind' || suit === 'dragon',
    isFlower: suit === 'flower',
  };
}

/**
 * 混儿牌循环顺序（SPEC 4.1）：
 * - 数牌 1..9 同花色循环（9 -> 1）
 * - 风牌 东->南->西->北->东
 * - 箭牌 中->发->白->中
 * - 花牌不可作为混儿指示牌，调用抛错
 */
export function getNextTileKind(kind: TileKind): TileKind {
  if (!isValidTileKind(kind)) {
    throw new MahjongError(
      'INVALID_TILE_KIND',
      `TileKind must be an integer in 0..41, got ${kind}`,
      { kind },
    );
  }
  if (kind >= FLOWER_KIND_START) {
    throw new MahjongError(
      'INVALID_HUN_INDICATOR',
      `Flower tile kind ${kind} cannot be used as a hun indicator`,
      { kind },
    );
  }
  // Wan: 0..8
  if (kind <= 8) return kind === 8 ? 0 : kind + 1;
  // Tiao: 9..17
  if (kind <= 17) return kind === 17 ? 9 : kind + 1;
  // Tong: 18..26
  if (kind <= 26) return kind === 26 ? 18 : kind + 1;
  // Wind: 27..30 (东->南->西->北->东)
  if (kind <= 30) return kind === 30 ? 27 : kind + 1;
  // Dragon: 31..33 (中->发->白->中)
  return kind === 33 ? 31 : kind + 1;
}

export function getTileLabel(kind: TileKind): string {
  const suit = getTileSuit(kind);
  const rank = getTileRank(kind);
  switch (suit) {
    case 'wan':
      return `${SUIT_NUMERALS[rank - 1]}万`;
    case 'tiao':
      return `${SUIT_NUMERALS[rank - 1]}条`;
    case 'tong':
      return `${SUIT_NUMERALS[rank - 1]}筒`;
    case 'wind':
      return WIND_LABELS[rank - 1];
    case 'dragon':
      return DRAGON_LABELS[rank - 1];
    case 'flower':
      return FLOWER_LABELS[rank - 1];
  }
}

export function compareTileIds(a: TileId, b: TileId): number {
  return a - b;
}
