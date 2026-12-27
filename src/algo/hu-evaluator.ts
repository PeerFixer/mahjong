import {
  MAX_STANDARD_TILE_KIND,
  tileIdToKind,
  type DiscardTenpaiHint,
  type Meld,
  type RuleConfig,
  type TenpaiWaitInfo,
  type TileId,
  type TileKind,
} from '../core';
import {
  countTilesByKind,
  getValidTileKinds,
  MAX_COPIES_PER_KIND,
  splitHandCounts,
} from './hand-counter';
import {
  canFormAllUnmatched,
  canFormKnittedStraight,
  canFormSevenStarsKnitted,
  canFormThirteenOrphans,
  computeAllUnmatchedShanten,
  computeKnittedStraightShanten,
  computeThirteenOrphansShanten,
} from './hu-mcr-special';
import { canFormSevenPairsCounts } from './hu-seven-pairs';
import { canFormStandard3n2 } from './hu-standard';
import { computeShanten, computeShantenNumberFromCounts } from './shanten';
import {
  analyzeDiscardTenpaiWithEvaluator,
  computeVisibleRemainingCounts,
  findTenpaiWaitsWithEvaluator,
  type FastCountsEvaluator,
} from './tenpai';
import type {
  HuCheckInput,
  HuEvaluationResult,
  HuEvaluator,
  ShantenResult,
  StandardWinPattern,
  VisibleTilePoolInput,
} from './types';

export interface WinPatternContext {
  readonly nonHunCounts: Uint8Array;
  readonly hunCount: number;
  readonly totalTiles: number;
}

export interface WinPatternMatcher {
  readonly pattern: StandardWinPattern;
  matches(input: HuCheckInput, context: WinPatternContext): boolean;
}

export const standard3n2Matcher: WinPatternMatcher = {
  pattern: 'standard_3n2',
  matches(input, context) {
    const neededMelds = 4 - input.melds.length;
    if (neededMelds < 0 || context.totalTiles !== 14 - 3 * input.melds.length) {
      return false;
    }
    return canFormStandard3n2(context.nonHunCounts, context.hunCount, neededMelds);
  },
};

export const sevenPairsMatcher: WinPatternMatcher = {
  pattern: 'seven_pairs',
  matches(input, context) {
    if (!input.allowSevenPairs || input.melds.length !== 0 || context.totalTiles !== 14) {
      return false;
    }
    return canFormSevenPairsCounts(context.nonHunCounts, context.hunCount);
  },
};

export const fourHunMatcher: WinPatternMatcher = {
  pattern: 'four_hun',
  matches(input, context) {
    return (
      input.enableHun &&
      input.enableFourHunWin &&
      input.isSelfDrawTurn &&
      context.hunCount === 4 &&
      input.melds.length <= 4 &&
      context.totalTiles === 14 - 3 * input.melds.length
    );
  },
};

export class StandardHuEvaluator implements HuEvaluator, FastCountsEvaluator {
  private readonly matchers: readonly WinPatternMatcher[];
  readonly usesOnlyStandardMatchers: boolean;

  constructor(extraMatchers: readonly WinPatternMatcher[] = []) {
    this.usesOnlyStandardMatchers = extraMatchers.length === 0;
    this.matchers = [
      standard3n2Matcher,
      sevenPairsMatcher,
      fourHunMatcher,
      ...extraMatchers,
    ];
  }

  evaluateWin(input: HuCheckInput): HuEvaluationResult {
    const { nonHunCounts, hunCount, totalTiles } = splitHandCounts(
      input.hand,
      input.hunKind,
      input.enableHun,
    );

    const expectedLength = 14 - 3 * input.melds.length;
    if (
      input.melds.length > 4 ||
      input.hand.length !== expectedLength ||
      totalTiles !== expectedLength
    ) {
      return {
        canHu: false,
        matchedPatterns: [],
        hunCount,
      };
    }

    const context: WinPatternContext = {
      nonHunCounts,
      hunCount,
      totalTiles,
    };

    const matchedPatterns: StandardWinPattern[] = [];
    for (let i = 0; i < this.matchers.length; i++) {
      const matcher = this.matchers[i];
      if (matcher.matches(input, context)) {
        matchedPatterns.push(matcher.pattern);
      }
    }

    return {
      canHu: matchedPatterns.length > 0,
      matchedPatterns,
      hunCount,
    };
  }

