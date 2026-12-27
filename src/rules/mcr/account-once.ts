import { getTileRank, getTileSuit } from '../../core';
import type { TileKind } from '../../core';
import { MCR_FAN_MAP } from './fan-catalog';
import type { FanId, ResolvedMeld } from './types';

export interface ComboFanCount {
  readonly id: FanId;
  readonly count: number;
}

type TwoChowFanId =
  | 'pure_double_chow'
  | 'mixed_double_chow'
  | 'short_straight'
  | 'two_terminal_chows';

interface ChowEdge {
  readonly u: number;
  readonly v: number;
  readonly type: TwoChowFanId;
}

function getTwoChowRelation(a: ResolvedMeld, b: ResolvedMeld): TwoChowFanId | null {
  if (a.suit === b.suit) {
    if (a.rank === b.rank) return 'pure_double_chow';
    if (Math.abs(a.rank - b.rank) === 3) return 'short_straight';
    if ((a.rank === 1 && b.rank === 7) || (a.rank === 7 && b.rank === 1)) {
      return 'two_terminal_chows';
    }
    return null;
  }
  if (a.rank === b.rank) return 'mixed_double_chow';
  return null;
}

function detectThreeChowFan(
  a: ResolvedMeld,
  b: ResolvedMeld,
  c: ResolvedMeld,
): FanId | null {
  const sameSuit = a.suit === b.suit && b.suit === c.suit;
  const distinctSuits = a.suit !== b.suit && b.suit !== c.suit && a.suit !== c.suit;
  const ranks = [a.rank, b.rank, c.rank].sort((x, y) => x - y);

  if (sameSuit) {
    if (ranks[0] === ranks[1] && ranks[1] === ranks[2]) {
      return 'pure_triple_chow'; // 一色三同顺 24
    }
    if (ranks[0] === 1 && ranks[1] === 4 && ranks[2] === 7) {
      return 'pure_straight'; // 清龙 16
    }
    const d1 = ranks[1] - ranks[0];
    const d2 = ranks[2] - ranks[1];
    if ((d1 === 1 && d2 === 1) || (d1 === 2 && d2 === 2)) {
      return 'pure_shifted_chows'; // 一色三步高 16
    }
    return null;
  }

  if (distinctSuits) {
    if (ranks[0] === 1 && ranks[1] === 4 && ranks[2] === 7) {
      return 'mixed_straight'; // 花龙 8
    }
    if (ranks[0] === ranks[1] && ranks[1] === ranks[2]) {
      return 'mixed_triple_chow'; // 三色三同顺 8
    }
    if (ranks[1] - ranks[0] === 1 && ranks[2] - ranks[1] === 1) {
      return 'mixed_shifted_chows'; // 三色三步高 6
    }
  }

  return null;
}

function detectFourChowFan(
  chows: readonly ResolvedMeld[],
  pairKind: TileKind | null,
): FanId | null {
  if (chows.length !== 4) return null;

  const allSameSuit = chows.every((c) => c.suit === chows[0].suit);
  const ranks = chows.map((c) => c.rank).sort((x, y) => x - y);

  if (allSameSuit) {
    // 一色双龙会 64: 123, 123, 789, 789 + 同花色 5 作将
    if (
      ranks[0] === 1 &&
      ranks[1] === 1 &&
      ranks[2] === 7 &&
      ranks[3] === 7 &&
      pairKind !== null &&
      getTileSuit(pairKind) === chows[0].suit &&
      getTileRank(pairKind) === 5
    ) {
      return 'pure_terminal_chows';
    }

    // 一色四同顺 48
    if (ranks[0] === ranks[3]) {
      return 'quadruple_chow';
    }

    // 一色四步高 32 (步长 1 或 2)
    const d1 = ranks[1] - ranks[0];
    const d2 = ranks[2] - ranks[1];
    const d3 = ranks[3] - ranks[2];
    if ((d1 === 1 && d2 === 1 && d3 === 1) || (d1 === 2 && d2 === 2 && d3 === 2)) {
      return 'four_pure_shifted_chows';
    }
  }

  // 三色双龙会 16: 两种花色各一 123/789，第三种花色 5 作将
  if (pairKind !== null) {
    const pairSuit = getTileSuit(pairKind);
    const pairRank = getTileRank(pairKind);
    if (
      (pairSuit === 'wan' || pairSuit === 'tiao' || pairSuit === 'tong') &&
      pairRank === 5
    ) {
      const otherSuits = (['wan', 'tiao', 'tong'] as const).filter((s) => s !== pairSuit);
      const s0 = chows.filter((c) => c.suit === otherSuits[0]).map((c) => c.rank).sort((x, y) => x - y);
      const s1 = chows.filter((c) => c.suit === otherSuits[1]).map((c) => c.rank).sort((x, y) => x - y);
      if (
        s0.length === 2 &&
        s1.length === 2 &&
        s0[0] === 1 &&
        s0[1] === 7 &&
        s1[0] === 1 &&
        s1[1] === 7
      ) {
        return 'three_suited_terminal_chows';
      }
    }
  }

  return null;
}

