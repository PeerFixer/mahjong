import {
  MAX_STANDARD_TILE_KIND,
  type Meld,
  type TileId,
  type TileKind,
} from '../core';
import {
  RANKS_PER_SUIT,
  splitHandCounts,
  STANDARD_KIND_COUNT,
  SUIT_KIND_COUNT,
} from './hand-counter';
import { canFormSevenPairsCounts } from './hu-seven-pairs';
import { canFormStandard3n2 } from './hu-standard';
import type { ShantenResult } from './types';

type ParetoPair = readonly [melds: number, taatsu: number];

const MAX_PARETO_CACHE_SIZE = 8192;
const suitParetoCache = new Map<number, readonly ParetoPair[]>();
suitParetoCache.set(0, [[0, 0]]);

function mergePareto(candidates: ParetoPair[]): readonly ParetoPair[] {
  // For each meld count m (0..4), track max (m + t)
  const bestTotalByM = new Int8Array(5);
  bestTotalByM.fill(-1);

  for (let i = 0; i < candidates.length; i++) {
    const [m, t] = candidates[i];
    const total = m + t;
    if (total > bestTotalByM[m]) {
      bestTotalByM[m] = total;
    }
  }

  // Filter out dominated entries: iterate m descending; keep only strictly larger (m + t)
  const result: ParetoPair[] = [];
  let maxTotalSeen = -1;
  for (let m = 4; m >= 0; m--) {
    const total = bestTotalByM[m];
    if (total > maxTotalSeen) {
      maxTotalSeen = total;
      result.push([m, total - m]);
    }
  }
  return result;
}

function solveSuitPareto(key: number): readonly ParetoPair[] {
  const cached = suitParetoCache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  let i = 0;
  while (i < RANKS_PER_SUIT && ((key >>> (i * 3)) & 7) === 0) {
    i++;
  }
  if (i === RANKS_PER_SUIT) {
    return [[0, 0]];
  }

  const ci = (key >>> (i * 3)) & 7;
  const candidates: ParetoPair[] = [];

  // 1. Skip 1 tile at rank i
  {
    const sub = solveSuitPareto(key - (1 << (i * 3)));
    for (let s = 0; s < sub.length; s++) {
      candidates.push(sub[s]);
    }
  }

  // 2. Complete triplet (i, i, i)
  if (ci >= 3) {
    const sub = solveSuitPareto(key - (3 << (i * 3)));
    for (let s = 0; s < sub.length; s++) {
      candidates.push([sub[s][0] + 1, sub[s][1]]);
    }
  }

  // 3. Complete sequence (i, i+1, i+2)
  if (i <= 6) {
    const c1 = (key >>> ((i + 1) * 3)) & 7;
    const c2 = (key >>> ((i + 2) * 3)) & 7;
    if (c1 > 0 && c2 > 0) {
      const nextKey = key - (1 << (i * 3)) - (1 << ((i + 1) * 3)) - (1 << ((i + 2) * 3));
      const sub = solveSuitPareto(nextKey);
      for (let s = 0; s < sub.length; s++) {
        candidates.push([sub[s][0] + 1, sub[s][1]]);
      }
    }
  }

  // 4. Pair taatsu (i, i)
  if (ci >= 2) {
    const sub = solveSuitPareto(key - (2 << (i * 3)));
    for (let s = 0; s < sub.length; s++) {
      candidates.push([sub[s][0], sub[s][1] + 1]);
    }
  }

  // 5. Adjacent taatsu (i, i+1)
  if (i <= 7) {
    const c1 = (key >>> ((i + 1) * 3)) & 7;
    if (c1 > 0) {
      const nextKey = key - (1 << (i * 3)) - (1 << ((i + 1) * 3));
      const sub = solveSuitPareto(nextKey);
      for (let s = 0; s < sub.length; s++) {
        candidates.push([sub[s][0], sub[s][1] + 1]);
      }
    }
  }

  // 6. Kanchan taatsu (i, i+2)
  if (i <= 6) {
    const c2 = (key >>> ((i + 2) * 3)) & 7;
    if (c2 > 0) {
      const nextKey = key - (1 << (i * 3)) - (1 << ((i + 2) * 3));
      const sub = solveSuitPareto(nextKey);
      for (let s = 0; s < sub.length; s++) {
        candidates.push([sub[s][0], sub[s][1] + 1]);
      }
    }
  }

  const merged = mergePareto(candidates);
  if (suitParetoCache.size >= MAX_PARETO_CACHE_SIZE) {
    suitParetoCache.clear();
    suitParetoCache.set(0, [[0, 0]]);
  }
  suitParetoCache.set(key, merged);
  return merged;
}

function getSuitPareto(counts: Uint8Array, offset: number): readonly ParetoPair[] {
  let key = 0;
  for (let i = 0; i < RANKS_PER_SUIT; i++) {
    key |= counts[offset + i] << (i * 3);
  }
  return solveSuitPareto(key);
}

