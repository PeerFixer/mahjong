import {
  MAX_STANDARD_TILE_KIND,
  tileIdToKind,
  tileKindToId,
  type DiscardTenpaiHint,
  type Meld,
  type RuleConfig,
  type TenpaiWaitInfo,
  type TileId,
  type TileKind,
} from '../core';
import {
  getValidTileKinds,
  MAX_COPIES_PER_KIND,
  splitHandCounts,
  STANDARD_KIND_COUNT,
} from './hand-counter';
import { canFormSevenPairsCounts } from './hu-seven-pairs';
import { canFormStandard3n2 } from './hu-standard';
import type { HuEvaluator, VisibleTilePoolInput } from './types';

/**
 * Compute remaining copies (0..4) per TileKind (0..33) by deducting only legally visible TileIds.
 * Deduplicates by physical TileId via Set so each copy is deducted at most once.
 * Never deducts other players' concealed kongs (even if accidentally passed in).
 */
export function computeVisibleRemainingCounts(visiblePool: VisibleTilePoolInput): Uint8Array {
  const remaining = new Uint8Array(STANDARD_KIND_COUNT);
  remaining.fill(MAX_COPIES_PER_KIND);

  const seen = new Set<TileId>();

  for (let i = 0; i < visiblePool.ownHand.length; i++) {
    seen.add(visiblePool.ownHand[i]);
  }
  for (let i = 0; i < visiblePool.ownMelds.length; i++) {
    const tiles = visiblePool.ownMelds[i].tiles;
    for (let j = 0; j < tiles.length; j++) {
      seen.add(tiles[j]);
    }
  }
  for (let i = 0; i < visiblePool.allDiscards.length; i++) {
    seen.add(visiblePool.allDiscards[i]);
  }
  for (let i = 0; i < visiblePool.otherPublicMelds.length; i++) {
    const meld = visiblePool.otherPublicMelds[i];
    if (meld.isConcealed) {
      continue;
    }
    for (let j = 0; j < meld.tiles.length; j++) {
      seen.add(meld.tiles[j]);
    }
  }
  if (visiblePool.hunIndicator !== null) {
    seen.add(visiblePool.hunIndicator);
  }

  for (const tileId of seen) {
    const kind = tileIdToKind(tileId);
    if (kind <= MAX_STANDARD_TILE_KIND && remaining[kind] > 0) {
      remaining[kind]--;
    }
  }

  return remaining;
}

export interface FastCountsEvaluator {
  readonly usesOnlyStandardMatchers: boolean;
}

function canWinStandardCounts(
  nonHunCounts: Uint8Array,
  hunCount: number,
  neededMelds: number,
  allowSevenPairs: boolean,
  enableHun: boolean,
  enableFourHunWin: boolean,
): boolean {
  if (enableHun && enableFourHunWin && hunCount === 4) {
    return true;
  }
  if (allowSevenPairs && canFormSevenPairsCounts(nonHunCounts, hunCount)) {
    return true;
  }
  return canFormStandard3n2(nonHunCounts, hunCount, neededMelds);
}

function findWaitsFastFromCounts(
  nonHunCounts: Uint8Array,
  hunCount: number,
  meldCount: number,
  config: Pick<RuleConfig, 'includeHonors' | 'enableHun' | 'enableFourHunWin'>,
  hunKind: TileKind | null,
): readonly TileKind[] {
  const validKinds = getValidTileKinds(config.includeHonors);
  const neededMelds = 4 - meldCount;
  const allowSevenPairs = meldCount === 0;
  const activeHunKind = config.enableHun && hunKind !== null ? hunKind : -1;
  const waits: TileKind[] = [];

  for (let i = 0; i < validKinds.length; i++) {
    const kind = validKinds[i];
    let ok: boolean;
    if (kind === activeHunKind) {
      ok = canWinStandardCounts(
        nonHunCounts,
        hunCount + 1,
        neededMelds,
        allowSevenPairs,
        config.enableHun,
        config.enableFourHunWin,
      );
    } else {
      nonHunCounts[kind]++;
      ok = canWinStandardCounts(
        nonHunCounts,
        hunCount,
        neededMelds,
        allowSevenPairs,
        config.enableHun,
        config.enableFourHunWin,
      );
      nonHunCounts[kind]--;
    }
    if (ok) {
      waits.push(kind);
    }
  }

  return waits;
}

