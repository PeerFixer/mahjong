import type {
  DiscardTenpaiHint,
  Meld,
  RuleConfig,
  TileId,
  TileKind,
} from '../core';
import { splitHandCounts } from './hand-counter';
import { canFormSevenPairsCounts } from './hu-seven-pairs';
import { canFormStandard3n2 } from './hu-standard';
import { computeShanten } from './shanten';
import {
  analyzeDiscardTenpaiWithEvaluator,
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
