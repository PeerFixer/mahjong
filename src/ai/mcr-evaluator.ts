import {
  DRAGON_KIND_START,
  MAX_STANDARD_TILE_KIND,
  WIND_KIND_START,
  getTileInfo,
  getTileSuit,
  resolveMinFan,
  tileIdToKind,
  type Action,
  type DiscardTenpaiHint,
  type Meld,
  type PlayerView,
  type PublicMeldView,
  type TileId,
  type TileKind,
  type Wind,
} from '../core';
import type { HuEvaluator, ShantenResult } from '../algo/types';
import {
  countRemainingCopies,
  countVisibleTileKinds,
  toOwnMelds,
} from './evaluator';

export type McrStrategyType =
  | 'full_flush'
  | 'half_flush'
  | 'seven_pairs'
  | 'all_pungs'
  | 'all_simples'
  | 'outside_hand'
  | 'value_honors'
  | 'concealed_build'
  | 'speed';

export type NumberedSuit = 'wan' | 'tiao' | 'tong';

export interface McrHandPlan {
  readonly minFan: number;
  readonly isConcealed: boolean;
  readonly openMeldCount: number;
  readonly dominantSuit: NumberedSuit | null;
  readonly dominantSuitCount: number;
  readonly honorCount: number;
  readonly totalTiles: number;
  readonly pairCount: number;
  readonly tripletOrKongCount: number;
  readonly valueHonorTriplets: number;
  readonly valueHonorPairs: number;
  readonly estimatedSecuredFan: number;
  readonly fullFlushScore: number;
  readonly halfFlushScore: number;
  readonly allPungsScore: number;
  readonly allSimplesScore: number;
  readonly outsideHandScore: number;
  readonly sevenPairsScore: number;
  readonly primaryStrategy: McrStrategyType;
  readonly hasClearHighFanPath: boolean;
}

export interface McrDiscardEvaluation {
  readonly action: Extract<Action, { type: 'discard' }>;
  readonly tile: TileId;
  readonly tileKind: TileKind;
  readonly fromTenpaiHint: boolean;
  readonly shanten: number;
  readonly ukeireRemainingCount: number;
  readonly keepValue: number;
  readonly safetyScore: number;
  readonly score: number;
}

export interface McrMeldEvaluation {
  readonly action: Action;
  readonly accept: boolean;
  readonly shantenBefore: number;
  readonly shantenAfter: number;
  readonly ukeireBefore: number;
  readonly ukeireAfter: number;
  readonly planBefore: McrHandPlan;
  readonly planAfter: McrHandPlan;
  readonly score: number;
}

const WIND_TO_KIND: Readonly<Record<Wind, TileKind>> = {
  east: WIND_KIND_START,
  south: WIND_KIND_START + 1,
  west: WIND_KIND_START + 2,
  north: WIND_KIND_START + 3,
};

export function windToTileKind(wind: Wind): TileKind {
  return WIND_TO_KIND[wind];
}

export function isDragonKind(kind: TileKind): boolean {
  return kind >= DRAGON_KIND_START && kind <= MAX_STANDARD_TILE_KIND;
}

export function isWindKind(kind: TileKind): boolean {
  return kind >= WIND_KIND_START && kind < DRAGON_KIND_START;
}

export function isHonorKind(kind: TileKind): boolean {
  return kind >= WIND_KIND_START && kind <= MAX_STANDARD_TILE_KIND;
}

export function getValueHonorFanValue(
  kind: TileKind,
  prevalentWind: Wind,
  seatWind: Wind,
): number {
  if (isDragonKind(kind)) {
    return 2;
  }
  if (!isWindKind(kind)) {
    return 0;
  }
  let fan = 0;
  if (kind === windToTileKind(prevalentWind)) fan += 2;
  if (kind === windToTileKind(seatWind)) fan += 2;
  return fan;
}

export function isValueHonorKind(
  kind: TileKind,
  prevalentWind: Wind,
  seatWind: Wind,
): boolean {
  return getValueHonorFanValue(kind, prevalentWind, seatWind) > 0;
}

export function isSimpleKind(kind: TileKind): boolean {
  if (kind < 0 || kind >= WIND_KIND_START) return false;
  const rank = (kind % 9) + 1;
  return rank >= 2 && rank <= 8;
}

export function isTerminalOrHonorKind(kind: TileKind): boolean {
  if (isHonorKind(kind)) return true;
  if (kind < 0 || kind >= WIND_KIND_START) return false;
  const rank = (kind % 9) + 1;
  return rank === 1 || rank === 9;
}

function getNumberedSuit(kind: TileKind): NumberedSuit | null {
  if (kind < 0 || kind >= WIND_KIND_START) return null;
  const suit = getTileSuit(kind);
  if (suit === 'wan' || suit === 'tiao' || suit === 'tong') {
    return suit;
  }
  return null;
}

function removeOneTile(hand: readonly TileId[], tileToRemove: TileId): TileId[] {
  const result: TileId[] = [];
  let removed = false;
  for (const tile of hand) {
    if (!removed && tile === tileToRemove) {
      removed = true;
      continue;
    }
    result.push(tile);
  }
  return result;
}

function removeTiles(hand: readonly TileId[], tilesToRemove: readonly TileId[]): TileId[] {
  let current = hand.slice();
  for (const tile of tilesToRemove) {
    current = removeOneTile(current, tile);
  }
  return current;
}

function normalizeMelds(
  melds: readonly (Meld | PublicMeldView)[],
): readonly Meld[] {
  return melds.map((m) => ({
    type: m.type,
    tiles: m.tiles ?? [],
    claimedTile: m.claimedTile,
    fromSeat: m.fromSeat,
    isConcealed: m.isConcealed,
  }));
}

/**
 * 统计各对手公开弃牌中各牌种出现次数（用于基础安全度/现物判断）。
 * 严格遵循信息隔离：仅读取公开 discards。
 */
