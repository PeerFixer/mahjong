import {
  RANKS_PER_SUIT,
  STANDARD_KIND_COUNT,
  SUIT_KIND_COUNT,
} from './hand-counter';

const MAX_SUIT_CACHE_SIZE = 8192;
const minHunSuitCache = new Map<number, number>();
minHunSuitCache.set(0, 0);

function solveSuitMinHun(key: number): number {
  const cached = minHunSuitCache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  // Find lowest non-zero rank index 0..8
  let i = 0;
  while (i < RANKS_PER_SUIT && ((key >>> (i * 3)) & 7) === 0) {
    i++;
  }
  if (i === RANKS_PER_SUIT) {
    return 0;
  }

  const ci = (key >>> (i * 3)) & 7;
  let best = 99;

  // Option 1: form a triplet at rank i
  if (ci >= 3) {
    const nextKey = key - (3 << (i * 3));
    const cost = solveSuitMinHun(nextKey);
    if (cost < best) best = cost;
  } else {
    const nextKey = key & ~(7 << (i * 3));
    const cost = 3 - ci + solveSuitMinHun(nextKey);
    if (cost < best) best = cost;
  }

  // Option 2: form forward sequence (i, i+1, i+2) when at least one of i+1 or i+2 exists
  if (i <= 6) {
    const c1 = (key >>> ((i + 1) * 3)) & 7;
    const c2 = (key >>> ((i + 2) * 3)) & 7;
    if (c1 > 0 || c2 > 0) {
      let nextKey = key - (1 << (i * 3));
      let addHun = 0;
      if (c1 > 0) {
        nextKey -= 1 << ((i + 1) * 3);
      } else {
        addHun++;
      }
      if (c2 > 0) {
        nextKey -= 1 << ((i + 2) * 3);
      } else {
        addHun++;
      }
      const cost = addHun + solveSuitMinHun(nextKey);
      if (cost < best) best = cost;
    }
  }

  // Option 3: form sequence (i-1, i, i+1) using 1 hun at empty rank i-1 (essential for e.g. 8-9)
  if (i >= 1 && i <= 7) {
    const c1 = (key >>> ((i + 1) * 3)) & 7;
    if (c1 > 0) {
      const nextKey = key - (1 << (i * 3)) - (1 << ((i + 1) * 3));
      const cost = 1 + solveSuitMinHun(nextKey);
      if (cost < best) best = cost;
    }
  }

  if (minHunSuitCache.size >= MAX_SUIT_CACHE_SIZE) {
    minHunSuitCache.clear();
    minHunSuitCache.set(0, 0);
  }
  minHunSuitCache.set(key, best);
  return best;
}

export function minHunForSuitMelds(counts: Uint8Array, offset: number): number {
  let key = 0;
  for (let i = 0; i < RANKS_PER_SUIT; i++) {
    key |= counts[offset + i] << (i * 3);
  }
  return solveSuitMinHun(key);
}

export function minHunForHonorMelds(counts: Uint8Array): number {
  let hun = 0;
  for (let k = SUIT_KIND_COUNT; k < STANDARD_KIND_COUNT; k++) {
    const rem = counts[k] % 3;
    if (rem !== 0) {
      hun += 3 - rem;
    }
  }
  return hun;
}

/**
 * Determine if (nonHunCounts + hunCount wildcards) can decompose into
 * `neededMelds` melds (sequences in same suit 0..8 / 9..17 / 18..26, or triplets) + 1 pair.
 * Does not leave nonHunCounts mutated.
 */
export function canFormStandard3n2(
  nonHunCounts: Uint8Array,
  hunCount: number,
  neededMelds: number,
): boolean {
  if (neededMelds < 0 || neededMelds > 4) {
    return false;
  }

  let totalNonHun = 0;
  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    totalNonHun += nonHunCounts[k];
  }

  if (totalNonHun + hunCount !== neededMelds * 3 + 2) {
    return false;
  }

  const h0 = minHunForSuitMelds(nonHunCounts, 0);
  const h1 = minHunForSuitMelds(nonHunCounts, 9);
  const h2 = minHunForSuitMelds(nonHunCounts, 18);
  const hHonor = minHunForHonorMelds(nonHunCounts);

  // Case 1: Two hun tiles form the pair
  if (hunCount >= 2 && h0 + h1 + h2 + hHonor <= hunCount - 2) {
    return true;
  }

  // Case 2: Try pair in suit 0 (0..8)
  const fixedWithout0 = h1 + h2 + hHonor;
  if (fixedWithout0 <= hunCount) {
    for (let k = 0; k < 9; k++) {
      const c = nonHunCounts[k];
      if (c >= 2) {
        nonHunCounts[k] = c - 2;
        const ok = minHunForSuitMelds(nonHunCounts, 0) + fixedWithout0 <= hunCount;
        nonHunCounts[k] = c;
        if (ok) return true;
      } else if (c === 1 && hunCount >= 1) {
        nonHunCounts[k] = 0;
        const ok = minHunForSuitMelds(nonHunCounts, 0) + fixedWithout0 <= hunCount - 1;
        nonHunCounts[k] = 1;
        if (ok) return true;
      }
    }
  }

  // Case 3: Try pair in suit 1 (9..17)
  const fixedWithout1 = h0 + h2 + hHonor;
  if (fixedWithout1 <= hunCount) {
    for (let k = 9; k < 18; k++) {
      const c = nonHunCounts[k];
      if (c >= 2) {
        nonHunCounts[k] = c - 2;
        const ok = minHunForSuitMelds(nonHunCounts, 9) + fixedWithout1 <= hunCount;
        nonHunCounts[k] = c;
        if (ok) return true;
      } else if (c === 1 && hunCount >= 1) {
        nonHunCounts[k] = 0;
        const ok = minHunForSuitMelds(nonHunCounts, 9) + fixedWithout1 <= hunCount - 1;
        nonHunCounts[k] = 1;
        if (ok) return true;
      }
    }
  }

  // Case 4: Try pair in suit 2 (18..26)
  const fixedWithout2 = h0 + h1 + hHonor;
  if (fixedWithout2 <= hunCount) {
    for (let k = 18; k < 27; k++) {
      const c = nonHunCounts[k];
      if (c >= 2) {
        nonHunCounts[k] = c - 2;
        const ok = minHunForSuitMelds(nonHunCounts, 18) + fixedWithout2 <= hunCount;
        nonHunCounts[k] = c;
        if (ok) return true;
      } else if (c === 1 && hunCount >= 1) {
        nonHunCounts[k] = 0;
        const ok = minHunForSuitMelds(nonHunCounts, 18) + fixedWithout2 <= hunCount - 1;
        nonHunCounts[k] = 1;
        if (ok) return true;
      }
    }
  }

  // Case 5: Try pair in honors (27..33)
  const fixedSuits = h0 + h1 + h2;
  if (fixedSuits <= hunCount) {
    for (let k = SUIT_KIND_COUNT; k < STANDARD_KIND_COUNT; k++) {
      const c = nonHunCounts[k];
      if (c >= 2) {
        const oldRem = c % 3;
        const oldCost = oldRem === 0 ? 0 : 3 - oldRem;
        const newRem = (c - 2) % 3;
        const newCost = newRem === 0 ? 0 : 3 - newRem;
        if (fixedSuits + hHonor - oldCost + newCost <= hunCount) {
          return true;
        }
      } else if (c === 1 && hunCount >= 1) {
        // c === 1 had oldCost = 2; removing it gives newCost = 0, and uses 1 hun for pair
        if (fixedSuits + hHonor - 2 <= hunCount - 1) {
          return true;
        }
      }
    }
  }

  return false;
}