export function findTenpaiWaitsWithEvaluator(
  evaluator: Pick<HuEvaluator, 'evaluateWin'> & Partial<FastCountsEvaluator>,
  hand13: readonly TileId[],
  melds: readonly Meld[],
  config: Pick<RuleConfig, 'includeHonors' | 'enableHun' | 'enableFourHunWin'>,
  hunKind: TileKind | null,
): readonly TileKind[] {
  const expectedLength = 13 - 3 * melds.length;
  if (hand13.length !== expectedLength) {
    return [];
  }

  if (evaluator.usesOnlyStandardMatchers) {
    const { nonHunCounts, hunCount, totalTiles } = splitHandCounts(
      hand13,
      hunKind,
      config.enableHun,
    );
    if (totalTiles !== expectedLength) {
      return [];
    }
    return findWaitsFastFromCounts(
      nonHunCounts,
      hunCount,
      melds.length,
      config,
      hunKind,
    );
  }

  const validKinds = getValidTileKinds(config.includeHonors);
  const allowSevenPairs = melds.length === 0;
  const testHand: TileId[] = [...hand13, 0];
  const lastIdx = hand13.length;
  const waits: TileKind[] = [];

  for (let i = 0; i < validKinds.length; i++) {
    const kind = validKinds[i];
    const candidateId = tileKindToId(kind, 0);
    testHand[lastIdx] = candidateId;
    const result = evaluator.evaluateWin({
      hand: testHand,
      melds,
      winTile: candidateId,
      hunKind,
      enableHun: config.enableHun,
      enableFourHunWin: config.enableFourHunWin,
      allowSevenPairs,
      isSelfDrawTurn: true,
    });
    if (result.canHu) {
      waits.push(kind);
    }
  }

  return waits;
}

export function analyzeDiscardTenpaiWithEvaluator(
  evaluator: Pick<HuEvaluator, 'evaluateWin'> & Partial<FastCountsEvaluator>,
  hand14: readonly TileId[],
  melds: readonly Meld[],
  config: Pick<
    RuleConfig,
    'includeHonors' | 'enableHun' | 'enableFourHunWin' | 'allowDiscardHun'
  >,
  hunKind: TileKind | null,
  visiblePool: VisibleTilePoolInput,
): readonly DiscardTenpaiHint[] {
  const expectedLength = 14 - 3 * melds.length;
  if (hand14.length !== expectedLength) {
    return [];
  }

  const remainingCounts = computeVisibleRemainingCounts(visiblePool);
  const waitsByDiscardedKind = new Map<TileKind, readonly TenpaiWaitInfo[]>();
  const hints: DiscardTenpaiHint[] = [];

  if (evaluator.usesOnlyStandardMatchers) {
    const { nonHunCounts, hunCount, totalTiles } = splitHandCounts(
      hand14,
      hunKind,
      config.enableHun,
    );
    if (totalTiles !== expectedLength) {
      return [];
    }
    const activeHunKind = config.enableHun && hunKind !== null ? hunKind : -1;

    for (let i = 0; i < hand14.length; i++) {
      const discardTile = hand14[i];
      const discardKind = tileIdToKind(discardTile);

      if (!config.allowDiscardHun && discardKind === activeHunKind) {
        continue;
      }

      let waits = waitsByDiscardedKind.get(discardKind);
      if (waits === undefined) {
        let waitKinds: readonly TileKind[];
        if (discardKind === activeHunKind) {
          waitKinds = findWaitsFastFromCounts(
            nonHunCounts,
            hunCount - 1,
            melds.length,
            config,
            hunKind,
          );
        } else {
          nonHunCounts[discardKind]--;
          waitKinds = findWaitsFastFromCounts(
            nonHunCounts,
            hunCount,
            melds.length,
            config,
            hunKind,
          );
          nonHunCounts[discardKind]++;
        }
        waits = waitKinds.map((tileKind) => ({
          tileKind,
          remainingCount: remainingCounts[tileKind],
        }));
        waitsByDiscardedKind.set(discardKind, waits);
      }

      if (waits.length > 0) {
        let totalRemaining = 0;
        for (let w = 0; w < waits.length; w++) {
          totalRemaining += waits[w].remainingCount;
        }
        hints.push({
          discardTile,
          waits,
          totalRemaining,
        });
      }
    }

    return hints;
  }

  for (let i = 0; i < hand14.length; i++) {
    const discardTile = hand14[i];
    const discardKind = tileIdToKind(discardTile);

    if (
      config.enableHun &&
      !config.allowDiscardHun &&
      hunKind !== null &&
      discardKind === hunKind
    ) {
      continue;
    }

    let waits = waitsByDiscardedKind.get(discardKind);
    if (waits === undefined) {
      const hand13: TileId[] = [];
      for (let j = 0; j < hand14.length; j++) {
        if (j !== i) {
          hand13.push(hand14[j]);
        }
      }
      const waitKinds = findTenpaiWaitsWithEvaluator(
        evaluator,
        hand13,
        melds,
        config,
        hunKind,
      );
      waits = waitKinds.map((tileKind) => ({
        tileKind,
        remainingCount: remainingCounts[tileKind],
      }));
      waitsByDiscardedKind.set(discardKind, waits);
    }

    if (waits.length > 0) {
      let totalRemaining = 0;
      for (let w = 0; w < waits.length; w++) {
        totalRemaining += waits[w].remainingCount;
      }
      hints.push({
        discardTile,
        waits,
        totalRemaining,
      });
    }
  }

  return hints;
}