function countOpponentDiscardKinds(view: PlayerView): number[] {
  const counts = new Array<number>(MAX_STANDARD_TILE_KIND + 1).fill(0);
  for (const player of view.players) {
    if (player.seat === view.viewerSeat) continue;
    for (const tile of player.discards) {
      const kind = tileIdToKind(tile);
      if (kind >= 0 && kind <= MAX_STANDARD_TILE_KIND) {
        counts[kind] += 1;
      }
    }
  }
  return counts;
}

/**
 * 评估国标手牌番路倾向与已锁定番数估算。
 */
export function analyzeMcrHandPlan(
  view: PlayerView,
  handOverride?: readonly TileId[],
  meldsOverride?: readonly (Meld | PublicMeldView)[],
): McrHandPlan {
  const viewer = view.players[view.viewerSeat];
  const hand = handOverride ?? viewer.hand ?? [];
  const melds = normalizeMelds(meldsOverride ?? viewer.melds);
  const minFan = resolveMinFan(view.config);
  const seatWind = viewer.wind;
  const prevalentWind = view.prevalentWind;

  const openMeldCount = melds.filter((m) => !m.isConcealed).length;
  const isConcealed = openMeldCount === 0;

  const suitCounts: Record<NumberedSuit, number> = { wan: 0, tiao: 0, tong: 0 };
  const meldSuits = new Set<NumberedSuit>();
  let meldHasHonor = false;
  let meldHasChi = false;
  let meldHasTerminalOrHonor = false;
  let meldHasPureSimpleMeld = false;
  let concealedKongCount = 0;
  let exposedKongCount = 0;

  const handKindCounts = new Array<number>(MAX_STANDARD_TILE_KIND + 1).fill(0);
  let honorCount = 0;
  let simpleCount = 0;
  let outsideFriendlyCount = 0;
  let totalTiles = 0;

  for (const tile of hand) {
    const kind = tileIdToKind(tile);
    if (kind < 0 || kind > MAX_STANDARD_TILE_KIND) continue;
    handKindCounts[kind] += 1;
    totalTiles += 1;

    const suit = getNumberedSuit(kind);
    if (suit) {
      suitCounts[suit] += 1;
      const rank = (kind % 9) + 1;
      if (rank >= 2 && rank <= 8) {
        simpleCount += 1;
      }
      if (rank <= 3 || rank >= 7) {
        outsideFriendlyCount += 1;
      }
    } else if (isHonorKind(kind)) {
      honorCount += 1;
      outsideFriendlyCount += 1;
    }
  }

  let valueHonorTriplets = 0;
  let dragonTriplets = 0;
  let valueHonorFanSum = 0;
  let meldTripletOrKongCount = 0;

  for (const meld of melds) {
    if (meld.type === 'chi') {
      meldHasChi = true;
    } else {
      meldTripletOrKongCount += 1;
      if (meld.type === 'concealed_kong') {
        concealedKongCount += 1;
      } else if (meld.type === 'exposed_kong' || meld.type === 'added_kong') {
        exposedKongCount += 1;
      }
    }

    // 统一按 3 张计入花色/比例统计，避免杠牌拉偏比例
    const sampleTiles = meld.tiles.slice(0, 3);
    let thisMeldHasTermOrHonor = false;
    for (const tile of sampleTiles) {
      const kind = tileIdToKind(tile);
      if (kind < 0 || kind > MAX_STANDARD_TILE_KIND) continue;
      totalTiles += 1;

      const suit = getNumberedSuit(kind);
      if (suit) {
        suitCounts[suit] += 1;
        meldSuits.add(suit);
        const rank = (kind % 9) + 1;
        if (rank >= 2 && rank <= 8) {
          simpleCount += 1;
        }
        if (rank === 1 || rank === 9) {
          thisMeldHasTermOrHonor = true;
        }
        if (rank <= 3 || rank >= 7) {
          outsideFriendlyCount += 1;
        }
      } else if (isHonorKind(kind)) {
        honorCount += 1;
        meldHasHonor = true;
        thisMeldHasTermOrHonor = true;
        outsideFriendlyCount += 1;
      }
    }

    if (thisMeldHasTermOrHonor) {
      meldHasTerminalOrHonor = true;
    } else if (sampleTiles.length > 0) {
      meldHasPureSimpleMeld = true;
    }

    if (meld.type !== 'chi' && meld.tiles.length > 0) {
      const firstKind = tileIdToKind(meld.tiles[0]);
      const vhFan = getValueHonorFanValue(firstKind, prevalentWind, seatWind);
      if (vhFan > 0) {
        valueHonorTriplets += 1;
        valueHonorFanSum += vhFan;
        if (isDragonKind(firstKind)) {
          dragonTriplets += 1;
        }
      }
    }
  }

  let pairCount = 0;
  let handTripletCount = 0;
  let handExactPairCount = 0;
  let valueHonorPairs = 0;

  for (let kind = 0; kind <= MAX_STANDARD_TILE_KIND; kind++) {
    const c = handKindCounts[kind];
    if (c < 2) continue;
    pairCount += Math.floor(c / 2);

    const vhFan = getValueHonorFanValue(kind, prevalentWind, seatWind);
    if (c >= 3) {
      handTripletCount += 1;
      if (vhFan > 0) {
        valueHonorTriplets += 1;
        valueHonorFanSum += vhFan;
        if (isDragonKind(kind)) {
          dragonTriplets += 1;
        }
      }
    } else if (c === 2) {
      handExactPairCount += 1;
      if (vhFan > 0) {
        valueHonorPairs += 1;
      }
    }
  }

  const tripletOrKongCount = meldTripletOrKongCount + handTripletCount;

  // 主花色
  let dominantSuit: NumberedSuit | null = null;
  let dominantSuitCount = 0;
  const suits: readonly NumberedSuit[] = ['wan', 'tiao', 'tong'];
  for (const suit of suits) {
    if (suitCounts[suit] > dominantSuitCount) {
      dominantSuitCount = suitCounts[suit];
      dominantSuit = suit;
    }
  }

  const denom = Math.max(1, totalTiles);

  // 1. 清一色 (24番)
  const fullFlushBlocked =
    dominantSuit === null ||
    meldHasHonor ||
    Array.from(meldSuits).some((s) => s !== dominantSuit);
  const fullFlushScore = fullFlushBlocked ? 0 : dominantSuitCount / denom;

  // 2. 混一色 (6番)
  const halfFlushBlocked =
    dominantSuit === null ||
    Array.from(meldSuits).some((s) => s !== dominantSuit);
  const halfFlushScore =
    halfFlushBlocked || honorCount === 0
      ? 0
      : (dominantSuitCount + honorCount) / denom;

  // 3. 七对 (24番)：必须完全无任何副露（含暗杠）
  let sevenPairsScore = 0;
  if (melds.length === 0) {
    if (pairCount >= 7) sevenPairsScore = 1.0;
    else if (pairCount === 6) sevenPairsScore = 0.95;
    else if (pairCount === 5) sevenPairsScore = 0.8;
    else if (pairCount === 4) sevenPairsScore = 0.58;
    else if (pairCount === 3) sevenPairsScore = 0.28;
  }

  // 4. 碰碰和 (6番)：不可有吃牌
  let allPungsScore = 0;
  if (!meldHasChi) {
    const pungPoints = tripletOrKongCount * 2 + handExactPairCount;
    if (pungPoints >= 8) allPungsScore = 0.98;
    else if (pungPoints >= 7) allPungsScore = 0.9;
    else if (pungPoints >= 6) allPungsScore = 0.8;
    else if (pungPoints >= 5) allPungsScore = 0.68;
    else if (pungPoints >= 4) allPungsScore = 0.52;
    else if (pungPoints >= 3) allPungsScore = 0.3;
  }

  // 5. 断幺 (2番)
  const allSimplesScore = meldHasTerminalOrHonor ? 0 : simpleCount / denom;

  // 6. 全带幺 (4番)
  const outsideHandScore = meldHasPureSimpleMeld ? 0 : outsideFriendlyCount / denom;

  // 估算当前已较确定可获得的番数（不含花牌）
  let estimatedSecuredFan = valueHonorFanSum;
  if (dragonTriplets >= 2) {
    // 双箭刻为 6 番，较两张独立箭刻(4番)多 2 番
    estimatedSecuredFan += 2;
  }
  if (dragonTriplets >= 3) {
    // 大三元 88 番
    estimatedSecuredFan = Math.max(estimatedSecuredFan, 88);
  }
  if (fullFlushScore >= 0.85) {
    estimatedSecuredFan += 24;
  } else if (halfFlushScore >= 0.85) {
    estimatedSecuredFan += 6;
  }
  if (sevenPairsScore >= 0.8) {
    estimatedSecuredFan = Math.max(estimatedSecuredFan, 24);
  }
  if (allPungsScore >= 0.78) {
    estimatedSecuredFan += 6;
  }
  if (allSimplesScore >= 0.92) {
    estimatedSecuredFan += 2;
  }
  if (outsideHandScore >= 0.88) {
    estimatedSecuredFan += 4;
  }
  if (isConcealed) {
    estimatedSecuredFan += 2; // 门前清
  }
  if (concealedKongCount >= 2) {
    estimatedSecuredFan += 6; // 双暗杠 6 番
  } else if (concealedKongCount === 1) {
    estimatedSecuredFan += 2; // 暗杠 2 番
  }
  estimatedSecuredFan += exposedKongCount; // 明杠 1 番

  // 是否有清晰的 8 番凑番路径
  const hasClearHighFanPath =
    minFan <= 0 ||
    estimatedSecuredFan >= minFan ||
    fullFlushScore >= 0.7 ||
    halfFlushScore >= 0.78 ||
    allPungsScore >= 0.68 ||
    valueHonorTriplets >= 2 ||
    (valueHonorTriplets >= 1 &&
      (valueHonorPairs >= 1 ||
        halfFlushScore >= 0.68 ||
        allPungsScore >= 0.52 ||
        outsideHandScore >= 0.72 ||
        concealedKongCount >= 1)) ||
    (allSimplesScore >= 0.85 && allPungsScore >= 0.52) ||
    outsideHandScore >= 0.82;

  // 确定主策略方向
  let primaryStrategy: McrStrategyType;
  if (minFan <= 0) {
    if (fullFlushScore >= 0.85) primaryStrategy = 'full_flush';
    else if (sevenPairsScore >= 0.8) primaryStrategy = 'seven_pairs';
    else primaryStrategy = 'speed';
  } else if (fullFlushScore >= 0.7) {
    primaryStrategy = 'full_flush';
  } else if (sevenPairsScore >= 0.58) {
    primaryStrategy = 'seven_pairs';
  } else if (halfFlushScore >= 0.78) {
    primaryStrategy = 'half_flush';
  } else if (allPungsScore >= 0.68) {
    primaryStrategy = 'all_pungs';
  } else if (valueHonorTriplets >= 1 || valueHonorPairs >= 2) {
    primaryStrategy = 'value_honors';
  } else if (outsideHandScore >= 0.8) {
    primaryStrategy = 'outside_hand';
  } else if (allSimplesScore >= 0.85) {
    primaryStrategy = 'all_simples';
  } else if (isConcealed) {
    primaryStrategy = 'concealed_build';
  } else {
    primaryStrategy = 'speed';
  }

  return {
    minFan,
    isConcealed,
    openMeldCount,
    dominantSuit,
    dominantSuitCount,
    honorCount,
    totalTiles,
    pairCount,
    tripletOrKongCount,
    valueHonorTriplets,
    valueHonorPairs,
    estimatedSecuredFan,
    fullFlushScore,
    halfFlushScore,
    allPungsScore,
    allSimplesScore,
    outsideHandScore,
    sevenPairsScore,
    primaryStrategy,
    hasClearHighFanPath,
  };
}

