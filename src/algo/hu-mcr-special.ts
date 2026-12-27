import type { Meld, TileKind } from '../core';
import { STANDARD_KIND_COUNT, SUIT_KIND_COUNT } from './hand-counter';
import type { ConcealedMeldGroup, HandDecomposition } from './types';

export type TileCountsLike = readonly number[] | Uint8Array;

export const THIRTEEN_ORPHAN_KINDS: readonly TileKind[] = [
  0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33,
];

/**
 * All 6 permutations mapping the 3 suits (wan=0, tiao=1, tong=2)
 * to the 3 knitted residue classes: 0 -> {1,4,7}, 1 -> {2,5,8}, 2 -> {3,6,9}.
 */
export const KNITTED_SUIT_PERMS: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

function sumCounts(counts: TileCountsLike): number {
  let total = 0;
  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    total += counts[k];
  }
  return total;
}

/**
 * 十三幺（Thirteen Orphans）：
 * 门清 14 张，13 种幺九字牌各 ≥ 1 张且其中恰好 1 种为对子（其余 12 种各 1 张）。
 * 满足时返回对子的 TileKind，否则返回 null。
 */
export function canFormThirteenOrphans(
  counts: TileCountsLike,
  meldCount: number,
): TileKind | null {
  if (meldCount !== 0) {
    return null;
  }

  let total = 0;
  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    total += counts[k];
  }
  if (total !== 14) {
    return null;
  }

  let pairKind: TileKind | null = null;
  let orphanSum = 0;
  for (let i = 0; i < THIRTEEN_ORPHAN_KINDS.length; i++) {
    const kind = THIRTEEN_ORPHAN_KINDS[i];
    const c = counts[kind];
    if (c === 0) {
      return null;
    }
    if (c === 2) {
      if (pairKind !== null) {
        return null;
      }
      pairKind = kind;
    } else if (c !== 1) {
      return null;
    }
    orphanSum += c;
  }

  if (orphanSum !== 14 || pairKind === null) {
    return null;
  }

  return pairKind;
}

/**
 * Check whether every present suit tile in `counts[0..26]` fits into at least one
 * permutation of {147, 258, 369} across the 3 suits.
 */
function matchesAnyKnittedSuitAssignment(counts: TileCountsLike): boolean {
  for (let p = 0; p < KNITTED_SUIT_PERMS.length; p++) {
    const perm = KNITTED_SUIT_PERMS[p];
    let ok = true;
    for (let s = 0; s < 3 && ok; s++) {
      const offset = s * 9;
      const group = perm[s];
      for (let r = 0; r < 9; r++) {
        if (counts[offset + r] > 0 && r % 3 !== group) {
          ok = false;
          break;
        }
      }
    }
    if (ok) {
      return true;
    }
  }
  return false;
}

/**
 * 七星不靠（Greater Honors and Knitted Tiles）：
 * 门清 14 张，7 种字牌（东南西北中发白）各 1 张 + 三花色按不同 147/258/369 序列取 7 张互不重复序数牌。
 * 满足时返回升序排列的 14 个 TileKind，否则返回 null。
 */
export function canFormSevenStarsKnitted(
  counts: TileCountsLike,
  meldCount: number,
): TileKind[] | null {
  if (meldCount !== 0) {
    return null;
  }

  // Must have all 7 honors, each exactly 1
  for (let k = SUIT_KIND_COUNT; k < STANDARD_KIND_COUNT; k++) {
    if (counts[k] !== 1) {
      return null;
    }
  }

  let suitTotal = 0;
  for (let k = 0; k < SUIT_KIND_COUNT; k++) {
    const c = counts[k];
    if (c > 1) {
      return null;
    }
    suitTotal += c;
  }
  if (suitTotal !== 7) {
    return null;
  }

  if (!matchesAnyKnittedSuitAssignment(counts)) {
    return null;
  }

  const result: TileKind[] = [];
  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    if (counts[k] === 1) {
      result.push(k);
    }
  }
  return result;
}

/**
 * 全不靠（Lesser Honors and Knitted Tiles）：
 * 门清 14 张，三花色按不同 147/258/369 序列取不重复序数牌 + 0..7 种不重复字牌，总计 14 张互不重复。
 * 注：七星不靠是全不靠的特例，本函数对七星不靠同样返回合法 14 个 TileKind，
 * 以便上层算番引擎同时评估并按“就高不就低”择优。
 */
export function canFormAllUnmatched(
  counts: TileCountsLike,
  meldCount: number,
): TileKind[] | null {
  if (meldCount !== 0) {
    return null;
  }

  let total = 0;
  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    const c = counts[k];
    if (c > 1) {
      return null;
    }
    total += c;
  }
  if (total !== 14) {
    return null;
  }

  if (!matchesAnyKnittedSuitAssignment(counts)) {
    return null;
  }

  const result: TileKind[] = [];
  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    if (counts[k] === 1) {
      result.push(k);
    }
  }
  return result;
}

/**
 * Check if exactly 3 remaining tiles in `rem` form a single valid meld (triplet or sequence).
 */
