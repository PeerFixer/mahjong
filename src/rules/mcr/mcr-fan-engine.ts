import { createMcrHuEvaluator, decomposeMcrHand } from '../../algo';
import type { ConcealedMeldGroup, HandDecomposition } from '../../algo/types';
import { getTileRank, getTileSuit, tileIdToKind } from '../../core';
import type { Meld, TileId, TileKind } from '../../core';
import type { WinContext } from '../types';
import { MCR_FAN_MAP } from './fan-catalog';
import { detectRawFans } from './fan-detectors';
import type {
  EvaluatedHand,
  FanId,
  FanMatch,
  McrFanEngineOptions,
  McrFanResult,
  ResolvedMeld,
  WaitShape,
} from './types';

const MCR_TENPAI_CONFIG = {
  includeHonors: true,
  enableHun: false,
  enableFourHunWin: false,
} as const;

const DEFAULT_MCR_EVALUATOR = createMcrHuEvaluator();

function resolveTableMeld(meld: Meld): ResolvedMeld {
  const tileKinds = meld.tiles.map((id) => tileIdToKind(id)).sort((a, b) => a - b);
  const baseKind = tileKinds[0];
  const suit = getTileSuit(baseKind);
  const rank = getTileRank(baseKind);

  if (meld.type === 'chi') {
    return {
      kind: 'chow',
      baseKind,
      tileKinds,
      suit,
      rank,
      isConcealed: false,
      isMelded: true,
      isKong: false,
      isMeldedKong: false,
      isConcealedKong: false,
    };
  }

  if (meld.type === 'peng') {
    return {
      kind: 'pung',
      baseKind,
      tileKinds,
      suit,
      rank,
      isConcealed: false,
      isMelded: true,
      isKong: false,
      isMeldedKong: false,
      isConcealedKong: false,
    };
  }

  const isConcealedKong = meld.type === 'concealed_kong';
  return {
    kind: 'kong',
    baseKind,
    tileKinds,
    suit,
    rank,
    isConcealed: isConcealedKong,
    isMelded: !isConcealedKong,
    isKong: true,
    isMeldedKong: !isConcealedKong,
    isConcealedKong,
  };
}

function resolveConcealedGroup(
  group: ConcealedMeldGroup,
  isCompletedByDiscard: boolean,
): ResolvedMeld {
  const baseKind = group.baseKind;
  const suit = getTileSuit(baseKind);
  const rank = getTileRank(baseKind);

  if (group.kind === 'seq') {
    return {
      kind: 'chow',
      baseKind,
      tileKinds: group.tileKinds,
      suit,
      rank,
      isConcealed: true,
      isMelded: false,
      isKong: false,
      isMeldedKong: false,
      isConcealedKong: false,
    };
  }

  return {
    kind: 'pung',
    baseKind,
    tileKinds: group.tileKinds,
    suit,
    rank,
    // 点炮/抢杠归属暗刻时，该刻子在算番时视为明刻（不计暗刻），但不算明副露
    isConcealed: !isCompletedByDiscard,
    isMelded: false,
    isKong: false,
    isMeldedKong: false,
    isConcealedKong: false,
  };
}

function getChowWaitShape(group: ConcealedMeldGroup, winKind: TileKind): WaitShape {
  const [a, b, c] = group.tileKinds;
  if (winKind === b) return 'closed_wait';
  const startRank = getTileRank(a);
  if (startRank === 1 && winKind === c) return 'edge_wait';
  if (startRank === 7 && winKind === a) return 'edge_wait';
  return 'none';
}