/**
 * 计算单张牌在国标手牌计划下的保留价值（分值越高越应保留，越低越应优先打出）。
 */
export function evaluateMcrTileKeepValue(
  hand: readonly TileId[],
  candidateTile: TileId,
  plan: McrHandPlan,
  view: PlayerView,
  visibleCounts: readonly number[],
): number {
  const info = getTileInfo(candidateTile);
  const viewer = view.players[view.viewerSeat];
  const prevalentWind = view.prevalentWind;
  const seatWind = viewer.wind;
  const isHighFanMode = plan.minFan >= 8;

  let sameKindCount = 0;
  const suitRankCounts = new Array<number>(10).fill(0);

  for (const tile of hand) {
    if (tile === candidateTile) continue;
    const other = getTileInfo(tile);
    if (other.kind === info.kind) {
      sameKindCount += 1;
    }
    if (!info.isHonor && !info.isFlower && other.suit === info.suit) {
      suitRankCounts[other.rank] += 1;
    }
  }

  let value = 0;

  // 1. 基础牌型价值
  const vhFan = getValueHonorFanValue(info.kind, prevalentWind, seatWind);
  if (info.isFlower) {
    value += 0;
  } else if (info.isHonor) {
    if (vhFan > 0) {
      // 箭牌 / 圈风 / 门风
      const remaining = Math.max(0, 4 - visibleCounts[info.kind]);
      if (sameKindCount >= 2) {
        value += isHighFanMode ? 88 + vhFan * 6 : 62;
      } else if (sameKindCount === 1) {
        value += isHighFanMode ? 52 + vhFan * 5 : 36;
      } else {
        // 孤张役牌：中前期且牌池剩余较多时略留，残局或见绝时果断打出
        value += isHighFanMode && remaining >= 2 && view.remainingWallCount > 36 ? 12 : 1;
      }
    } else {
      // 客风：孤张最优先打出
      if (sameKindCount >= 2) {
        value += 46;
      } else if (sameKindCount === 1) {
        value += 20;
      } else {
        value -= 16;
      }
    }
  } else {
    // 数牌：边张(1/9) < 次边张(2/8) < 中张(3..7)
    if (info.rank === 1 || info.rank === 9) {
      value += 5;
    } else if (info.rank === 2 || info.rank === 8) {
      value += 10;
    } else {
      value += 15;
    }

    if (sameKindCount === 1) value += 28;
    else if (sameKindCount === 2) value += 52;
    else if (sameKindCount >= 3) value += 68;

    const r = info.rank;
    const left1 = r >= 2 ? suitRankCounts[r - 1] : 0;
    const right1 = r <= 8 ? suitRankCounts[r + 1] : 0;
    const left2 = r >= 3 ? suitRankCounts[r - 2] : 0;
    const right2 = r <= 7 ? suitRankCounts[r + 2] : 0;

    if (left1 > 0) value += 20 + Math.min(2, left1 - 1) * 3;
    if (right1 > 0) value += 20 + Math.min(2, right1 - 1) * 3;
    if (left2 > 0) value += 11 + Math.min(2, left2 - 1) * 2;
    if (right2 > 0) value += 11 + Math.min(2, right2 - 1) * 2;

    if ((r === 1 && right1 > 0) || (r === 9 && left1 > 0)) {
      value -= 4;
    }
  }

  // 2. 番路策略加权
  const tileSuit = getNumberedSuit(info.kind);

  // 清一色路线
  if (plan.primaryStrategy === 'full_flush' || plan.fullFlushScore >= 0.65) {
    const strength = plan.fullFlushScore >= 0.78 ? 55 : 38;
    if (tileSuit === plan.dominantSuit) {
      value += strength;
    } else {
      value -= strength;
    }
  } else if (plan.primaryStrategy === 'half_flush' || plan.halfFlushScore >= 0.72) {
    // 混一色路线
    const strength = plan.halfFlushScore >= 0.82 ? 42 : 28;
    if (tileSuit === plan.dominantSuit || info.isHonor) {
      value += strength;
    } else {
      value -= strength;
    }
  }

  // 七对路线（≥ 4 对且无副露）
  if (plan.sevenPairsScore >= 0.58) {
    const strength = plan.sevenPairsScore >= 0.8 ? 85 : 58;
    if (sameKindCount === 1) {
      // 保留对子！
      value += strength;
    } else if (sameKindCount === 2) {
      // 3 张相同在七对中多余 1 张，略微鼓励打出 1 张留对子
      value -= 12;
    } else if (sameKindCount === 0) {
      // 孤张优先打出
      value -= 25;
    }
  }

  // 碰碰和路线
  if (plan.allPungsScore >= 0.62) {
    if (sameKindCount >= 1) {
      value += 32;
    } else {
      value -= 15;
    }
  }

  // 断幺路线
  if (plan.allSimplesScore >= 0.8 && isHighFanMode) {
    if (isTerminalOrHonorKind(info.kind)) {
      value -= 28;
    } else {
      value += 10;
    }
  }

  // 全带幺路线
  if (plan.outsideHandScore >= 0.75 && isHighFanMode) {
    if (!info.isHonor && !info.isFlower && info.rank >= 4 && info.rank <= 6) {
      value -= 28;
    } else if (isTerminalOrHonorKind(info.kind)) {
      value += 18;
    }
  }

  // 可见剩余张数微调
  if (info.kind <= MAX_STANDARD_TILE_KIND) {
    const remainingSelf = Math.max(0, 4 - visibleCounts[info.kind]);
    value += remainingSelf * 0.6;
  }

  return value;
}