function findSingleMeldFromThreeTiles(rem: Uint8Array): ConcealedMeldGroup | null {
  let first = -1;
  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    if (rem[k] > 0) {
      first = k;
      break;
    }
  }
  if (first === -1) {
    return null;
  }

  if (rem[first] === 3) {
    return {
      kind: 'triplet',
      baseKind: first,
      tileKinds: [first, first, first],
    };
  }

  if (
    first < SUIT_KIND_COUNT &&
    first % 9 <= 6 &&
    rem[first] === 1 &&
    rem[first + 1] === 1 &&
    rem[first + 2] === 1
  ) {
    return {
      kind: 'seq',
      baseKind: first,
      tileKinds: [first, first + 1, first + 2],
    };
  }

  return null;
}

/**
 * 组合龙（Knitted Straight）：
 * 遍历 3 种花色到 {147, 258, 369} 的 6 种全排列，要求这 9 张牌全部在暗手牌中；
 * 扣除 9 张后：
 * - 若 melds.length === 0，剩余 5 张拆为 1 组暗面子 + 1 对将牌；
 * - 若 melds.length === 1，剩余 2 张为 1 对将牌；
 * - 若 melds.length > 1，不可能组成组合龙。
 * 枚举全部合法拆解并去重。
 */
export function canFormKnittedStraight(
  counts: TileCountsLike,
  melds: readonly Meld[],
): Extract<HandDecomposition, { pattern: 'knitted_straight' }>[] {
  const meldCount = melds.length;
  if (meldCount > 1) {
    return [];
  }

  const expectedTotal = 14 - 3 * meldCount;
  if (sumCounts(counts) !== expectedTotal) {
    return [];
  }

  const results: Extract<HandDecomposition, { pattern: 'knitted_straight' }>[] = [];
  const seenKeys = new Set<string>();
  const rem = new Uint8Array(STANDARD_KIND_COUNT);

  for (let p = 0; p < KNITTED_SUIT_PERMS.length; p++) {
    const [g0, g1, g2] = KNITTED_SUIT_PERMS[p];
    const knittedKinds: TileKind[] = [
      g0,
      g0 + 3,
      g0 + 6,
      9 + g1,
      9 + g1 + 3,
      9 + g1 + 6,
      18 + g2,
      18 + g2 + 3,
      18 + g2 + 6,
    ];

    let hasAllNine = true;
    for (let i = 0; i < 9; i++) {
      if (counts[knittedKinds[i]] < 1) {
        hasAllNine = false;
        break;
      }
    }
    if (!hasAllNine) {
      continue;
    }

    for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
      rem[k] = counts[k];
    }
    for (let i = 0; i < 9; i++) {
      rem[knittedKinds[i]]--;
    }

    if (meldCount === 1) {
      // Remaining 2 tiles must form 1 pair
      for (let pairKind = 0; pairKind < STANDARD_KIND_COUNT; pairKind++) {
        if (rem[pairKind] === 2) {
          const key = `${knittedKinds.join(',')}|none|${pairKind}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            results.push({
              pattern: 'knitted_straight',
              knittedKinds,
              extraConcealedMeld: null,
              pairKind,
            });
          }
          break;
        }
      }
    } else {
      // meldCount === 0: Remaining 5 tiles must form 1 concealed meld + 1 pair
      for (let pairKind = 0; pairKind < STANDARD_KIND_COUNT; pairKind++) {
        if (rem[pairKind] < 2) {
          continue;
        }
        rem[pairKind] -= 2;
        const meld = findSingleMeldFromThreeTiles(rem);
        rem[pairKind] += 2;

        if (meld !== null) {
          const key = `${knittedKinds.join(',')}|${meld.kind}:${meld.baseKind}|${pairKind}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            results.push({
              pattern: 'knitted_straight',
              knittedKinds,
              extraConcealedMeld: meld,
              pairKind,
            });
          }
        }
      }
    }
  }

  return results;
}

/**
 * Shanten for Thirteen Orphans (only valid when meldCount === 0).
 */
export function computeThirteenOrphansShanten(counts: Uint8Array): number {
  let unique = 0;
  let hasPair = false;
  for (let i = 0; i < THIRTEEN_ORPHAN_KINDS.length; i++) {
    const c = counts[THIRTEEN_ORPHAN_KINDS[i]];
    if (c >= 1) {
      unique++;
      if (c >= 2) {
        hasPair = true;
      }
    }
  }
  return 13 - unique - (hasPair ? 1 : 0);
}

/**
 * Shanten for All Unmatched (and Seven Stars Knitted, which is a subset).
 * Only valid when meldCount === 0.
 */
