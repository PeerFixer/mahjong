import type { HandDecomposition, HuEvaluator } from '../../algo/types';
import type { Meld, TileId, TileKind, TileSuit } from '../../core';

export type FanId =
  // 88 番 (7)
  | 'big_four_winds'
  | 'big_three_dragons'
  | 'all_green'
  | 'nine_gates'
  | 'four_kongs'
  | 'seven_shifted_pairs'
  | 'thirteen_orphans'
  // 64 番 (6)
  | 'all_terminals'
  | 'little_four_winds'
  | 'little_three_dragons'
  | 'all_honors'
  | 'four_concealed_pungs'
  | 'pure_terminal_chows'
  // 48 番 (2)
  | 'quadruple_chow'
  | 'four_pure_shifted_pungs'
  // 32 番 (3)
  | 'four_pure_shifted_chows'
  | 'three_kongs'
  | 'all_terminals_and_honors'
  // 24 番 (9)
  | 'seven_pairs'
  | 'greater_honors_and_knitted'
  | 'all_even_pungs'
  | 'full_flush'
  | 'pure_triple_chow'
  | 'pure_shifted_pungs'
  | 'upper_tiles'
  | 'middle_tiles'
  | 'lower_tiles'
  // 16 番 (6)
  | 'pure_straight'
  | 'three_suited_terminal_chows'
  | 'pure_shifted_chows'
  | 'all_fives'
  | 'triple_pung'
  | 'three_concealed_pungs'
  // 12 番 (5)
  | 'lesser_honors_and_knitted'
  | 'knitted_straight'
  | 'upper_four'
  | 'lower_four'
  | 'big_three_winds'
  // 8 番 (9)
  | 'mixed_straight'
  | 'reversible_tiles'
  | 'mixed_triple_chow'
  | 'mixed_shifted_pungs'
  | 'chicken_hand'
  | 'last_tile_draw'
  | 'last_tile_claim'
  | 'out_with_replacement_tile'
  | 'robbing_the_kong'
  // 6 番 (7)
  | 'all_pungs'
  | 'half_flush'
  | 'mixed_shifted_chows'
  | 'all_types'
  | 'melded_hand'
  | 'two_concealed_kongs'
  | 'two_dragon_pungs'
  // 4 番 (4)
  | 'outside_hand'
  | 'fully_concealed_hand'
  | 'two_melded_kongs'
  | 'last_tile'
  // 2 番 (10)
  | 'dragon_pung'
  | 'prevalent_wind'
  | 'seat_wind'
  | 'concealed_hand'
  | 'all_chows'
  | 'tile_hog'
  | 'double_pung'
  | 'two_concealed_pungs'
  | 'concealed_kong'
  | 'all_simples'
  // 1 番 (13)
  | 'pure_double_chow'
  | 'mixed_double_chow'
  | 'short_straight'
  | 'two_terminal_chows'
  | 'pung_of_terminals_or_honors'
  | 'melded_kong'
  | 'one_voided_suit'
  | 'no_honors'
  | 'edge_wait'
  | 'closed_wait'
  | 'single_wait'
  | 'self_drawn'
  | 'flower_tiles';

export interface FanDefinition {
  readonly id: FanId;
  /** 1..81, 对应 SPEC_V3.md §3.6 官方编号 */
  readonly index: number;
  /** 官方 1998 中文番名 */
  readonly name: string;
  /** 单次番值 */
  readonly fan: number;
  /** 直接不重复排除项列表 */
  readonly excludes: readonly FanId[];
  /** 是否允许独立多组计次（如一般高、四归一、幺九刻、花牌等） */
  readonly repeatable?: boolean;
}

export interface FanMatch {
  readonly id: FanId;
  readonly index: number;
  readonly name: string;
  readonly unitFan: number;
  readonly count: number;
  readonly totalFan: number;
}

export type ResolvedMeldKind = 'chow' | 'pung' | 'kong';

export interface ResolvedMeld {
  readonly kind: ResolvedMeldKind;
  /** 顺子为起始 TileKind；刻子/杠为该牌 TileKind */
  readonly baseKind: TileKind;
  /** 组成该面子的 TileKind（顺子 3 张升序；刻子 3 张；杠 4 张） */
  readonly tileKinds: readonly TileKind[];
  readonly suit: TileSuit;
  /** 顺子为起始序数 (1..7)；刻子/杠为牌面序数 (数牌 1..9, 风 1..4, 箭 1..3) */
  readonly rank: number;
  /** 是否为暗面子（手牌暗顺/暗刻或暗杠；点炮归属的暗刻视为明刻即 false） */
  readonly isConcealed: boolean;
  /** 是否来自桌面明副露（吃/碰/点杠/补杠） */
  readonly isMelded: boolean;
  /** 是否为杠牌（明杠/补杠/暗杠） */
  readonly isKong: boolean;
  /** 明杠/补杠为 true，暗杠与非杠为 false */
  readonly isMeldedKong: boolean;
  /** 暗杠为 true，其余为 false */
  readonly isConcealedKong: boolean;
}

export type WaitShape = 'none' | 'edge_wait' | 'closed_wait' | 'single_wait';

export interface EvaluatedHand {
  readonly pattern: HandDecomposition['pattern'];
  readonly melds: readonly ResolvedMeld[];
  readonly pairKind: TileKind | null;
  readonly sevenPairKinds: readonly TileKind[] | null;
  readonly knittedKinds: readonly TileKind[] | null;
  /** 所有参与牌面的牌种（每组面子按 3 张、杠按 4 张、将按 2 张，不含花牌） */
  readonly allTileKinds: readonly TileKind[];
  /** 非杠牌的 34 牌种计数（用于四归一等） */
  readonly nonKongKindCounts: readonly number[];
  /** 全部手牌+副露的 34 牌种计数 */
  readonly totalKindCounts: readonly number[];
  readonly waitShape: WaitShape;
  readonly isSingleStructuralWait: boolean;
}

export interface McrFanResult {
  readonly isValid: boolean;
  /** 不含花牌的基本番合计（用于 >= minFan 门槛校验） */
  readonly baseFan: number;
  /** 花牌番数（每张花牌 1 番） */
  readonly flowerFan: number;
  /** 最终总番数 = baseFan + flowerFan */
  readonly totalFan: number;
  /** 命中的基本番种（按番值降序，不含花牌） */
  readonly baseFans: readonly FanMatch[];
  /** 命中的全部番种（含花牌条目，按番值降序） */
  readonly fans: readonly FanMatch[];
  /** 选中的最高番拆解方案 */
  readonly chosenPattern: HandDecomposition['pattern'] | null;
}

export type DecomposeHandFn = (
  hand: readonly TileId[],
  melds: readonly Meld[],
) => readonly HandDecomposition[];

export interface McrFanEngineOptions {
  readonly decomposeHand?: DecomposeHandFn;
  readonly huEvaluator?: HuEvaluator;
}