/**
 * 评估单条 discardTenpaiHint 的综合价值：
 * 仅计入满足起胡门槛（meetsMinFan !== false）的待胡张，按 剩余张数 × 最高预估番数 排序。
 */
function scoreQualifyingTenpaiHint(
  hint: DiscardTenpaiHint,
  safetyScore: number,
): {
  readonly hasQualifyingWait: boolean;
  readonly totalQualifyingRemaining: number;
  readonly fanWeightedRemaining: number;
  readonly bestFan: number;
  readonly bothWaysBonus: number;
  readonly score: number;
} {
  let hasQualifyingWait = false;
  let totalQualifyingRemaining = 0;
  let fanWeightedRemaining = 0;
  let bestFan = 0;
  let bothWaysBonus = 0;

  for (const wait of hint.waits) {
    if (wait.meetsMinFan === false) {
      continue;
    }
    hasQualifyingWait = true;
    const maxFan = Math.max(wait.selfDrawFan ?? 0, wait.discardWinFan ?? 0);
    const effectiveFan = Math.max(1, maxFan);
    totalQualifyingRemaining += wait.remainingCount;
    fanWeightedRemaining += wait.remainingCount * effectiveFan;
    if (maxFan > bestFan) {
      bestFan = maxFan;
    }
    if (wait.discardWinMeetsMinFan !== false && wait.remainingCount > 0) {
      bothWaysBonus += wait.remainingCount;
    }
  }

  // 主指标：剩余张数 × 预估番数（达标待胡）
  const score =
    (totalQualifyingRemaining > 0 ? 1_000_000_000 : 0) +
    fanWeightedRemaining * 100_000 +
    totalQualifyingRemaining * 1_000 +
    bothWaysBonus * 100 +
    bestFan * 10 +
    safetyScore;

  return {
    hasQualifyingWait,
    totalQualifyingRemaining,
    fanWeightedRemaining,
    bestFan,
    bothWaysBonus,
    score,
  };
}

