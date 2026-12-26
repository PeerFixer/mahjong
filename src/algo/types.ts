import type { DiscardTenpaiHint, Meld, RuleConfig, TileId, TileKind } from '../core';

export type StandardWinPattern =
  | 'standard_3n2'
  | 'seven_pairs'
  | 'four_hun'
  | 'thirteen_orphans'
  | 'seven_stars_knitted'
  | 'all_unmatched'
  | 'knitted_straight'
  | string;

export type ConcealedMeldKind = 'seq' | 'triplet';

export interface ConcealedMeldGroup {
  readonly kind: ConcealedMeldKind;
  /** 顺子为起始 TileKind（如 123万 -> 0），刻子为该牌 TileKind */
  readonly baseKind: TileKind;
  /** 组成该面子的 3 个 TileKind（已升序） */
  readonly tileKinds: readonly [TileKind, TileKind, TileKind];
}

export type HandDecomposition =
  | {
      readonly pattern: 'standard_3n2';
      readonly concealedMelds: readonly ConcealedMeldGroup[];
      readonly pairKind: TileKind;
    }
  | {
      readonly pattern: 'seven_pairs';
      /** 7 个对子的 TileKind（升序，四张相同出现两次） */
      readonly pairKinds: readonly TileKind[];
    }
  | {
      readonly pattern: 'thirteen_orphans';
      readonly pairKind: TileKind;
    }
  | {
      readonly pattern: 'seven_stars_knitted' | 'all_unmatched';
      readonly tileKinds: readonly TileKind[];
    }
  | {
      readonly pattern: 'knitted_straight';
      /** 3 种花色分配的 147 / 258 / 369 组合龙 9 张 TileKind */
      readonly knittedKinds: readonly TileKind[];
      /** 额外 1 组暗面子（若已有 1 组副露则为 null） */
      readonly extraConcealedMeld: ConcealedMeldGroup | null;
      readonly pairKind: TileKind;
    };

export interface HuCheckInput {
  /** 待判定手牌（含刚摸进/点炮/抢杠的那张牌，长度 = 14 - 3 * meldCount） */
  readonly hand: readonly TileId[];
  readonly melds: readonly Meld[];
  readonly winTile: TileId;
  readonly hunKind: TileKind | null;
  readonly enableHun: boolean;
  readonly enableFourHunWin: boolean;
  /** 是否允许七对（需门清） */
  readonly allowSevenPairs: boolean;
  /** 仅在自摸/起手回合为 true（用于限制四混儿必胡仅在自己回合触发） */
  readonly isSelfDrawTurn: boolean;
}

export interface HuEvaluationResult {
  readonly canHu: boolean;
  /** 命中的所有牌型（例如起手四混儿同时满足七对时可同时包含） */
  readonly matchedPatterns: readonly StandardWinPattern[];
  /** 手牌（含 winTile）中实际含有的混儿牌数量 */
  readonly hunCount: number;
}

export interface VisibleTilePoolInput {
  readonly ownHand: readonly TileId[];
  readonly ownMelds: readonly Meld[];
  readonly allDiscards: readonly TileId[];
  /** 仅包含他家的明牌副露（碰/点杠/补杠），严禁传入他家暗杠 */
  readonly otherPublicMelds: readonly Meld[];
  readonly hunIndicator: TileId | null;
}

export interface ShantenResult {
  /** -1=已胡, 0=听牌, 1=一向听... */
  readonly shanten: number;
  /** 能降低向听数的有效进张牌种 */
  readonly ukeireKinds: readonly TileKind[];
}

export interface HuEvaluator {
  evaluateWin(input: HuCheckInput): HuEvaluationResult;
  findTenpaiWaits(
    hand13: readonly TileId[],
    melds: readonly Meld[],
    config: Pick<RuleConfig, 'includeHonors' | 'enableHun' | 'enableFourHunWin'>,
    hunKind: TileKind | null,
  ): readonly TileKind[];
  analyzeDiscardTenpai(
    hand14: readonly TileId[],
    melds: readonly Meld[],
    config: Pick<
      RuleConfig,
      'includeHonors' | 'enableHun' | 'enableFourHunWin' | 'allowDiscardHun'
    >,
    hunKind: TileKind | null,
    visiblePool: VisibleTilePoolInput,
  ): readonly DiscardTenpaiHint[];
  computeShanten(
    hand: readonly TileId[],
    melds: readonly Meld[],
    hunKind: TileKind | null,
    enableHun: boolean,
  ): ShantenResult;
}
