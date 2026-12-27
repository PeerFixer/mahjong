import {
  MAX_STANDARD_TILE_KIND,
  tileIdToKind,
  type Meld,
  type TileId,
  type TileKind,
} from '../core';
import {
  countTilesByKind,
  STANDARD_KIND_COUNT,
  SUIT_KIND_COUNT,
} from './hand-counter';
import {
  canFormAllUnmatched,
  canFormKnittedStraight,
  canFormSevenStarsKnitted,
  canFormThirteenOrphans,
  type TileCountsLike,
} from './hu-mcr-special';
import { canFormSevenPairsCounts } from './hu-seven-pairs';
import type { ConcealedMeldGroup, HandDecomposition } from './types';

function compareMelds(a: ConcealedMeldGroup, b: ConcealedMeldGroup): number {
  if (a.baseKind !== b.baseKind) {
    return a.baseKind - b.baseKind;
  }
  if (a.kind === b.kind) {
    return 0;
  }
  return a.kind === 'seq' ? -1 : 1;
}

/**
 * 枚举标准 3n+2 暗手牌的全部合法拆解（将牌 + 全部暗面子顺子/刻子组合），
 * 结果按规范键去重。
 */
export function decomposeStandard3n2(
  counts: TileCountsLike,
): Extract<HandDecomposition, { pattern: 'standard_3n2' }>[] {
  let total = 0;
  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    const c = counts[k];
    if (c < 0) {
      return [];
    }
    total += c;
  }

  if (total < 2 || total > 14 || (total - 2) % 3 !== 0) {
    return [];
  }

  const results: Extract<HandDecomposition, { pattern: 'standard_3n2' }>[] = [];
  const seenKeys = new Set<string>();
  const rem = new Uint8Array(STANDARD_KIND_COUNT);
  const currentMelds: ConcealedMeldGroup[] = [];

  function dfs(
    pairKind: TileKind,
    startKind: number,
    allowTripletAtStart: boolean,
  ): void {
    let k = startKind;
    while (k < STANDARD_KIND_COUNT && rem[k] === 0) {
      k++;
    }
    if (k === STANDARD_KIND_COUNT) {
      const sorted = currentMelds.slice().sort(compareMelds);
      let key = `${pairKind}|`;
      for (let i = 0; i < sorted.length; i++) {
        if (i > 0) key += ',';
        key += `${sorted[i].kind === 'seq' ? 's' : 't'}${sorted[i].baseKind}`;
      }
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        results.push({
          pattern: 'standard_3n2',
          concealedMelds: sorted,
          pairKind,
        });
      }
      return;
    }

    const canTakeTriplet = k > startKind || allowTripletAtStart;

    // Option 1: Triplet at k
    if (canTakeTriplet && rem[k] >= 3) {
      rem[k] -= 3;
      currentMelds.push({
        kind: 'triplet',
        baseKind: k,
        tileKinds: [k, k, k],
      });
      dfs(pairKind, k, true);
      currentMelds.pop();
      rem[k] += 3;
    }

    // Option 2: Sequence (k, k+1, k+2) within same suit
    if (
      k < SUIT_KIND_COUNT &&
      k % 9 <= 6 &&
      rem[k + 1] > 0 &&
      rem[k + 2] > 0
    ) {
      rem[k]--;
      rem[k + 1]--;
      rem[k + 2]--;
      currentMelds.push({
        kind: 'seq',
        baseKind: k,
        tileKinds: [k, k + 1, k + 2],
      });
      // Once we take a sequence at k, disallow taking a triplet at the same k later
      // to avoid exploring duplicate [seq(k), triplet(k)] vs [triplet(k), seq(k)] orders.
      dfs(pairKind, k, false);
      currentMelds.pop();
      rem[k]++;
      rem[k + 1]++;
      rem[k + 2]++;
    }
  }

  for (let pairKind = 0; pairKind < STANDARD_KIND_COUNT; pairKind++) {
    if (counts[pairKind] < 2) {
      continue;
    }
    for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
      rem[k] = counts[k];
    }
    rem[pairKind] -= 2;
    dfs(pairKind, 0, true);
  }

  return results;
}

/**
 * 统一枚举国标麻将（MCR）6 类合法胡牌型的全部合法拆解：
 * standard_3n2 / seven_pairs / thirteen_orphans / seven_stars_knitted / all_unmatched / knitted_straight。
 * 若手牌含花牌或张数不合法，直接返回空数组。
 */
export function decomposeMcrHand(
  hand: readonly TileId[],
  melds: readonly Meld[],
): readonly HandDecomposition[] {
  const meldCount = melds.length;
  const expectedLength = 14 - 3 * meldCount;
  if (meldCount > 4 || hand.length !== expectedLength) {
    return [];
  }

  // Reject immediately if hand contains any flower tile
  for (let i = 0; i < hand.length; i++) {
    if (tileIdToKind(hand[i]) > MAX_STANDARD_TILE_KIND) {
      return [];
    }
  }

  const counts = countTilesByKind(hand);
  const results: HandDecomposition[] = [];

  // 1. Standard 3n+2
  const stdDecomps = decomposeStandard3n2(counts);
  for (let i = 0; i < stdDecomps.length; i++) {
    results.push(stdDecomps[i]);
  }

  // 2. Seven pairs (concealed only)
  if (meldCount === 0 && canFormSevenPairsCounts(counts, 0)) {
    const pairKinds: TileKind[] = [];
    for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
      const pairs = counts[k] >> 1;
      for (let p = 0; p < pairs; p++) {
        pairKinds.push(k);
      }
    }
    results.push({
      pattern: 'seven_pairs',
      pairKinds,
    });
  }

  // 3. Thirteen orphans
  const orphanPair = canFormThirteenOrphans(counts, meldCount);
  if (orphanPair !== null) {
    results.push({
      pattern: 'thirteen_orphans',
      pairKind: orphanPair,
    });
  }

  // 4. Seven stars knitted
  const sevenStars = canFormSevenStarsKnitted(counts, meldCount);
  if (sevenStars !== null) {
    results.push({
      pattern: 'seven_stars_knitted',
      tileKinds: sevenStars,
    });
  }

  // 5. All unmatched (also emitted for seven stars knitted so fan engine picks highest)
  const allUnmatched = canFormAllUnmatched(counts, meldCount);
  if (allUnmatched !== null) {
    results.push({
      pattern: 'all_unmatched',
      tileKinds: allUnmatched,
    });
  }

  // 6. Knitted straight
  const knittedDecomps = canFormKnittedStraight(counts, melds);
  for (let i = 0; i < knittedDecomps.length; i++) {
    results.push(knittedDecomps[i]);
  }

  return results;
}