/**
 * 评估所有合法出牌候选，按推荐优先级降序排列（index 0 为最优出牌）。
 */
export function evaluateMcrDiscardCandidates(
  view: PlayerView,
  huEvaluator: HuEvaluator,
  discardActions?: readonly Extract<Action, { type: 'discard' }>[],
): McrDiscardEvaluation[] {
  const actions =
    discardActions ??
    view.legalActions.filter(
      (a): a is Extract<Action, { type: 'discard' }> => a.type === 'discard',
    );

  if (actions.length === 0) {
    return [];
  }

  const viewer = view.players[view.viewerSeat];
  const ownHand = viewer.hand;
  const oppDiscards = countOpponentDiscardKinds(view);
  const lateGameFactor = view.remainingWallCount <= 24 ? 3 : 1;

  // 1. 优先消费引擎注入的 discardTenpaiHints（达标听牌直接择优）
  if (view.discardTenpaiHints.length > 0) {
    const actionByTile = new Map<TileId, Extract<Action, { type: 'discard' }>>();
    for (const action of actions) {
      actionByTile.set(action.tile, action);
    }

    const hintEvaluations: McrDiscardEvaluation[] = [];
    for (const hint of view.discardTenpaiHints) {
      const matchedAction = actionByTile.get(hint.discardTile);
      if (!matchedAction) continue;

      const tileKind = tileIdToKind(hint.discardTile);
      const safetyScore =
        tileKind <= MAX_STANDARD_TILE_KIND
          ? oppDiscards[tileKind] * 4 * lateGameFactor
          : 0;
      const scored = scoreQualifyingTenpaiHint(hint, safetyScore);
      if (!scored.hasQualifyingWait || scored.totalQualifyingRemaining <= 0) {
        continue;
      }

      hintEvaluations.push({
        action: matchedAction,
        tile: matchedAction.tile,
        tileKind,
        fromTenpaiHint: true,
        shanten: 0,
        ukeireRemainingCount: scored.totalQualifyingRemaining,
        keepValue: 0,
        safetyScore,
        score: scored.score,
      });
    }

    if (hintEvaluations.length > 0) {
      hintEvaluations.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.tile - b.tile;
      });
      return hintEvaluations;
    }
  }

  if (ownHand === null) {
    return actions.map((action) => ({
      action,
      tile: action.tile,
      tileKind: tileIdToKind(action.tile),
      fromTenpaiHint: false,
      shanten: 99,
      ukeireRemainingCount: 0,
      keepValue: 0,
      safetyScore: 0,
      score: 0,
    }));
  }

  // 2. 非听牌（或听牌均未达起胡门槛）：结合向听数 + 有效进张 + 国标番路留牌 + 安全度综合打分
  const ownMelds = toOwnMelds(viewer.melds);
  const visibleCounts = countVisibleTileKinds(view);
  const plan = analyzeMcrHandPlan(view, ownHand, ownMelds);
  const shantenCache = new Map<TileKind, ShantenResult>();

  const shantenWeight = plan.minFan >= 8 ? 1_000 : 10_000;
  const keepWeight = plan.minFan >= 8 ? 5 : 1.5;

  const evaluations: McrDiscardEvaluation[] = actions.map((action) => {
    const tile = action.tile;
    const tileKind = tileIdToKind(tile);

    let shantenResult = shantenCache.get(tileKind);
    if (!shantenResult) {
      const remainingHand = removeOneTile(ownHand, tile);
      shantenResult = huEvaluator.computeShanten(remainingHand, ownMelds, null, false);
      shantenCache.set(tileKind, shantenResult);
    }

    const ukeireRemainingCount = countRemainingCopies(
      shantenResult.ukeireKinds,
      visibleCounts,
    );
    const keepValue = evaluateMcrTileKeepValue(
      ownHand,
      tile,
      plan,
      view,
      visibleCounts,
    );
    const safetyScore =
      tileKind <= MAX_STANDARD_TILE_KIND
        ? oppDiscards[tileKind] * 3 * lateGameFactor
        : 0;

    const score =
      -shantenResult.shanten * shantenWeight +
      ukeireRemainingCount * 18 +
      shantenResult.ukeireKinds.length * 4 -
      keepValue * keepWeight +
      safetyScore * 2;

    return {
      action,
      tile,
      tileKind,
      fromTenpaiHint: false,
      shanten: shantenResult.shanten,
      ukeireRemainingCount,
      keepValue,
      safetyScore,
      score,
    };
  });

  evaluations.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.tile - b.tile;
  });

  return evaluations;
}

