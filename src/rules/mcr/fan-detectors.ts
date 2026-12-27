import { getTileRank, getTileSuit, WIND_KIND_START } from '../../core';
import type { TileKind, TileSuit, Wind } from '../../core';
import type { WinContext } from '../types';
import { solveChowFans, solvePungFans } from './account-once';
import type { EvaluatedHand, FanId } from './types';

// 绿一色合法牌种：23468 条 (10,11,12,14,16) + 发财 (32)
const GREEN_TILE_KINDS: ReadonlySet<TileKind> = new Set([10, 11, 12, 14, 16, 32]);

// 推不倒合法牌种：1234589 筒 (18,19,20,21,22,25,26) + 245689 条 (10,12,13,14,16,17) + 白板 (33)
const REVERSIBLE_TILE_KINDS: ReadonlySet<TileKind> = new Set([
  18, 19, 20, 21, 22, 25, 26,
  10, 12, 13, 14, 16, 17,
  33,
]);

function windToKind(wind: Wind): TileKind {
  switch (wind) {
    case 'east':
      return WIND_KIND_START;
    case 'south':
      return WIND_KIND_START + 1;
    case 'west':
      return WIND_KIND_START + 2;
    case 'north':
      return WIND_KIND_START + 3;
  }
}

function isNumberSuit(suit: TileSuit): boolean {
  return suit === 'wan' || suit === 'tiao' || suit === 'tong';
}

function isTerminalOrHonorKind(kind: TileKind): boolean {
  const suit = getTileSuit(kind);
  if (suit === 'wind' || suit === 'dragon') return true;
  if (isNumberSuit(suit)) {
    const rank = getTileRank(kind);
    return rank === 1 || rank === 9;
  }
  return false;
}

function isNineGates(hand: EvaluatedHand, ctx: WinContext): boolean {
  if (ctx.melds.length !== 0 || hand.allTileKinds.length !== 14) return false;
  const firstSuit = getTileSuit(hand.allTileKinds[0]);
  if (!isNumberSuit(firstSuit)) return false;

  for (const k of hand.allTileKinds) {
    if (getTileSuit(k) !== firstSuit) return false;
  }

  const base = firstSuit === 'wan' ? 0 : firstSuit === 'tiao' ? 9 : 18;
  const counts = hand.totalKindCounts;
  if (counts[base] < 3 || counts[base + 8] < 3) return false;
  for (let r = 1; r <= 7; r++) {
    if (counts[base + r] < 1) return false;
  }
  return true;
}

function isSevenShiftedPairs(hand: EvaluatedHand): boolean {
  if (hand.pattern !== 'seven_pairs' || hand.sevenPairKinds === null) return false;
  const pairs = hand.sevenPairKinds;
  if (pairs.length !== 7) return false;
  const suit = getTileSuit(pairs[0]);
  if (!isNumberSuit(suit)) return false;
  for (let i = 1; i < 7; i++) {
    if (getTileSuit(pairs[i]) !== suit) return false;
    if (pairs[i] !== pairs[i - 1] + 1) return false;
  }
  return true;
}

/**
 * 检测单个已展开手牌方案命中的全部原始基本番种（尚未执行不重复排除与无番和兜底，不含花牌）。
 * 返回 Map<FanId, count>。
 */