/**
 * 检查 2-顺子边子集是否严格满足国标 1998：
 * 1. 不得相同：同一顶点不能连接两条同类型关系边
 * 2. 套算一次：每个顶点度数 <= 2 且无环（森林结构，每条新增边引入至少一个未组合节点）
 */
function isValidTwoChowSubset(n: number, edges: readonly ChowEdge[]): boolean {
  const degree = new Array<number>(n).fill(0);
  const usedTypes: Set<TwoChowFanId>[] = Array.from({ length: n }, () => new Set());
  const parent = Array.from({ length: n }, (_, i) => i);

  const find = (x: number): number => {
    let curr = x;
    while (parent[curr] !== curr) {
      parent[curr] = parent[parent[curr]];
      curr = parent[curr];
    }
    return curr;
  };

  for (const e of edges) {
    // 不得相同
    if (usedTypes[e.u].has(e.type) || usedTypes[e.v].has(e.type)) {
      return false;
    }
    // 套算一次：度数上限 2
    degree[e.u]++;
    degree[e.v]++;
    if (degree[e.u] > 2 || degree[e.v] > 2) {
      return false;
    }
    // 套算一次：不能成环（环意味着连接两个均已组合过的节点）
    const ru = find(e.u);
    const rv = find(e.v);
    if (ru === rv) {
      return false;
    }
    parent[ru] = rv;

    usedTypes[e.u].add(e.type);
    usedTypes[e.v].add(e.type);
  }

  return true;
}

function aggregateCounts(ids: readonly FanId[]): ComboFanCount[] {
  const map = new Map<FanId, number>();
  for (const id of ids) {
    map.set(id, (map.get(id) ?? 0) + 1);
  }
  return Array.from(map.entries()).map(([id, count]) => ({ id, count }));
}

function totalFanOf(items: readonly ComboFanCount[]): number {
  let sum = 0;
  for (const item of items) {
    sum += MCR_FAN_MAP[item.id].fan * item.count;
  }
  return sum;
}

/**
 * 顺子组合类番种精确求解器（支持 0..4 组顺子）：
 * 完整执行 4-顺子 / 3-顺子 / 2-顺子 的“套算一次”、“不得相同”与“就高不就低”择优。
 */
export function solveChowFans(
  chows: readonly ResolvedMeld[],
  pairKind: TileKind | null,
): readonly ComboFanCount[] {
  const n = chows.length;
  if (n < 2) return [];

  // 1. 4-顺子高阶组合（独占全部 4 组顺子）
  if (n === 4) {
    const fourFan = detectFourChowFan(chows, pairKind);
    if (fourFan !== null) {
      return [{ id: fourFan, count: 1 }];
    }
  }

  let bestSolution: ComboFanCount[] = [];
  let bestScore = 0;

  // 2. 尝试所有 3-顺子高阶组合 + 余下 1 组顺子套算一次
  if (n >= 3) {
    const triples: readonly (readonly [number, number, number])[] =
      n === 3
        ? [[0, 1, 2]]
        : [
            [0, 1, 2],
            [0, 1, 3],
            [0, 2, 3],
            [1, 2, 3],
          ];

    for (const [i, j, k] of triples) {
      const threeFan = detectThreeChowFan(chows[i], chows[j], chows[k]);
      if (threeFan === null) continue;

      const excludedByThree = new Set(MCR_FAN_MAP[threeFan].excludes);
      const resultIds: FanId[] = [threeFan];

      if (n === 4) {
        const leftoverIdx = 6 - i - j - k;
        const leftover = chows[leftoverIdx];
        // 余下 1 组未组合顺子至多与 3-顺子组合中的 1 组套算一次
        for (const memberIdx of [i, j, k]) {
          const rel = getTwoChowRelation(leftover, chows[memberIdx]);
          if (rel !== null && !excludedByThree.has(rel)) {
            resultIds.push(rel);
            break;
          }
        }
      }

      const candidate = aggregateCounts(resultIds);
      const score = totalFanOf(candidate);
      if (score > bestScore) {
        bestScore = score;
        bestSolution = candidate;
      }
    }
  }

  // 3. 枚举全部 2-顺子合法边子集（最多 2^6 = 64 种）
  const allEdges: ChowEdge[] = [];
  for (let u = 0; u < n; u++) {
    for (let v = u + 1; v < n; v++) {
      const rel = getTwoChowRelation(chows[u], chows[v]);
      if (rel !== null) {
        allEdges.push({ u, v, type: rel });
      }
    }
  }

  const totalMasks = 1 << allEdges.length;
  for (let mask = 1; mask < totalMasks; mask++) {
    const chosen: ChowEdge[] = [];
    for (let bit = 0; bit < allEdges.length; bit++) {
      if ((mask & (1 << bit)) !== 0) {
        chosen.push(allEdges[bit]);
      }
    }
    if (chosen.length <= bestScore) continue; // 每条 2-顺子边均为 1 番
    if (!isValidTwoChowSubset(n, chosen)) continue;

    const candidate = aggregateCounts(chosen.map((e) => e.type));
    const score = totalFanOf(candidate);
    if (score > bestScore) {
      bestScore = score;
      bestSolution = candidate;
    }
  }

  return bestSolution;
}