export function computeAllUnmatchedShanten(counts: Uint8Array): number {
  let honorsUnique = 0;
  for (let k = SUIT_KIND_COUNT; k < STANDARD_KIND_COUNT; k++) {
    if (counts[k] > 0) {
      honorsUnique++;
    }
  }

  let bestUnique = 0;
  for (let p = 0; p < KNITTED_SUIT_PERMS.length; p++) {
    const [g0, g1, g2] = KNITTED_SUIT_PERMS[p];
    let suitUnique = 0;
    if (counts[g0] > 0) suitUnique++;
    if (counts[g0 + 3] > 0) suitUnique++;
    if (counts[g0 + 6] > 0) suitUnique++;
    if (counts[9 + g1] > 0) suitUnique++;
    if (counts[9 + g1 + 3] > 0) suitUnique++;
    if (counts[9 + g1 + 6] > 0) suitUnique++;
    if (counts[18 + g2] > 0) suitUnique++;
    if (counts[18 + g2 + 3] > 0) suitUnique++;
    if (counts[18 + g2 + 6] > 0) suitUnique++;

    const totalUnique = suitUnique + honorsUnique;
    if (totalUnique > bestUnique) {
      bestUnique = totalUnique;
    }
  }

  return 13 - bestUnique;
}

function maxKeepForOneMeld(rem: Uint8Array, totalRem: number): number {
  if (totalRem <= 0) {
    return 0;
  }

  let hasTaatsu = false;

  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    const c = rem[k];
    if (c === 0) continue;
    if (c >= 3) {
      return 3;
    }
    if (c === 2) {
      hasTaatsu = true;
    }
    if (k < SUIT_KIND_COUNT) {
      const r = k % 9;
      if (r <= 6 && rem[k + 1] > 0 && rem[k + 2] > 0) {
        return 3;
      }
      if (!hasTaatsu) {
        if ((r <= 7 && rem[k + 1] > 0) || (r <= 6 && rem[k + 2] > 0)) {
          hasTaatsu = true;
        }
      }
    }
  }

  return hasTaatsu ? 2 : 1;
}

function maxKeepForOneMeldAndPair(rem: Uint8Array, totalRem: number): number {
  let best = maxKeepForOneMeld(rem, totalRem);
  if (best >= 5) {
    return 5;
  }

  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    const c = rem[k];
    if (c >= 2) {
      rem[k] = c - 2;
      const kept = 2 + maxKeepForOneMeld(rem, totalRem - 2);
      rem[k] = c;
      if (kept > best) {
        best = kept;
        if (best >= 5) return 5;
      }
    }
    if (c >= 1) {
      rem[k] = c - 1;
      const kept = 1 + maxKeepForOneMeld(rem, totalRem - 1);
      rem[k] = c;
      if (kept > best) {
        best = kept;
      }
    }
  }

  return best;
}

/**
 * Shanten for Knitted Straight (valid when meldCount <= 1).
 */
export function computeKnittedStraightShanten(
  counts: Uint8Array,
  totalTiles: number,
  meldCount: number,
  currentBestShanten?: number,
): number {
  if (meldCount > 1) {
    return 99;
  }

  const maxTarget = 13 - 3 * meldCount;
  const maxPossibleExtra = meldCount === 1 ? 2 : 5;
  let bestKept =
    currentBestShanten !== undefined ? Math.max(0, maxTarget - currentBestShanten) : 0;
  let rem: Uint8Array | null = null;

  for (let p = 0; p < KNITTED_SUIT_PERMS.length; p++) {
    const [g0, g1, g2] = KNITTED_SUIT_PERMS[p];
    const k0 = g0;
    const k1 = g0 + 3;
    const k2 = g0 + 6;
    const k3 = 9 + g1;
    const k4 = 9 + g1 + 3;
    const k5 = 9 + g1 + 6;
    const k6 = 18 + g2;
    const k7 = 18 + g2 + 3;
    const k8 = 18 + g2 + 6;

    const present =
      (counts[k0] > 0 ? 1 : 0) +
      (counts[k1] > 0 ? 1 : 0) +
      (counts[k2] > 0 ? 1 : 0) +
      (counts[k3] > 0 ? 1 : 0) +
      (counts[k4] > 0 ? 1 : 0) +
      (counts[k5] > 0 ? 1 : 0) +
      (counts[k6] > 0 ? 1 : 0) +
      (counts[k7] > 0 ? 1 : 0) +
      (counts[k8] > 0 ? 1 : 0);

    if (present + maxPossibleExtra <= bestKept) {
      continue;
    }

    if (rem === null) {
      rem = new Uint8Array(STANDARD_KIND_COUNT);
    }
    for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
      rem[k] = counts[k];
    }

    if (rem[k0] > 0) rem[k0]--;
    if (rem[k1] > 0) rem[k1]--;
    if (rem[k2] > 0) rem[k2]--;
    if (rem[k3] > 0) rem[k3]--;
    if (rem[k4] > 0) rem[k4]--;
    if (rem[k5] > 0) rem[k5]--;
    if (rem[k6] > 0) rem[k6]--;
    if (rem[k7] > 0) rem[k7]--;
    if (rem[k8] > 0) rem[k8]--;

    const remTotal = totalTiles - present;
    let extraKept = 0;
    if (meldCount === 1) {
      for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
        if (rem[k] >= 2) {
          extraKept = 2;
          break;
        }
        if (rem[k] === 1) {
          extraKept = 1;
        }
      }
    } else {
      extraKept = maxKeepForOneMeldAndPair(rem, remTotal);
    }

    const kept = present + extraKept;
    if (kept > bestKept) {
      bestKept = kept;
    }
  }

  return maxTarget - bestKept;
}
