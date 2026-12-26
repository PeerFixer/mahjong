import {
  MAX_STANDARD_TILE_KIND,
  MAX_SUIT_TILE_KIND,
  tileIdToKind,
  type TileId,
  type TileKind,
} from '../core';

export const STANDARD_KIND_COUNT = 34;
export const SUIT_KIND_COUNT = 27;
export const RANKS_PER_SUIT = 9;
export const MAX_COPIES_PER_KIND = 4;

const SUIT_ONLY_KINDS: readonly TileKind[] = Array.from(
  { length: SUIT_KIND_COUNT },
  (_, i) => i,
);

const ALL_STANDARD_KINDS: readonly TileKind[] = Array.from(
  { length: STANDARD_KIND_COUNT },
  (_, i) => i,
);

export interface SplitHandCounts {
  /** Non-hun tile counts per standard kind (0..33); counts[hunKind] is always 0 when hun is active */
  readonly nonHunCounts: Uint8Array;
  /** Number of hun (wildcard) tiles in the hand */
  readonly hunCount: number;
  /** Total standard tiles counted */
  readonly totalTiles: number;
}

/**
 * Count occurrences of each standard TileKind (0..33) in a TileId array.
 * Flower tiles (kind >= 34) are ignored.
 */
export function countTilesByKind(tiles: readonly TileId[]): Uint8Array {
  const counts = new Uint8Array(STANDARD_KIND_COUNT);
  for (let i = 0; i < tiles.length; i++) {
    const kind = tileIdToKind(tiles[i]);
    if (kind <= MAX_STANDARD_TILE_KIND) {
      counts[kind]++;
    }
  }
  return counts;
}

/**
 * Split a hand into non-hun kind counts (Uint8Array(34)) and hunCount.
 */
export function splitHandCounts(
  tiles: readonly TileId[],
  hunKind: TileKind | null,
  enableHun: boolean,
): SplitHandCounts {
  const nonHunCounts = new Uint8Array(STANDARD_KIND_COUNT);
  let hunCount = 0;
  let totalTiles = 0;
  const activeHunKind = enableHun && hunKind !== null ? hunKind : -1;

  for (let i = 0; i < tiles.length; i++) {
    const kind = tileIdToKind(tiles[i]);
    if (kind > MAX_STANDARD_TILE_KIND) {
      continue;
    }
    totalTiles++;
    if (kind === activeHunKind) {
      hunCount++;
    } else {
      nonHunCounts[kind]++;
    }
  }

  return { nonHunCounts, hunCount, totalTiles };
}

/**
 * Return valid TileKinds for a ruleset's includeHonors flag:
 * - false: 0..26 (wan, tiao, tong)
 * - true:  0..33 (wan, tiao, tong, wind, dragon)
 */
export function getValidTileKinds(includeHonors: boolean): readonly TileKind[] {
  return includeHonors ? ALL_STANDARD_KINDS : SUIT_ONLY_KINDS;
}

export function isSuitKind(kind: TileKind): boolean {
  return kind >= 0 && kind <= MAX_SUIT_TILE_KIND;
}

export function cloneCounts(counts: Uint8Array): Uint8Array {
  return new Uint8Array(counts);
}