  findTenpaiWaits(
    hand13: readonly TileId[],
    melds: readonly Meld[],
    config: Pick<RuleConfig, 'includeHonors' | 'enableHun' | 'enableFourHunWin'>,
    hunKind: TileKind | null,
  ): readonly TileKind[] {
    return findTenpaiWaitsWithEvaluator(this, hand13, melds, config, hunKind);
  }

  analyzeDiscardTenpai(
    hand14: readonly TileId[],
    melds: readonly Meld[],
    config: Pick<
      RuleConfig,
      'includeHonors' | 'enableHun' | 'enableFourHunWin' | 'allowDiscardHun'
    >,
    hunKind: TileKind | null,
    visiblePool: VisibleTilePoolInput,
  ): readonly DiscardTenpaiHint[] {
    return analyzeDiscardTenpaiWithEvaluator(
      this,
      hand14,
      melds,
      config,
      hunKind,
      visiblePool,
    );
  }

  computeShanten(
    hand: readonly TileId[],
    melds: readonly Meld[],
    hunKind: TileKind | null,
    enableHun: boolean,
  ): ShantenResult {
    return computeShanten(hand, melds, hunKind, enableHun);
  }
}

export function createHuEvaluator(
  extraMatchers: readonly WinPatternMatcher[] = [],
): HuEvaluator {
  return new StandardHuEvaluator(extraMatchers);
}

function hasFlowerTile(tiles: readonly TileId[]): boolean {
  for (let i = 0; i < tiles.length; i++) {
    if (tileIdToKind(tiles[i]) > MAX_STANDARD_TILE_KIND) {
      return true;
    }
  }
  return false;
}

function canWinMcrCounts(
  counts: Uint8Array,
  melds: readonly Meld[],
  allowSevenPairs: boolean,
): boolean {
  const meldCount = melds.length;
  if (canFormStandard3n2(counts, 0, 4 - meldCount)) {
    return true;
  }
  if (allowSevenPairs && meldCount === 0 && canFormSevenPairsCounts(counts, 0)) {
    return true;
  }
  if (meldCount === 0) {
    if (canFormThirteenOrphans(counts, 0) !== null) {
      return true;
    }
    // Seven stars knitted is a subset of all unmatched
    if (canFormAllUnmatched(counts, 0) !== null) {
      return true;
    }
  }
  if (meldCount <= 1 && canFormKnittedStraight(counts, melds).length > 0) {
    return true;
  }
  return false;
}

function findMcrWaitsFromCounts(
  counts: Uint8Array,
  melds: readonly Meld[],
  includeHonors: boolean,
): readonly TileKind[] {
  const validKinds = getValidTileKinds(includeHonors);
  const allowSevenPairs = melds.length === 0;
  const waits: TileKind[] = [];

  for (let i = 0; i < validKinds.length; i++) {
    const kind = validKinds[i];
    if (counts[kind] >= MAX_COPIES_PER_KIND) {
      continue;
    }
    counts[kind]++;
    const ok = canWinMcrCounts(counts, melds, allowSevenPairs);
    counts[kind]--;
    if (ok) {
      waits.push(kind);
    }
  }

  return waits;
}

function computeMcrShantenNumber(
  counts: Uint8Array,
  totalTiles: number,
  meldCount: number,
): number {
  let best = computeShantenNumberFromCounts(counts, 0, totalTiles, meldCount);

  if (meldCount === 0) {
    const orphans = computeThirteenOrphansShanten(counts);
    if (orphans < best) {
      best = orphans;
    }
    const unmatched = computeAllUnmatchedShanten(counts);
    if (unmatched < best) {
      best = unmatched;
    }
  }

  if (meldCount <= 1) {
    const knitted = computeKnittedStraightShanten(counts, totalTiles, meldCount, best);
    if (knitted < best) {
      best = knitted;
    }
  }

  return best;
}