function detectThreePungFan(
  a: ResolvedMeld,
  b: ResolvedMeld,
  c: ResolvedMeld,
): FanId | null {
  const sameSuit = a.suit === b.suit && b.suit === c.suit;
  const distinctSuits = a.suit !== b.suit && b.suit !== c.suit && a.suit !== c.suit;
  const ranks = [a.rank, b.rank, c.rank].sort((x, y) => x - y);

  if (sameSuit) {
    if (ranks[1] - ranks[0] === 1 && ranks[2] - ranks[1] === 1) {
      return 'pure_shifted_pungs'; // 一色三节高 24
    }
    return null;
  }

  if (distinctSuits) {
    if (ranks[0] === ranks[1] && ranks[1] === ranks[2]) {
      return 'triple_pung'; // 三同刻 16
    }
    if (ranks[1] - ranks[0] === 1 && ranks[2] - ranks[1] === 1) {
      return 'mixed_shifted_pungs'; // 三色三节高 8
    }
  }

  return null;
}

/**
 * 序数刻子（杠）组合类番种精确求解器：
 * 一色四节高(48) / 一色三节高(24) / 三同刻(16) / 三色三节高(8) / 双同刻(2)
 */
export function solvePungFans(pungs: readonly ResolvedMeld[]): readonly ComboFanCount[] {
  const suited = pungs.filter(
    (m) => m.suit === 'wan' || m.suit === 'tiao' || m.suit === 'tong',
  );
  const n = suited.length;
  if (n < 2) return [];

  // 1. 一色四节高 48
  if (n === 4 && suited.every((m) => m.suit === suited[0].suit)) {
    const ranks = suited.map((m) => m.rank).sort((x, y) => x - y);
    if (
      ranks[1] - ranks[0] === 1 &&
      ranks[2] - ranks[1] === 1 &&
      ranks[3] - ranks[2] === 1
    ) {
      return [{ id: 'four_pure_shifted_pungs', count: 1 }];
    }
  }

  let bestSolution: ComboFanCount[] = [];
  let bestScore = 0;

  // 2. 尝试所有 3-刻子组合 + 余下 1 刻子套算一次双同刻
  if (n >= 3) {
    const triples: readonly (readonly [number, number, number])[] =
      n === 3
        ? [[0, 1, 2]]
        : [
            [0, 1, 2],
            [0, 1, 3],
            [0, 2, 3],
            [1, 2, 3],
          ];

    for (const [i, j, k] of triples) {
      const threeFan = detectThreePungFan(suited[i], suited[j], suited[k]);
      if (threeFan === null) continue;

      const excluded = new Set(MCR_FAN_MAP[threeFan].excludes);
      const ids: FanId[] = [threeFan];

      if (n === 4 && !excluded.has('double_pung')) {
        const leftoverIdx = 6 - i - j - k;
        const leftover = suited[leftoverIdx];
        for (const memberIdx of [i, j, k]) {
          if (
            leftover.rank === suited[memberIdx].rank &&
            leftover.suit !== suited[memberIdx].suit
          ) {
            ids.push('double_pung');
            break;
          }
        }
      }

      const candidate = aggregateCounts(ids);
      const score = totalFanOf(candidate);
      if (score > bestScore) {
        bestScore = score;
        bestSolution = candidate;
      }
    }
  }

  // 3. 纯双同刻（最多 2 组独立双同刻）
  const rankCounts = new Map<number, number>();
  for (const m of suited) {
    rankCounts.set(m.rank, (rankCounts.get(m.rank) ?? 0) + 1);
  }
  let doubleCount = 0;
  for (const count of rankCounts.values()) {
    if (count === 2) doubleCount++;
  }
  if (doubleCount > 0) {
    const candidate: ComboFanCount[] = [{ id: 'double_pung', count: doubleCount }];
    const score = totalFanOf(candidate);
    if (score > bestScore) {
      bestScore = score;
      bestSolution = candidate;
    }
  }

  return bestSolution;
}
