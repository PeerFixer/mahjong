export interface SeededRng {
  /** 返回 [0, 1) 区间的确定性伪随机浮点数 */
  next(): number;
  /** 返回 [0, maxExclusive) 区间的确定性伪随机整数 */
  nextInt(maxExclusive: number): number;
  /** 返回一个新数组，不修改入参，使用 Fisher-Yates 算法确定性洗牌 */
  shuffle<T>(items: readonly T[]): T[];
}

/**
 * 基于 Mulberry32 的确定性 PRNG。
 * 相同 seed 在任意 JS 引擎（浏览器 / Node.js）产生完全一致的序列。
 */
export function createSeededRng(seed: number): SeededRng {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const nextInt = (maxExclusive: number): number => {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new RangeError(`maxExclusive must be a positive integer, got ${maxExclusive}`);
    }
    return Math.floor(next() * maxExclusive);
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const result = items.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = nextInt(i + 1);
      const tmp = result[i];
      result[i] = result[j];
      result[j] = tmp;
    }
    return result;
  };

  return { next, nextInt, shuffle };
}

export function shuffleDeterministic<T>(items: readonly T[], seed: number): T[] {
  return createSeededRng(seed).shuffle(items);
}
