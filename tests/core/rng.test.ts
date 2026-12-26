import { describe, expect, it } from 'vitest';
import { STANDARD_TILE_COUNT, createSeededRng, shuffleDeterministic } from '../../src/core';

describe('src/core/rng', () => {
  it('produces identical sequences and shuffles for the same seed', () => {
    const rngA = createSeededRng(20261226);
    const rngB = createSeededRng(20261226);

    for (let i = 0; i < 50; i++) {
      const a = rngA.next();
      const b = rngB.next();
      expect(a).toBe(b);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(1);
    }

    const deck = Array.from({ length: STANDARD_TILE_COUNT }, (_, i) => i);
    const shuffledA = shuffleDeterministic(deck, 42);
    const shuffledB = shuffleDeterministic(deck, 42);
    const shuffledC = shuffleDeterministic(deck, 43);

    expect(shuffledA).toEqual(shuffledB);
    expect(shuffledA).not.toEqual(shuffledC);
  });

  it('does not mutate the input array and preserves all elements during shuffle', () => {
    const original = Array.from({ length: STANDARD_TILE_COUNT }, (_, i) => i);
    const snapshot = original.slice();

    const shuffled = shuffleDeterministic(original, 123456);

    expect(original).toEqual(snapshot);
    expect(shuffled).toHaveLength(STANDARD_TILE_COUNT);
    expect(shuffled.slice().sort((a, b) => a - b)).toEqual(original);
  });

  it('enforces nextInt bounds and rejects non-positive or non-integer maxExclusive', () => {
    const rng = createSeededRng(99);
    for (let i = 0; i < 100; i++) {
      const value = rng.nextInt(4);
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(4);
    }

    expect(() => rng.nextInt(0)).toThrow(RangeError);
    expect(() => rng.nextInt(-5)).toThrow(RangeError);
    expect(() => rng.nextInt(2.5)).toThrow(RangeError);
  });
});
