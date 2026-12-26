import type { Meld, TileId, TileKind } from '../core';
import { splitHandCounts, STANDARD_KIND_COUNT } from './hand-counter';

export function canFormSevenPairsCounts(nonHunCounts: Uint8Array, hunCount: number): boolean {
  let totalNonHun = 0;
  let oddKinds = 0;

  for (let k = 0; k < STANDARD_KIND_COUNT; k++) {
    const c = nonHunCounts[k];
    totalNonHun += c;
    if ((c & 1) === 1) {
      oddKinds++;
    }
  }

  if (totalNonHun + hunCount !== 14) {
    return false;
  }

  return hunCount >= oddKinds && ((hunCount - oddKinds) & 1) === 0;
}

export function canFormSevenPairs(
  hand: readonly TileId[],
  melds: readonly Meld[],
  hunKind: TileKind | null,
  enableHun: boolean,
): boolean {
  if (melds.length !== 0 || hand.length !== 14) {
    return false;
  }
  const { nonHunCounts, hunCount } = splitHandCounts(hand, hunKind, enableHun);
  return canFormSevenPairsCounts(nonHunCounts, hunCount);
}