function computeTileCounts(
  hand: readonly TileId[],
  melds: readonly Meld[],
): {
  allTileKinds: TileKind[];
  nonKongKindCounts: number[];
  totalKindCounts: number[];
} {
  const allTileKinds: TileKind[] = [];
  const nonKongKindCounts = new Array<number>(34).fill(0);
  const totalKindCounts = new Array<number>(34).fill(0);

  for (const id of hand) {
    const k = tileIdToKind(id);
    if (k <= 33) {
      allTileKinds.push(k);
      nonKongKindCounts[k]++;
      totalKindCounts[k]++;
    }
  }

  for (const m of melds) {
    const isKong =
      m.type === 'exposed_kong' || m.type === 'added_kong' || m.type === 'concealed_kong';
    for (const id of m.tiles) {
      const k = tileIdToKind(id);
      if (k <= 33) {
        allTileKinds.push(k);
        totalKindCounts[k]++;
        if (!isKong) {
          nonKongKindCounts[k]++;
        }
      }
    }
  }

  return { allTileKinds, nonKongKindCounts, totalKindCounts };
}

function removeOneWinTile(hand: readonly TileId[], winTile: TileId): TileId[] {
  const idx = hand.indexOf(winTile);
  if (idx !== -1) {
    return [...hand.slice(0, idx), ...hand.slice(idx + 1)];
  }
  // 兼容：若 winTile 与手牌同 kind 但不同 copyId，移除第一张同 kind 牌
  const winKind = tileIdToKind(winTile);
  const kindIdx = hand.findIndex((id) => tileIdToKind(id) === winKind);
  if (kindIdx !== -1) {
    return [...hand.slice(0, kindIdx), ...hand.slice(kindIdx + 1)];
  }
  return [...hand];
}

/**
 * 将单个 HandDecomposition 展开为所有合法的 winTile 归属角色候选（EvaluatedHand）。
 */