function maxKeepInMelds(counts: Uint8Array, remainingNonHun: number, needMelds: number): number {
  if (needMelds <= 0 || remainingNonHun <= 0) {
    return 0;
  }

  let mHonor = 0;
  let tHonor = 0;
  for (let k = SUIT_KIND_COUNT; k < STANDARD_KIND_COUNT; k++) {
    const c = counts[k];
    if (c >= 3) {
      mHonor++;
    } else if (c === 2) {
      tHonor++;
    }
  }

  const p0 = getSuitPareto(counts, 0);
  const p1 = getSuitPareto(counts, 9);
  const p2 = getSuitPareto(counts, 18);

  let bestScore = 0;
  for (let i0 = 0; i0 < p0.length; i0++) {
    const [m0, t0] = p0[i0];
    for (let i1 = 0; i1 < p1.length; i1++) {
      const [m1, t1] = p1[i1];
      for (let i2 = 0; i2 < p2.length; i2++) {
        const [m2, t2] = p2[i2];
        const mTotal = m0 + m1 + m2 + mHonor;
        const tTotal = t0 + t1 + t2 + tHonor;
        const mUsed = mTotal < needMelds ? mTotal : needMelds;
        const remSlots = needMelds - mUsed;
        const tUsed = tTotal < remSlots ? tTotal : remSlots;
        const score = 2 * mUsed + tUsed;
        if (score > bestScore) {
          bestScore = score;
        }
      }
    }
  }

  const capacity = needMelds + bestScore;
  return remainingNonHun < capacity ? remainingNonHun : capacity;
}

function computeStandardShantenFromCounts(
  nonHunCounts: Uint8Array,
  hunCount: number,
  totalTiles: number,
  meldCount: number,
): number {
  const needMelds = 4 - meldCount;
  const totalNonHun = totalTiles - hunCount;

  if (
    totalTiles === 14 - 3 * meldCount &&
    canFormStandard3n2(nonHunCounts, hunCount, needMelds)
  ) {
    return -1;
  }

  const counts = new Uint8Array(nonHunCounts);

  // Try pairTiles = 0 (no non-hun tiles in pair slot)
  let maxK = maxKeepInMelds(counts, totalNonHun, needMelds);

  // Try pairTiles = 2 or pairTiles = 1 for each tile kind
  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    const c = counts[k];
    if (c >= 2) {
      counts[k] = c - 2;
      const kept = 2 + maxKeepInMelds(counts, totalNonHun - 2, needMelds);
      if (kept > maxK) maxK = kept;
      counts[k] = c;
    }
    if (c >= 1) {
      counts[k] = c - 1;
      const kept = 1 + maxKeepInMelds(counts, totalNonHun - 1, needMelds);
      if (kept > maxK) maxK = kept;
      counts[k] = c;
    }
  }

  return 13 - 3 * meldCount - hunCount - maxK;
}

function computeSevenPairsShantenFromCounts(
  nonHunCounts: Uint8Array,
  hunCount: number,
  totalTiles: number,
): number {
  if (totalTiles === 14 && canFormSevenPairsCounts(nonHunCounts, hunCount)) {
    return -1;
  }

  let pairs = 0;
  let singles = 0;
  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    const c = nonHunCounts[k];
    pairs += c >> 1;
    singles += c & 1;
  }

  const usedHun = hunCount < singles ? hunCount : singles;
  const totalPairs = pairs + usedHun + ((hunCount - usedHun) >> 1);
  return 6 - totalPairs;
}

export function computeShantenNumberFromCounts(
  nonHunCounts: Uint8Array,
  hunCount: number,
  totalTiles: number,
  meldCount: number,
): number {
  const stdShanten = computeStandardShantenFromCounts(
    nonHunCounts,
    hunCount,
    totalTiles,
    meldCount,
  );
  if (meldCount === 0) {
    const sevenShanten = computeSevenPairsShantenFromCounts(
      nonHunCounts,
      hunCount,
      totalTiles,
    );
    return stdShanten < sevenShanten ? stdShanten : sevenShanten;
  }
  return stdShanten;
}

/**
 * Compute shanten (-1 = win, 0 = tenpai, 1 = 1-shanten, ...) and ukeireKinds
 * considering both standard 3n+2 and seven pairs (when melds.length === 0).
 */
export function computeShanten(
  hand: readonly TileId[],
  melds: readonly Meld[],
  hunKind: TileKind | null,
  enableHun: boolean,
): ShantenResult {
  const meldCount = melds.length;
  const { nonHunCounts, hunCount, totalTiles } = splitHandCounts(
    hand,
    hunKind,
    enableHun,
  );

  const shanten = computeShantenNumberFromCounts(
    nonHunCounts,
    hunCount,
    totalTiles,
    meldCount,
  );

  // On a 14-equivalent hand (or already winning), player discards rather than draws
  if (shanten < 0 || totalTiles >= 14 - 3 * meldCount) {
    return {
      shanten,
      ukeireKinds: [],
    };
  }

  const activeHunKind = enableHun && hunKind !== null ? hunKind : -1;
  const ukeireKinds: TileKind[] = [];

  for (let k = 0; k <= MAX_STANDARD_TILE_KIND; k++) {
    let nextShanten: number;
    if (k === activeHunKind) {
      nextShanten = computeShantenNumberFromCounts(
        nonHunCounts,
        hunCount + 1,
        totalTiles + 1,
        meldCount,
      );
    } else {
      nonHunCounts[k]++;
      nextShanten = computeShantenNumberFromCounts(
        nonHunCounts,
        hunCount,
        totalTiles + 1,
        meldCount,
      );
      nonHunCounts[k]--;
    }

    if (nextShanten < shanten) {
      ukeireKinds.push(k);
    }
  }

  return {
    shanten,
    ukeireKinds,
  };
}