export class McrHuEvaluator implements HuEvaluator {
  evaluateWin(input: HuCheckInput): HuEvaluationResult {
    const meldCount = input.melds.length;
    const expectedLength = 14 - 3 * meldCount;
    if (
      meldCount > 4 ||
      input.hand.length !== expectedLength ||
      hasFlowerTile(input.hand)
    ) {
      return {
        canHu: false,
        matchedPatterns: [],
        hunCount: 0,
      };
    }

    const counts = countTilesByKind(input.hand);
    const matchedPatterns: StandardWinPattern[] = [];

    if (canFormStandard3n2(counts, 0, 4 - meldCount)) {
      matchedPatterns.push('standard_3n2');
    }
    if (input.allowSevenPairs && meldCount === 0 && canFormSevenPairsCounts(counts, 0)) {
      matchedPatterns.push('seven_pairs');
    }
    if (canFormThirteenOrphans(counts, meldCount) !== null) {
      matchedPatterns.push('thirteen_orphans');
    }
    if (canFormSevenStarsKnitted(counts, meldCount) !== null) {
      matchedPatterns.push('seven_stars_knitted');
    }
    if (canFormAllUnmatched(counts, meldCount) !== null) {
      matchedPatterns.push('all_unmatched');
    }
    if (canFormKnittedStraight(counts, input.melds).length > 0) {
      matchedPatterns.push('knitted_straight');
    }

    return {
      canHu: matchedPatterns.length > 0,
      matchedPatterns,
      hunCount: 0,
    };
  }

  findTenpaiWaits(
    hand13: readonly TileId[],
    melds: readonly Meld[],
    config: Pick<RuleConfig, 'includeHonors' | 'enableHun' | 'enableFourHunWin'>,
    _hunKind: TileKind | null,
  ): readonly TileKind[] {
    const expectedLength = 13 - 3 * melds.length;
    if (melds.length > 4 || hand13.length !== expectedLength || hasFlowerTile(hand13)) {
      return [];
    }

    const counts = countTilesByKind(hand13);
    return findMcrWaitsFromCounts(counts, melds, config.includeHonors);
  }

  analyzeDiscardTenpai(
    hand14: readonly TileId[],
    melds: readonly Meld[],
    config: Pick<
      RuleConfig,
      'includeHonors' | 'enableHun' | 'enableFourHunWin' | 'allowDiscardHun'
    >,
    _hunKind: TileKind | null,
    visiblePool: VisibleTilePoolInput,
  ): readonly DiscardTenpaiHint[] {
    const expectedLength = 14 - 3 * melds.length;
    if (melds.length > 4 || hand14.length !== expectedLength || hasFlowerTile(hand14)) {
      return [];
    }

    const remainingCounts = computeVisibleRemainingCounts(visiblePool);
    const counts = countTilesByKind(hand14);
    const waitsByDiscardedKind = new Map<TileKind, readonly TenpaiWaitInfo[]>();
    const hints: DiscardTenpaiHint[] = [];

    for (let i = 0; i < hand14.length; i++) {
      const discardTile = hand14[i];
      const discardKind = tileIdToKind(discardTile);

      let waits = waitsByDiscardedKind.get(discardKind);
      if (waits === undefined) {
        counts[discardKind]--;
        const waitKinds = findMcrWaitsFromCounts(counts, melds, config.includeHonors);
        counts[discardKind]++;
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

  computeShanten(
    hand: readonly TileId[],
    melds: readonly Meld[],
    _hunKind: TileKind | null,
    _enableHun: boolean,
  ): ShantenResult {
    const meldCount = melds.length;
    const counts = countTilesByKind(hand);
    let totalTiles = 0;
    for (let k = 0; k < counts.length; k++) {
      totalTiles += counts[k];
    }

    const shanten = computeMcrShantenNumber(counts, totalTiles, meldCount);
    if (shanten < 0 || totalTiles >= 14 - 3 * meldCount) {
      return {
        shanten,
        ukeireKinds: [],
      };
    }

    const ukeireKinds: TileKind[] = [];
    for (let k = 0; k <= MAX_STANDARD_TILE_KIND; k++) {
      if (counts[k] >= MAX_COPIES_PER_KIND) {
        continue;
      }
      counts[k]++;
      const nextShanten = computeMcrShantenNumber(counts, totalTiles + 1, meldCount);
      counts[k]--;
      if (nextShanten < shanten) {
        ukeireKinds.push(k);
      }
    }

    return {
      shanten,
      ukeireKinds,
    };
  }
}

export function createMcrHuEvaluator(): HuEvaluator {
  return new McrHuEvaluator();
}