export function detectRawFans(hand: EvaluatedHand, ctx: WinContext): Map<FanId, number> {
  const matched = new Map<FanId, number>();
  const add = (id: FanId, count = 1) => {
    if (count <= 0) return;
    matched.set(id, (matched.get(id) ?? 0) + count);
  };

  // ============================================================================
  // 1. 特殊牌型（七对 / 连七对 / 十三幺 / 七星不靠 / 全不靠 / 组合龙 / 九莲宝灯）
  // ============================================================================
  if (hand.pattern === 'thirteen_orphans') {
    add('thirteen_orphans');
  } else if (hand.pattern === 'seven_stars_knitted') {
    add('greater_honors_and_knitted');
  } else if (hand.pattern === 'all_unmatched') {
    add('lesser_honors_and_knitted');
  } else if (hand.pattern === 'seven_pairs') {
    if (isSevenShiftedPairs(hand)) {
      add('seven_shifted_pairs');
    } else {
      add('seven_pairs');
    }
  } else if (hand.pattern === 'knitted_straight') {
    add('knitted_straight');
  }

  if (isNineGates(hand, ctx)) {
    add('nine_gates');
  }

  // ============================================================================
  // 2. 全牌面属性类番种（适用于所有牌型）
  // ============================================================================
  const suitsPresent = new Set<TileSuit>();
  let hasWind = false;
  let hasDragon = false;
  let allGreen = true;
  let allReversible = true;
  let allUpperTiles = true; // 7..9
  let allMiddleTiles = true; // 4..6
  let allLowerTiles = true; // 1..3
  let allUpperFour = true; // 6..9
  let allLowerFour = true; // 1..4
  let allSimples = true; // 2..8
  let allEven = true; // 2,4,6,8
  let allTerminalsOnly = true; // 1,9
  let allHonorsOnly = true; // wind, dragon
  let allTerminalsOrHonors = true;

  for (const k of hand.allTileKinds) {
    const suit = getTileSuit(k);
    const rank = getTileRank(k);
    if (isNumberSuit(suit)) {
      suitsPresent.add(suit);
      allHonorsOnly = false;
      if (rank < 7) allUpperTiles = false;
      if (rank < 4 || rank > 6) allMiddleTiles = false;
      if (rank > 3) allLowerTiles = false;
      if (rank < 6) allUpperFour = false;
      if (rank > 4) allLowerFour = false;
      if (rank === 1 || rank === 9) {
        allSimples = false;
      } else {
        allTerminalsOnly = false;
        allTerminalsOrHonors = false;
      }
      if (rank % 2 !== 0) allEven = false;
    } else {
      if (suit === 'wind') hasWind = true;
      if (suit === 'dragon') hasDragon = true;
      allUpperTiles = false;
      allMiddleTiles = false;
      allLowerTiles = false;
      allUpperFour = false;
      allLowerFour = false;
      allSimples = false;
      allEven = false;
      allTerminalsOnly = false;
    }

    if (!GREEN_TILE_KINDS.has(k)) allGreen = false;
    if (!REVERSIBLE_TILE_KINDS.has(k)) allReversible = false;
  }

  const hasHonor = hasWind || hasDragon;
  const numSuitCount = suitsPresent.size;

  if (allGreen) add('all_green');
  if (allReversible) add('reversible_tiles');

  if (numSuitCount === 1 && !hasHonor) {
    add('full_flush');
  } else if (numSuitCount === 1 && hasHonor) {
    add('half_flush');
  } else if (numSuitCount === 2) {
    add('one_voided_suit');
  }

  if (!hasHonor) add('no_honors');
  if (numSuitCount === 3 && hasWind && hasDragon) add('all_types');

  if (allUpperTiles) add('upper_tiles');
  if (allMiddleTiles) add('middle_tiles');
  if (allLowerTiles) add('lower_tiles');
  if (allUpperFour) add('upper_four');
  if (allLowerFour) add('lower_four');
  if (allSimples) add('all_simples');

  // 四归一（不含杠牌）
  let tileHogCount = 0;
  for (let k = 0; k < 34; k++) {
    if (hand.nonKongKindCounts[k] === 4) {
      tileHogCount++;
    }
  }
  if (tileHogCount > 0) add('tile_hog', tileHogCount);

  // 七对全带幺（所有 7 对均为幺九或字牌）
  if (hand.pattern === 'seven_pairs' && allTerminalsOrHonors) {
    add('outside_hand');
  }

  // ============================================================================
  // 3. 面子类番种（standard_3n2 & knitted_straight）
  // ============================================================================
  if (hand.pattern === 'standard_3n2' || hand.pattern === 'knitted_straight') {
    const chows = hand.melds.filter((m) => m.kind === 'chow');
    const pungs = hand.melds.filter((m) => m.kind === 'pung' || m.kind === 'kong');

    // --- 3.1 杠类番种（严格 1998 口径）---
    let exposedKongCount = 0;
    let concealedKongCount = 0;
    for (const m of pungs) {
      if (m.isMeldedKong) exposedKongCount++;
      else if (m.isConcealedKong) concealedKongCount++;
    }
    const totalKongCount = exposedKongCount + concealedKongCount;

    if (totalKongCount === 4) {
      add('four_kongs');
    } else if (totalKongCount === 3) {
      add('three_kongs');
    } else {
      if (concealedKongCount === 2) {
        add('two_concealed_kongs'); // 6 番
      } else if (concealedKongCount === 1) {
        add('concealed_kong'); // 2 番
      }
      if (exposedKongCount === 2) {
        add('two_melded_kongs'); // 4 番
      } else if (exposedKongCount === 1) {
        add('melded_kong'); // 1 番
      }
    }

    // --- 3.2 暗刻类番种 ---
    const concealedPungCount = pungs.filter((m) => m.isConcealed).length;
    if (concealedPungCount === 4) {
      add('four_concealed_pungs');
    } else if (concealedPungCount === 3) {
      add('three_concealed_pungs');
    } else if (concealedPungCount === 2) {
      add('two_concealed_pungs');
    }

    // --- 3.3 风刻 / 箭刻 / 幺九刻（刻子级精确扣重）---
    const windPungs = pungs.filter((m) => m.suit === 'wind');
    const dragonPungs = pungs.filter((m) => m.suit === 'dragon');
    const pairSuit = hand.pairKind !== null ? getTileSuit(hand.pairKind) : null;

    if (windPungs.length === 4) {
      add('big_four_winds');
    } else if (windPungs.length === 3 && pairSuit === 'wind') {
      add('little_four_winds');
    } else if (windPungs.length === 3) {
      add('big_three_winds');
    }

    if (dragonPungs.length === 3) {
      add('big_three_dragons');
    } else if (dragonPungs.length === 2 && pairSuit === 'dragon') {
      add('little_three_dragons');
    } else if (dragonPungs.length === 2) {
      add('two_dragon_pungs');
    } else if (dragonPungs.length === 1) {
      add('dragon_pung');
    }

    const prevalentKind = windToKind(ctx.prevalentWind);
    const seatKind = windToKind(ctx.seatWind);
    const hasPrevalentWind = windPungs.some((m) => m.baseKind === prevalentKind);
    const hasSeatWind = windPungs.some((m) => m.baseKind === seatKind);
    if (hasPrevalentWind) add('prevalent_wind');
    if (hasSeatWind) add('seat_wind');

    // 刻子级精确扣重：仅统计未被风番/箭番/圈门风消耗的独立 1/9 或非圈非门风刻
    const windsConsumedByGroup = windPungs.length >= 3;
    let independentTerminalHonorPungCount = 0;
    for (const m of pungs) {
      if (m.suit === 'dragon') continue;
      if (m.suit === 'wind') {
        if (windsConsumedByGroup) continue;
        if (m.baseKind === prevalentKind || m.baseKind === seatKind) continue;
        independentTerminalHonorPungCount++;
      } else if (m.rank === 1 || m.rank === 9) {
        independentTerminalHonorPungCount++;
      }
    }
    if (independentTerminalHonorPungCount > 0) {
      add('pung_of_terminals_or_honors', independentTerminalHonorPungCount);
    }

    // --- 3.4 4 面子整体结构番（仅 standard_3n2）---
    if (hand.pattern === 'standard_3n2') {
      if (pungs.length === 4) {
        add('all_pungs');
        if (allEven) add('all_even_pungs');
        if (allTerminalsOnly) add('all_terminals');
        if (allHonorsOnly) add('all_honors');
        if (allTerminalsOrHonors && !allTerminalsOnly && !allHonorsOnly) {
          add('all_terminals_and_honors');
        }
      }

      if (chows.length === 4 && pairSuit !== null && isNumberSuit(pairSuit)) {
        add('all_chows');
      }

      // 全带幺：每副面子及将牌均含幺九牌或字牌
      if (
        hand.pairKind !== null &&
        isTerminalOrHonorKind(hand.pairKind) &&
        hand.melds.every((m) => m.tileKinds.some((k) => isTerminalOrHonorKind(k)))
      ) {
        add('outside_hand');
      }

      // 全带五：每副面子及将牌均含数牌 5
      const hasFive = (k: TileKind) => isNumberSuit(getTileSuit(k)) && getTileRank(k) === 5;
      if (
        hand.pairKind !== null &&
        hasFive(hand.pairKind) &&
        hand.melds.every((m) => m.tileKinds.some((k) => hasFive(k)))
      ) {
        add('all_fives');
      }

      // 全求人：4 副全部明副露（不含暗杠），点炮/抢杠单钓成胡
      if (
        hand.melds.length === 4 &&
        hand.melds.every((m) => m.isMelded) &&
        ctx.winType !== 'self_draw'
      ) {
        add('melded_hand');
      }

      // 顺子组合类番种（套算一次精确求解）
      for (const item of solveChowFans(chows, hand.pairKind)) {
        add(item.id, item.count);
      }

      // 刻子组合类番种（精确求解）
      for (const item of solvePungFans(pungs)) {
        add(item.id, item.count);
      }
    } else if (hand.pattern === 'knitted_straight') {
      // 组合龙视为 3 组特殊顺子，若第 4 副面子为顺子且将牌为序数牌，按国标计平和
      if (chows.length === 1 && pairSuit !== null && isNumberSuit(pairSuit)) {
        add('all_chows');
      }
    }
  }

  // ============================================================================
  // 4. 门清 / 不求人 / 听口形态 / 特殊事件
  // ============================================================================
  const isConcealedHand = ctx.melds.every((m) => m.isConcealed);
  if (isConcealedHand) {
    if (ctx.winType === 'self_draw') {
      add('fully_concealed_hand');
    } else {
      add('concealed_hand');
    }
  }

  if (hand.isSingleStructuralWait) {
    if (hand.waitShape === 'edge_wait') add('edge_wait');
    else if (hand.waitShape === 'closed_wait') add('closed_wait');
    else if (hand.waitShape === 'single_wait') add('single_wait');
  }

  if (ctx.winType === 'self_draw') {
    add('self_drawn');
    if (ctx.isGangKai) {
      // 杠上开花与妙手回春同时满足时仅计杠上开花
      add('out_with_replacement_tile');
    } else if (ctx.isLastWallTile) {
      add('last_tile_draw');
    }
  } else if (ctx.winType === 'robbing_kong' || ctx.isRobbingKong) {
    add('robbing_the_kong');
  } else if (ctx.isLastWallTile) {
    add('last_tile_claim');
  }

  if (ctx.isLastAvailableCopy) {
    add('last_tile');
  }

  return matched;
}