function expandWinTileRoles(
  decomp: HandDecomposition,
  ctx: WinContext,
  tableMelds: readonly ResolvedMeld[],
  countsData: {
    allTileKinds: TileKind[];
    nonKongKindCounts: number[];
    totalKindCounts: number[];
  },
  isSingleStructuralWait: boolean,
): EvaluatedHand[] {
  const winKind = tileIdToKind(ctx.winTile);
  const isDiscardWin = ctx.winType !== 'self_draw';

  if (decomp.pattern === 'standard_3n2') {
    const candidates: EvaluatedHand[] = [];
    const { concealedMelds, pairKind } = decomp;

    // 优先展开顺子归属（使 1233 胡 3 / 7789 胡 7 在同分时自然归为边张），再展开刻子与将牌
    for (let i = 0; i < concealedMelds.length; i++) {
      const group = concealedMelds[i];
      if (group.kind !== 'seq' || !group.tileKinds.includes(winKind)) continue;
      const resolvedConcealed = concealedMelds.map((g) => resolveConcealedGroup(g, false));
      const waitShape = isSingleStructuralWait ? getChowWaitShape(group, winKind) : 'none';
      candidates.push({
        pattern: 'standard_3n2',
        melds: [...tableMelds, ...resolvedConcealed],
        pairKind,
        sevenPairKinds: null,
        knittedKinds: null,
        ...countsData,
        waitShape,
        isSingleStructuralWait,
      });
    }

    for (let i = 0; i < concealedMelds.length; i++) {
      const group = concealedMelds[i];
      if (group.kind !== 'triplet' || group.baseKind !== winKind) continue;
      const resolvedConcealed = concealedMelds.map((g, idx) =>
        resolveConcealedGroup(g, isDiscardWin && idx === i),
      );
      candidates.push({
        pattern: 'standard_3n2',
        melds: [...tableMelds, ...resolvedConcealed],
        pairKind,
        sevenPairKinds: null,
        knittedKinds: null,
        ...countsData,
        waitShape: 'none',
        isSingleStructuralWait,
      });
    }

    if (pairKind === winKind) {
      const resolvedConcealed = concealedMelds.map((g) => resolveConcealedGroup(g, false));
      candidates.push({
        pattern: 'standard_3n2',
        melds: [...tableMelds, ...resolvedConcealed],
        pairKind,
        sevenPairKinds: null,
        knittedKinds: null,
        ...countsData,
        waitShape: isSingleStructuralWait ? 'single_wait' : 'none',
        isSingleStructuralWait,
      });
    }

    // 兜底：若 winTile 不在任何暗面子/将牌中（异常合成输入），保留无角色展开
    if (candidates.length === 0) {
      const resolvedConcealed = concealedMelds.map((g) => resolveConcealedGroup(g, false));
      candidates.push({
        pattern: 'standard_3n2',
        melds: [...tableMelds, ...resolvedConcealed],
        pairKind,
        sevenPairKinds: null,
        knittedKinds: null,
        ...countsData,
        waitShape: 'none',
        isSingleStructuralWait,
      });
    }

    return candidates;
  }

  if (decomp.pattern === 'knitted_straight') {
    const candidates: EvaluatedHand[] = [];
    const { knittedKinds, extraConcealedMeld, pairKind } = decomp;

    // 1. winTile 归属额外暗面子
    if (extraConcealedMeld !== null && extraConcealedMeld.tileKinds.includes(winKind)) {
      const isTripletDiscard = extraConcealedMeld.kind === 'triplet' && isDiscardWin;
      const resolvedExtra = resolveConcealedGroup(extraConcealedMeld, isTripletDiscard);
      const waitShape =
        isSingleStructuralWait && extraConcealedMeld.kind === 'seq'
          ? getChowWaitShape(extraConcealedMeld, winKind)
          : 'none';
      candidates.push({
        pattern: 'knitted_straight',
        melds: [...tableMelds, resolvedExtra],
        pairKind,
        sevenPairKinds: null,
        knittedKinds,
        ...countsData,
        waitShape,
        isSingleStructuralWait,
      });
    }

    // 2. winTile 归属将牌
    if (pairKind === winKind) {
      const melds =
        extraConcealedMeld !== null
          ? [...tableMelds, resolveConcealedGroup(extraConcealedMeld, false)]
          : [...tableMelds];
      candidates.push({
        pattern: 'knitted_straight',
        melds,
        pairKind,
        sevenPairKinds: null,
        knittedKinds,
        ...countsData,
        waitShape: isSingleStructuralWait ? 'single_wait' : 'none',
        isSingleStructuralWait,
      });
    }

    // 3. winTile 归属 9 张组合龙之一
    if (knittedKinds.includes(winKind) || candidates.length === 0) {
      const melds =
        extraConcealedMeld !== null
          ? [...tableMelds, resolveConcealedGroup(extraConcealedMeld, false)]
          : [...tableMelds];
      candidates.push({
        pattern: 'knitted_straight',
        melds,
        pairKind,
        sevenPairKinds: null,
        knittedKinds,
        ...countsData,
        waitShape: 'none',
        isSingleStructuralWait,
      });
    }

    return candidates;
  }

  // seven_pairs / thirteen_orphans / seven_stars_knitted / all_unmatched
  return [
    {
      pattern: decomp.pattern,
      melds: [],
      pairKind:
        decomp.pattern === 'thirteen_orphans' ? decomp.pairKind : null,
      sevenPairKinds:
        decomp.pattern === 'seven_pairs' ? decomp.pairKinds : null,
      knittedKinds: null,
      ...countsData,
      waitShape: 'none',
      isSingleStructuralWait,
    },
  ];
}