/**
 * 选择国标最优弃牌动作（保证返回值严格属于 discardActions）。
 */
export function chooseMcrDiscard(
  view: PlayerView,
  huEvaluator: HuEvaluator,
  discardActions?: readonly Extract<Action, { type: 'discard' }>[],
): Extract<Action, { type: 'discard' }> | null {
  const ranked = evaluateMcrDiscardCandidates(view, huEvaluator, discardActions);
  return ranked.length > 0 ? ranked[0].action : null;
}

function getBestPostMeldOutcome(
  handAfterMeld: readonly TileId[],
  meldsAfterMeld: readonly Meld[],
  huEvaluator: HuEvaluator,
  visibleCounts: readonly number[],
): {
  readonly shanten: number;
  readonly ukeireRemaining: number;
  readonly ukeireKindCount: number;
  readonly bestRemainingHand: readonly TileId[];
} | null {
  if (handAfterMeld.length === 0) {
    return null;
  }

  let bestShanten = Number.POSITIVE_INFINITY;
  let bestUkeireRemaining = -1;
  let bestUkeireKindCount = -1;
  let bestRemainingHand: readonly TileId[] = handAfterMeld;
  const testedKinds = new Set<TileKind>();

  for (const discardTile of handAfterMeld) {
    const kind = tileIdToKind(discardTile);
    if (testedKinds.has(kind)) continue;
    testedKinds.add(kind);

    const remaining = removeOneTile(handAfterMeld, discardTile);
    const res = huEvaluator.computeShanten(remaining, meldsAfterMeld, null, false);
    const ukeireRemaining = countRemainingCopies(res.ukeireKinds, visibleCounts);

    if (
      res.shanten < bestShanten ||
      (res.shanten === bestShanten &&
        (ukeireRemaining > bestUkeireRemaining ||
          (ukeireRemaining === bestUkeireRemaining &&
            res.ukeireKinds.length > bestUkeireKindCount)))
    ) {
      bestShanten = res.shanten;
      bestUkeireRemaining = ukeireRemaining;
      bestUkeireKindCount = res.ukeireKinds.length;
      bestRemainingHand = remaining;
    }
  }

  return {
    shanten: bestShanten,
    ukeireRemaining: bestUkeireRemaining,
    ukeireKindCount: bestUkeireKindCount,
    bestRemainingHand,
  };
}

function getBestCurrentTurnShanten(
  view: PlayerView,
  huEvaluator: HuEvaluator,
  visibleCounts: readonly number[],
): { readonly shanten: number; readonly ukeireRemaining: number } {
  const viewer = view.players[view.viewerSeat];
  const ownHand = viewer.hand ?? [];
  const ownMelds = toOwnMelds(viewer.melds);

  if (ownHand.length === 0) {
    return { shanten: 99, ukeireRemaining: 0 };
  }

  const testedKinds = new Set<TileKind>();
  let bestShanten = Number.POSITIVE_INFINITY;
  let bestUkeire = -1;

  for (const tile of ownHand) {
    const kind = tileIdToKind(tile);
    if (testedKinds.has(kind)) continue;
    testedKinds.add(kind);

    const remaining = removeOneTile(ownHand, tile);
    const res = huEvaluator.computeShanten(remaining, ownMelds, null, false);
    const ukeire = countRemainingCopies(res.ukeireKinds, visibleCounts);
    if (res.shanten < bestShanten || (res.shanten === bestShanten && ukeire > bestUkeire)) {
      bestShanten = res.shanten;
      bestUkeire = ukeire;
    }
  }

  return {
    shanten: bestShanten === Number.POSITIVE_INFINITY ? 99 : bestShanten,
    ukeireRemaining: Math.max(0, bestUkeire),
  };
}

/**
 * 评估单个国标副露/杠动作是否值得接受，并给出综合评分（便于多吃法/碰吃对比择优）。
 */
