import type { FanDefinition, FanId } from './types';

/**
 * 国家体育总局 1998 版国标麻将全部 81 番种总表（严格对应 SPEC_V3.md §3.6）：
 * - 88×7, 64×6, 48×2, 32×3, 24×9, 16×6, 12×5, 8×9, 6×7, 4×4, 2×10, 1×13 = 81 番
 * - `excludes` 为直接显式不重复排除列表（不做盲目传递闭包，避免三杠/四杠误删双暗刻/三暗刻）
 * - 刻子级幺九刻扣重在判定器中按刻子精确消耗，确保未参与字牌番的独立 1/9 或非圈非门风刻正常计幺九刻
 */
export const MCR_FAN_CATALOG: readonly FanDefinition[] = [
  // ============================================================================
  // 88 番（7 种）
  // ============================================================================
  {
    id: 'big_four_winds',
    index: 1,
    name: '大四喜',
    fan: 88,
    excludes: [
      'prevalent_wind',
      'seat_wind',
      'big_three_winds',
      'all_pungs',
      'pung_of_terminals_or_honors',
    ],
  },
  {
    id: 'big_three_dragons',
    index: 2,
    name: '大三元',
    fan: 88,
    excludes: ['two_dragon_pungs', 'dragon_pung'],
  },
  {
    id: 'all_green',
    index: 3,
    name: '绿一色',
    fan: 88,
    // 不计混一色与缺一门；无发财时保留清一色
    excludes: ['half_flush', 'one_voided_suit'],
  },
  {
    id: 'nine_gates',
    index: 4,
    name: '九莲宝灯',
    fan: 88,
    // 自摸可计自摸，不计清一色、无字、缺一门、门前清、不求人、幺九刻
    excludes: [
      'full_flush',
      'no_honors',
      'one_voided_suit',
      'concealed_hand',
      'fully_concealed_hand',
      'pung_of_terminals_or_honors',
    ],
  },
  {
    id: 'four_kongs',
    index: 5,
    name: '四杠',
    fan: 88,
    // 保留四暗刻/三暗刻/双暗刻
    excludes: [
      'three_kongs',
      'two_concealed_kongs',
      'two_melded_kongs',
      'concealed_kong',
      'melded_kong',
      'single_wait',
      'all_pungs',
    ],
  },
  {
    id: 'seven_shifted_pairs',
    index: 6,
    name: '连七对',
    fan: 88,
    excludes: [
      'full_flush',
      'seven_pairs',
      'single_wait',
      'concealed_hand',
      'fully_concealed_hand',
      'one_voided_suit',
      'no_honors',
    ],
  },
  {
    id: 'thirteen_orphans',
    index: 7,
    name: '十三幺',
    fan: 88,
    excludes: ['all_types', 'fully_concealed_hand', 'concealed_hand', 'single_wait'],
  },

  // ============================================================================
  // 64 番（6 种）
  // ============================================================================
  {
    id: 'all_terminals',
    index: 8,
    name: '清幺九',
    fan: 64,
    // 保留三同刻
    excludes: [
      'all_pungs',
      'outside_hand',
      'pung_of_terminals_or_honors',
      'no_honors',
      'double_pung',
    ],
  },
  {
    id: 'little_four_winds',
    index: 9,
    name: '小四喜',
    fan: 64,
    // 保留圈风刻、门风刻；3 副风刻在刻子级扣重，不误删独立 1/9 幺九刻
    excludes: ['big_three_winds'],
  },
  {
    id: 'little_three_dragons',
    index: 10,
    name: '小三元',
    fan: 64,
    excludes: ['two_dragon_pungs', 'dragon_pung'],
  },
  {
    id: 'all_honors',
    index: 11,
    name: '字一色',
    fan: 64,
    excludes: ['all_pungs', 'outside_hand', 'pung_of_terminals_or_honors'],
  },
  {
    id: 'four_concealed_pungs',
    index: 12,
    name: '四暗刻',
    fan: 64,
    excludes: [
      'three_concealed_pungs',
      'two_concealed_pungs',
      'all_pungs',
      'concealed_hand',
      'fully_concealed_hand',
    ],
  },
  {
    id: 'pure_terminal_chows',
    index: 13,
    name: '一色双龙会',
    fan: 64,
    excludes: [
      'all_chows',
      'seven_pairs',
      'full_flush',
      'pure_double_chow',
      'two_terminal_chows',
      'no_honors',
      'one_voided_suit',
    ],
  },

  // ============================================================================
  // 48 番（2 种）
  // ============================================================================
  {
    id: 'quadruple_chow',
    index: 14,
    name: '一色四同顺',
    fan: 48,
    excludes: ['pure_shifted_pungs', 'pure_triple_chow', 'pure_double_chow', 'tile_hog'],
  },
  {
    id: 'four_pure_shifted_pungs',
    index: 15,
    name: '一色四节高',
    fan: 48,
    excludes: ['pure_triple_chow', 'pure_shifted_pungs', 'all_pungs'],
  },

  // ============================================================================
  // 32 番（3 种）
  // ============================================================================
  {
    id: 'four_pure_shifted_chows',
    index: 16,
    name: '一色四步高',
    fan: 32,
    excludes: ['pure_shifted_chows', 'short_straight', 'two_terminal_chows'],
  },
  {
    id: 'three_kongs',
    index: 17,
    name: '三杠',
    fan: 32,
    // 含 2/3 暗杠时保留双暗刻/三暗刻
    excludes: ['two_melded_kongs', 'two_concealed_kongs', 'melded_kong', 'concealed_kong'],
  },
  {
    id: 'all_terminals_and_honors',
    index: 18,
    name: '混幺九',
    fan: 32,
    excludes: ['all_pungs', 'outside_hand', 'pung_of_terminals_or_honors'],
  },

  // ============================================================================
  // 24 番（9 种）
  // ============================================================================
  {
    id: 'seven_pairs',
    index: 19,
    name: '七对',
    fan: 24,
    excludes: ['concealed_hand', 'fully_concealed_hand', 'single_wait'],
  },
  {
    id: 'greater_honors_and_knitted',
    index: 20,
    name: '七星不靠',
    fan: 24,
    excludes: [
      'lesser_honors_and_knitted',
      'all_types',
      'concealed_hand',
      'fully_concealed_hand',
      'single_wait',
    ],
  },
  {
    id: 'all_even_pungs',
    index: 21,
    name: '全双刻',
    fan: 24,
    excludes: ['all_pungs', 'all_simples', 'no_honors'],
  },
  {
    id: 'full_flush',
    index: 22,
    name: '清一色',
    fan: 24,
    excludes: ['no_honors', 'one_voided_suit'],
  },
  {
    id: 'pure_triple_chow',
    index: 23,
    name: '一色三同顺',
    fan: 24,
    excludes: ['pure_shifted_pungs', 'pure_double_chow'],
  },
  {
    id: 'pure_shifted_pungs',
    index: 24,
    name: '一色三节高',
    fan: 24,
    excludes: ['pure_triple_chow'],
  },
  {
    id: 'upper_tiles',
    index: 25,
    name: '全大',
    fan: 24,
    excludes: ['no_honors', 'upper_four'],
  },
  {
    id: 'middle_tiles',
    index: 26,
    name: '全中',
    fan: 24,
    excludes: ['all_simples', 'no_honors'],
  },
  {
    id: 'lower_tiles',
    index: 27,
    name: '全小',
    fan: 24,
    excludes: ['no_honors', 'lower_four'],
  },

  // ============================================================================
  // 16 番（6 种）
  // ============================================================================
  {
    id: 'pure_straight',
    index: 28,
    name: '清龙',
    fan: 16,
    excludes: ['short_straight', 'two_terminal_chows'],
  },
  {
    id: 'three_suited_terminal_chows',
    index: 29,
    name: '三色双龙会',
    fan: 16,
    excludes: ['mixed_double_chow', 'two_terminal_chows', 'no_honors', 'all_chows'],
  },
  {
    id: 'pure_shifted_chows',
    index: 30,
    name: '一色三步高',
    fan: 16,
    excludes: [],
  },
  {
    id: 'all_fives',
    index: 31,
    name: '全带五',
    fan: 16,
    excludes: ['all_simples', 'no_honors'],
  },
  {
    id: 'triple_pung',
    index: 32,
    name: '三同刻',
    fan: 16,
    excludes: ['double_pung'],
  },
  {
    id: 'three_concealed_pungs',
    index: 33,
    name: '三暗刻',
    fan: 16,
    excludes: ['two_concealed_pungs'],
  },

  // ============================================================================
  // 12 番（5 种）
  // ============================================================================
  {
    id: 'lesser_honors_and_knitted',
    index: 34,
    name: '全不靠',
    fan: 12,
    excludes: ['all_types', 'concealed_hand', 'fully_concealed_hand', 'single_wait'],
  },
  {
    id: 'knitted_straight',
    index: 35,
    name: '组合龙',
    fan: 12,
    excludes: [],
  },
  {
    id: 'upper_four',
    index: 36,
    name: '大于五',
    fan: 12,
    excludes: ['no_honors'],
  },
  {
    id: 'lower_four',
    index: 37,
    name: '小于五',
    fan: 12,
    excludes: ['no_honors'],
  },
  {
    id: 'big_three_winds',
    index: 38,
    name: '三风刻',
    fan: 12,
    // 保留圈风刻、门风刻；3 副风刻在刻子级扣重，不误删独立 1/9 幺九刻
    excludes: [],
  },

  // ============================================================================
  // 8 番（9 种）
  // ============================================================================
  {
    id: 'mixed_straight',
    index: 39,
    name: '花龙',
    fan: 8,
    excludes: [],
  },
  {
    id: 'reversible_tiles',
    index: 40,
    name: '推不倒',
    fan: 8,
    excludes: ['one_voided_suit'],
  },
  {
    id: 'mixed_triple_chow',
    index: 41,
    name: '三色三同顺',
    fan: 8,
    excludes: ['mixed_double_chow'],
  },
  {
    id: 'mixed_shifted_pungs',
    index: 42,
    name: '三色三节高',
    fan: 8,
    excludes: [],
  },
  {
    id: 'chicken_hand',
    index: 43,
    name: '无番和',
    fan: 8,
    excludes: [],
  },
  {
    id: 'last_tile_draw',
    index: 44,
    name: '妙手回春',
    fan: 8,
    excludes: ['self_drawn'],
  },
  {
    id: 'last_tile_claim',
    index: 45,
    name: '海底捞月',
    fan: 8,
    excludes: [],
  },
  {
    id: 'out_with_replacement_tile',
    index: 46,
    name: '杠上开花',
    fan: 8,
    excludes: ['self_drawn', 'last_tile_draw'],
  },
  {
    id: 'robbing_the_kong',
    index: 47,
    name: '抢杠和',
    fan: 8,
    excludes: ['last_tile'],
  },

  // ============================================================================
  // 6 番（7 种）
  // ============================================================================
  {
    id: 'all_pungs',
    index: 48,
    name: '碰碰和',
    fan: 6,
    excludes: [],
  },
  {
    id: 'half_flush',
    index: 49,
    name: '混一色',
    fan: 6,
    excludes: ['one_voided_suit'],
  },
  {
    id: 'mixed_shifted_chows',
    index: 50,
    name: '三色三步高',
    fan: 6,
    excludes: [],
  },
  {
    id: 'all_types',
    index: 51,
    name: '五门齐',
    fan: 6,
    excludes: [],
  },
  {
    id: 'melded_hand',
    index: 52,
    name: '全求人',
    fan: 6,
    excludes: ['single_wait'],
  },
  {
    id: 'two_concealed_kongs',
    index: 53,
    name: '双暗杠',
    fan: 6,
    excludes: ['two_concealed_pungs', 'concealed_kong'],
  },
  {
    id: 'two_dragon_pungs',
    index: 54,
    name: '双箭刻',
    fan: 6,
    excludes: ['dragon_pung'],
  },

  // ============================================================================
  // 4 番（4 种）
  // ============================================================================
  {
    id: 'outside_hand',
    index: 55,
    name: '全带幺',
    fan: 4,
    excludes: [],
  },
  {
    id: 'fully_concealed_hand',
    index: 56,
    name: '不求人',
    fan: 4,
    excludes: ['concealed_hand', 'self_drawn'],
  },
  {
    id: 'two_melded_kongs',
    index: 57,
    name: '双明杠',
    fan: 4,
    excludes: ['melded_kong'],
  },
  {
    id: 'last_tile',
    index: 58,
    name: '和绝张',
    fan: 4,
    excludes: [],
  },

  // ============================================================================
  // 2 番（10 种）
  // ============================================================================
  {
    id: 'dragon_pung',
    index: 59,
    name: '箭刻',
    fan: 2,
    excludes: [],
  },
  {
    id: 'prevalent_wind',
    index: 60,
    name: '圈风刻',
    fan: 2,
    excludes: [],
  },
  {
    id: 'seat_wind',
    index: 61,
    name: '门风刻',
    fan: 2,
    excludes: [],
  },
  {
    id: 'concealed_hand',
    index: 62,
    name: '门前清',
    fan: 2,
    excludes: [],
  },
  {
    id: 'all_chows',
    index: 63,
    name: '平和',
    fan: 2,
    excludes: ['no_honors'],
  },
  {
    id: 'tile_hog',
    index: 64,
    name: '四归一',
    fan: 2,
    excludes: [],
    repeatable: true,
  },
  {
    id: 'double_pung',
    index: 65,
    name: '双同刻',
    fan: 2,
    excludes: [],
    repeatable: true,
  },
  {
    id: 'two_concealed_pungs',
    index: 66,
    name: '双暗刻',
    fan: 2,
    excludes: [],
  },
  {
    id: 'concealed_kong',
    index: 67,
    name: '暗杠',
    fan: 2,
    excludes: [],
  },
  {
    id: 'all_simples',
    index: 68,
    name: '断幺',
    fan: 2,
    excludes: ['no_honors'],
  },

  // ============================================================================
  // 1 番（13 种）
  // ============================================================================
  {
    id: 'pure_double_chow',
    index: 69,
    name: '一般高',
    fan: 1,
    excludes: [],
    repeatable: true,
  },
  {
    id: 'mixed_double_chow',
    index: 70,
    name: '喜相逢',
    fan: 1,
    excludes: [],
    repeatable: true,
  },
  {
    id: 'short_straight',
    index: 71,
    name: '连六',
    fan: 1,
    excludes: [],
    repeatable: true,
  },
  {
    id: 'two_terminal_chows',
    index: 72,
    name: '老少副',
    fan: 1,
    excludes: [],
    repeatable: true,
  },
  {
    id: 'pung_of_terminals_or_honors',
    index: 73,
    name: '幺九刻',
    fan: 1,
    excludes: [],
    repeatable: true,
  },
  {
    id: 'melded_kong',
    index: 74,
    name: '明杠',
    fan: 1,
    excludes: [],
  },
  {
    id: 'one_voided_suit',
    index: 75,
    name: '缺一门',
    fan: 1,
    excludes: [],
  },
  {
    id: 'no_honors',
    index: 76,
    name: '无字',
    fan: 1,
    excludes: [],
  },
  {
    id: 'edge_wait',
    index: 77,
    name: '边张',
    fan: 1,
    excludes: [],
  },
  {
    id: 'closed_wait',
    index: 78,
    name: '坎张',
    fan: 1,
    excludes: [],
  },
  {
    id: 'single_wait',
    index: 79,
    name: '单钓将',
    fan: 1,
    excludes: [],
  },
  {
    id: 'self_drawn',
    index: 80,
    name: '自摸',
    fan: 1,
    excludes: [],
  },
  {
    id: 'flower_tiles',
    index: 81,
    name: '花牌',
    fan: 1,
    excludes: [],
    repeatable: true,
  },
];

export const MCR_FAN_MAP: Readonly<Record<FanId, FanDefinition>> = Object.fromEntries(
  MCR_FAN_CATALOG.map((def) => [def.id, def]),
) as Record<FanId, FanDefinition>;