function applyExclusionsAndScore(rawFans: Map<FanId, number>): {
  baseFan: number;
  baseFans: FanMatch[];
} {
  // 1. 收集全部被直接排除的番种
  const excluded = new Set<FanId>();
  for (const fanId of rawFans.keys()) {
    const def = MCR_FAN_MAP[fanId];
    for (const ex of def.excludes) {
      excluded.add(ex);
    }
  }

  // 2. 剪枝
  const kept: FanMatch[] = [];
  let baseFan = 0;
  for (const [fanId, count] of rawFans.entries()) {
    if (excluded.has(fanId)) continue;
    const def = MCR_FAN_MAP[fanId];
    const totalFan = def.fan * count;
    kept.push({
      id: def.id,
      index: def.index,
      name: def.name,
      unitFan: def.fan,
      count,
      totalFan,
    });
    baseFan += totalFan;
  }

  // 3. 无番和兜底（8 番）
  if (baseFan === 0) {
    const chicken = MCR_FAN_MAP.chicken_hand;
    kept.push({
      id: chicken.id,
      index: chicken.index,
      name: chicken.name,
      unitFan: chicken.fan,
      count: 1,
      totalFan: chicken.fan,
    });
    baseFan = chicken.fan;
  }

  // 4. 按番值降序排序，同番按官方编号升序
  kept.sort((a, b) => b.totalFan - a.totalFan || b.unitFan - a.unitFan || a.index - b.index);

  return { baseFan, baseFans: kept };
}

/**
 * 国标麻将（1998 版）81 番算番引擎主入口：
 * - 全拆解遍历 + winTile 归属展开 + 81 番检测 + 套算一次 + 不重复排除 + 无番和兜底 + 就高不就低择优
 * - 返回不含花牌的 baseFan、flowerFan 与最终 totalFan = baseFan + flowerFan
 */
export function evaluateMcrWin(
  ctx: WinContext,
  options?: McrFanEngineOptions,
): McrFanResult {
  const decomposeHand = options?.decomposeHand ?? decomposeMcrHand;
  const huEvaluator = options?.huEvaluator ?? DEFAULT_MCR_EVALUATOR;

  const decompositions = decomposeHand(ctx.hand, ctx.melds);
  if (decompositions.length === 0) {
    return {
      isValid: false,
      baseFan: 0,
      flowerFan: 0,
      totalFan: 0,
      baseFans: [],
      fans: [],
      chosenPattern: null,
    };
  }

  // 计算牌型级听牌数（按 SPEC_V3.md §3.7，用于边张/坎张/单钓将单听判定）
  const hand13 = removeOneWinTile(ctx.hand, ctx.winTile);
  const structuralWaits = huEvaluator.findTenpaiWaits(
    hand13,
    ctx.melds,
    MCR_TENPAI_CONFIG,
    null,
  );
  const isSingleStructuralWait = structuralWaits.length === 1;

  const tableMelds = ctx.melds.map(resolveTableMeld);
  const countsData = computeTileCounts(ctx.hand, ctx.melds);

  let bestBaseFan = -1;
  let bestBaseFans: FanMatch[] = [];
  let bestPattern: HandDecomposition['pattern'] | null = null;

  for (const decomp of decompositions) {
    const roles = expandWinTileRoles(
      decomp,
      ctx,
      tableMelds,
      countsData,
      isSingleStructuralWait,
    );

    for (const evaluatedHand of roles) {
      const rawFans = detectRawFans(evaluatedHand, ctx);
      const { baseFan, baseFans } = applyExclusionsAndScore(rawFans);
      if (baseFan > bestBaseFan) {
        bestBaseFan = baseFan;
        bestBaseFans = baseFans;
        bestPattern = decomp.pattern;
      }
    }
  }

  const flowerFan = Math.max(0, ctx.flowerCount);
  const fans: FanMatch[] = [...bestBaseFans];
  if (flowerFan > 0) {
    const flowerDef = MCR_FAN_MAP.flower_tiles;
    fans.push({
      id: flowerDef.id,
      index: flowerDef.index,
      name: flowerDef.name,
      unitFan: flowerDef.fan,
      count: flowerFan,
      totalFan: flowerFan,
    });
    fans.sort((a, b) => b.totalFan - a.totalFan || b.unitFan - a.unitFan || a.index - b.index);
  }

  return {
    isValid: true,
    baseFan: bestBaseFan,
    flowerFan,
    totalFan: bestBaseFan + flowerFan,
    baseFans: bestBaseFans,
    fans,
    chosenPattern: bestPattern,
  };
}