export function shouldMcrMeld(
  view: PlayerView,
  action: Action,
  huEvaluator: HuEvaluator,
): McrMeldEvaluation {
  const viewer = view.players[view.viewerSeat];
  const ownHand = viewer.hand;
  const planBefore = analyzeMcrHandPlan(view);

  const rejectDefault = (shantenBefore = 99, shantenAfter = 99): McrMeldEvaluation => ({
    action,
    accept: false,
    shantenBefore,
    shantenAfter,
    ukeireBefore: 0,
    ukeireAfter: 0,
    planBefore,
    planAfter: planBefore,
    score: -1_000_000,
  });

  if (ownHand === null) {
    return rejectDefault();
  }

  const ownMelds = toOwnMelds(viewer.melds);
  const visibleCounts = countVisibleTileKinds(view);
  const minFan = planBefore.minFan;
  const prevalentWind = view.prevalentWind;
  const seatWind = viewer.wind;

  // 1. 响应吃 / 碰
  if (action.type === 'peng' || action.type === 'chi') {
    const before = huEvaluator.computeShanten(ownHand, ownMelds, null, false);
    const ukeireBefore = countRemainingCopies(before.ukeireKinds, visibleCounts);

    const meldTiles: readonly TileId[] = [
      action.targetTile,
      action.useTiles[0],
      action.useTiles[1],
    ];
    const newMeld: Meld = {
      type: action.type,
      tiles: meldTiles,
      claimedTile: action.targetTile,
      fromSeat: view.lastDiscard?.seat,
      isConcealed: false,
    };
    const handAfterMeld = removeTiles(ownHand, action.useTiles);
    const meldsAfter = [...ownMelds, newMeld];
    const after = getBestPostMeldOutcome(
      handAfterMeld,
      meldsAfter,
      huEvaluator,
      visibleCounts,
    );

    if (after === null) {
      return rejectDefault(before.shanten, 99);
    }

    const planAfter = analyzeMcrHandPlan(view, after.bestRemainingHand, meldsAfter);
    const shantenGain = before.shanten - after.shanten;
    const isDeadTenpaiWait =
      after.shanten === 0 && after.ukeireKindCount > 0 && after.ukeireRemaining === 0;

    if (isDeadTenpaiWait) {
      return {
        action,
        accept: false,
        shantenBefore: before.shanten,
        shantenAfter: after.shanten,
        ukeireBefore,
        ukeireAfter: after.ukeireRemaining,
        planBefore,
        planAfter,
        score: -1_000_000,
      };
    }

    const targetKind = tileIdToKind(action.targetTile);
    const targetSuit = getNumberedSuit(targetKind);
    const valueHonorFan =
      action.type === 'peng'
        ? getValueHonorFanValue(targetKind, prevalentWind, seatWind)
        : 0;
    const isValueHonorPeng = valueHonorFan > 0;
    const advancesFullFlush =
      planAfter.fullFlushScore >= 0.7 && targetSuit === planAfter.dominantSuit;
    const advancesHalfFlush =
      planAfter.halfFlushScore >= 0.78 &&
      (targetSuit === planAfter.dominantSuit || isHonorKind(targetKind));
    const advancesAllPungs =
      action.type === 'peng' && planAfter.allPungsScore >= 0.65;
    const advancesOutsideHand =
      planAfter.outsideHandScore >= 0.8 &&
      meldTiles.some((t) => isTerminalOrHonorKind(tileIdToKind(t)));

    let accept = false;

    if (minFan <= 0) {
      // 0 番教学模式：显著降向听即可果断吃/碰（除非明显拆毁 5 对七对或高浓度清一色）
      const breaksSevenPairs = planBefore.sevenPairsScore >= 0.8 && !advancesFullFlush;
      const breaksFullFlush =
        planBefore.fullFlushScore >= 0.85 && targetSuit !== planBefore.dominantSuit;
      accept = shantenGain > 0 && !breaksSevenPairs && !breaksFullFlush;
    } else if (planBefore.isConcealed) {
      // 8 番模式且当前门清：克制无脑吃碰！
      // 若手牌已形成 5 对以上七对，非清一色不轻易破坏门清
      if (planBefore.sevenPairsScore >= 0.8 && !advancesFullFlush) {
        accept = false;
      } else if (isValueHonorPeng) {
        // 碰箭牌 / 圈风 / 门风：直接锁定 2~4 番，降向听或双风/第二组役牌时果断碰
        accept =
          shantenGain > 0 ||
          (shantenGain === 0 &&
            (valueHonorFan >= 4 || planAfter.valueHonorTriplets >= 2 || after.shanten <= 1));
      } else if (advancesFullFlush || advancesHalfFlush || advancesAllPungs || advancesOutsideHand) {
        // 明确推进清一色 / 混一色 / 碰碰和 / 全带幺高番路径
        accept = shantenGain > 0 || (advancesFullFlush && shantenGain === 0 && after.shanten <= 1);
      } else if (planAfter.estimatedSecuredFan >= minFan && shantenGain > 0) {
        // 副露后仍已锁定达标番数（例如手里已有双箭刻或暗杠等）
        accept = true;
      } else {
        // 普通散牌吃/碰会破坏门前清/不求人且缺乏高番路径 -> 克制选择过
        accept = false;
      }
    } else {
      // 8 番模式且已有明副露：避免破坏已有清一色/碰碰和路线，推进向听或役牌碰时果断副露
      const breaksFullFlush =
        planBefore.fullFlushScore >= 0.78 && targetSuit !== planBefore.dominantSuit;
      const breaksAllPungs =
        action.type === 'chi' && planBefore.allPungsScore >= 0.72;

      if (breaksFullFlush || breaksAllPungs) {
        accept = false;
      } else if (isValueHonorPeng) {
        accept = shantenGain >= 0;
      } else {
        accept = shantenGain > 0;
      }
    }

    const score =
      (accept ? 100_000 : -100_000) +
      shantenGain * 10_000 +
      valueHonorFan * 1_500 +
      planAfter.estimatedSecuredFan * 300 +
      (advancesFullFlush ? 4_000 : 0) +
      (advancesHalfFlush ? 1_500 : 0) +
      (advancesAllPungs ? 1_200 : 0) +
      (action.type === 'peng' ? 200 : 0) +
      after.ukeireRemaining * 40;

    return {
      action,
      accept,
      shantenBefore: before.shanten,
      shantenAfter: after.shanten,
      ukeireBefore,
      ukeireAfter: after.ukeireRemaining,
      planBefore,
      planAfter,
      score,
    };
  }

  // 2. 响应点杠 (exposed_kong)
  if (action.type === 'exposed_kong') {
    const before = huEvaluator.computeShanten(ownHand, ownMelds, null, false);
    const ukeireBefore = countRemainingCopies(before.ukeireKinds, visibleCounts);

    const newMeld: Meld = {
      type: 'exposed_kong',
      tiles: [action.targetTile, ...action.useTiles],
      claimedTile: action.targetTile,
      fromSeat: view.lastDiscard?.seat,
      isConcealed: false,
    };
    const handAfterKong = removeTiles(ownHand, action.useTiles);
    const meldsAfter = [...ownMelds, newMeld];
    const after = huEvaluator.computeShanten(handAfterKong, meldsAfter, null, false);
    const ukeireAfter = countRemainingCopies(after.ukeireKinds, visibleCounts);
    const planAfter = analyzeMcrHandPlan(view, handAfterKong, meldsAfter);

    const keepsTenpai =
      before.shanten !== 0 ||
      (after.shanten === 0 && (ukeireAfter > 0 || ukeireBefore === 0));
    const nonWorsening = after.shanten <= before.shanten && keepsTenpai;

    const targetKind = tileIdToKind(action.targetTile);
    const targetSuit = getNumberedSuit(targetKind);
    const valueHonorFan = getValueHonorFanValue(targetKind, prevalentWind, seatWind);

    let accept = false;
    if (nonWorsening && view.remainingWallCount > 0) {
      if (minFan <= 0) {
        accept = planBefore.sevenPairsScore < 0.8;
      } else if (planBefore.isConcealed) {
        // 8 番门清点杠：仅在役牌杠或高番路径清晰时开明杠，否则留门清
        accept =
          valueHonorFan > 0 ||
          planAfter.hasClearHighFanPath ||
          (planAfter.fullFlushScore >= 0.7 && targetSuit === planAfter.dominantSuit);
      } else {
        const breaksFullFlush =
          planBefore.fullFlushScore >= 0.78 && targetSuit !== planBefore.dominantSuit;
        accept = !breaksFullFlush;
      }
    }

    const score =
      (accept ? 100_000 : -100_000) +
      (before.shanten - after.shanten) * 10_000 +
      valueHonorFan * 1_600 +
      planAfter.estimatedSecuredFan * 300 +
      500 +
      ukeireAfter * 40;

    return {
      action,
      accept,
      shantenBefore: before.shanten,
      shantenAfter: after.shanten,
      ukeireBefore,
      ukeireAfter,
      planBefore,
      planAfter,
      score,
    };
  }

  // 3. 行牌暗杠 (concealed_kong) — 不破坏门前清且直接 +2 番（双暗杠 +6 番）
  if (action.type === 'concealed_kong') {
    const before = getBestCurrentTurnShanten(view, huEvaluator, visibleCounts);
    const newMeld: Meld = {
      type: 'concealed_kong',
      tiles: action.tiles,
      isConcealed: true,
    };
    const handAfterKong = removeTiles(ownHand, action.tiles);
    const meldsAfter = [...ownMelds, newMeld];
    const after = huEvaluator.computeShanten(handAfterKong, meldsAfter, null, false);
    const ukeireAfter = countRemainingCopies(after.ukeireKinds, visibleCounts);
    const planAfter = analyzeMcrHandPlan(view, handAfterKong, meldsAfter);

    const keepsTenpai =
      before.shanten !== 0 ||
      (after.shanten === 0 && (ukeireAfter > 0 || before.ukeireRemaining === 0));
    const breaksSevenPairs = planBefore.sevenPairsScore >= 0.58;
    const accept =
      view.remainingWallCount > 0 &&
      !breaksSevenPairs &&
      after.shanten <= before.shanten &&
      keepsTenpai;

    const score =
      (accept ? 100_000 : -100_000) +
      (before.shanten - after.shanten) * 10_000 +
      planAfter.estimatedSecuredFan * 300 +
      800 +
      ukeireAfter * 40;

    return {
      action,
      accept,
      shantenBefore: before.shanten,
      shantenAfter: after.shanten,
      ukeireBefore: before.ukeireRemaining,
      ukeireAfter,
      planBefore,
      planAfter,
      score,
    };
  }

  // 4. 行牌补杠 (added_kong)
  if (action.type === 'added_kong') {
    const before = getBestCurrentTurnShanten(view, huEvaluator, visibleCounts);
    const targetKind = tileIdToKind(action.tile);
    const meldsAfter = ownMelds.map((m) =>
      m.type === 'peng' && m.tiles.length > 0 && tileIdToKind(m.tiles[0]) === targetKind
        ? {
            ...m,
            type: 'added_kong' as const,
            tiles: [...m.tiles, action.tile],
            claimedTile: action.tile,
            originalPengFromSeat: m.fromSeat,
            fromSeat: undefined,
          }
        : m,
    );
    const handAfterKong = removeOneTile(ownHand, action.tile);
    const after = huEvaluator.computeShanten(handAfterKong, meldsAfter, null, false);
    const ukeireAfter = countRemainingCopies(after.ukeireKinds, visibleCounts);
    const planAfter = analyzeMcrHandPlan(view, handAfterKong, meldsAfter);

    const keepsTenpai =
      before.shanten !== 0 ||
      (after.shanten === 0 && (ukeireAfter > 0 || before.ukeireRemaining === 0));
    const accept =
      view.remainingWallCount > 0 &&
      after.shanten <= before.shanten &&
      keepsTenpai;

    const score =
      (accept ? 100_000 : -100_000) +
      (before.shanten - after.shanten) * 10_000 +
      planAfter.estimatedSecuredFan * 300 +
      300 +
      ukeireAfter * 40;

    return {
      action,
      accept,
      shantenBefore: before.shanten,
      shantenAfter: after.shanten,
      ukeireBefore: before.ukeireRemaining,
      ukeireAfter,
      planBefore,
      planAfter,
      score,
    };
  }

  return rejectDefault();
}

/**
 * 响应阶段（awaiting_claim / awaiting_rob_kong）综合决策：
 * 优先 hu；其次在 exposed_kong / peng / chi 中选择综合得分最高的已接受副露；否则 pass。
 */
export function chooseMcrResponse(
  view: PlayerView,
  huEvaluator: HuEvaluator,
): Action {
  const { legalActions } = view;
  const huAction = legalActions.find((a) => a.type === 'hu');
  if (huAction) {
    return huAction;
  }

  const meldCandidates = legalActions.filter(
    (a) => a.type === 'exposed_kong' || a.type === 'peng' || a.type === 'chi',
  );

  let bestEval: McrMeldEvaluation | null = null;
  for (const candidate of meldCandidates) {
    const evaluation = shouldMcrMeld(view, candidate, huEvaluator);
    if (!evaluation.accept) {
      continue;
    }
    if (!bestEval || evaluation.score > bestEval.score) {
      bestEval = evaluation;
    }
  }

  if (bestEval) {
    return bestEval.action;
  }

  const passAction = legalActions.find((a) => a.type === 'pass');
  return passAction ?? legalActions[0];
}
