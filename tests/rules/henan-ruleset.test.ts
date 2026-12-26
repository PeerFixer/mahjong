import { describe, expect, it } from 'vitest';
import {
  HENAN_HUN_PRESET,
  HENAN_NOWIND_PRESET,
  NO_WIND_TILE_COUNT,
  STANDARD_TILE_COUNT,
  tileKindToId,
} from '../../src/core';
import { HenanRuleSet } from '../../src/rules';
import { createMockHuEvaluator, createTestGameState } from './helpers';

describe('HenanRuleSet', () => {
  const ruleSet = new HenanRuleSet(createMockHuEvaluator());

  it('exposes id "henan" and name "河南麻将" with injected HuEvaluator', () => {
    const mockHu = createMockHuEvaluator();
    const rs = new HenanRuleSet(mockHu);
    expect(rs.id).toBe('henan');
    expect(rs.name).toBe('河南麻将');
    expect(rs.huEvaluator).toBe(mockHu);
  });

  it('creates 136 tiles when includeHonors=true and 108 tiles when includeHonors=false', () => {
    const fullPool = ruleSet.createTilePool(HENAN_HUN_PRESET);
    expect(fullPool).toHaveLength(STANDARD_TILE_COUNT);
    expect(fullPool[0]).toBe(0);
    expect(fullPool[fullPool.length - 1]).toBe(135);

    const noWindPool = ruleSet.createTilePool(HENAN_NOWIND_PRESET);
    expect(noWindPool).toHaveLength(NO_WIND_TILE_COUNT);
    expect(noWindPool[0]).toBe(0);
    expect(noWindPool[noWindPool.length - 1]).toBe(107);
  });

  it('resolves hunKind with cyclic wraparound and returns null when disabled', () => {
    expect(ruleSet.resolveHunKind(null, HENAN_HUN_PRESET)).toBeNull();
    expect(ruleSet.resolveHunKind(tileKindToId(0), { ...HENAN_HUN_PRESET, enableHun: false })).toBeNull();

    // 9万(8) -> 1万(0)
    expect(ruleSet.resolveHunKind(tileKindToId(8, 2), HENAN_HUN_PRESET)).toBe(0);
    // 9条(17) -> 1条(9)
    expect(ruleSet.resolveHunKind(tileKindToId(17, 1), HENAN_HUN_PRESET)).toBe(9);
    // 9筒(26) -> 1筒(18)
    expect(ruleSet.resolveHunKind(tileKindToId(26, 3), HENAN_HUN_PRESET)).toBe(18);
    // 北(30) -> 东(27)
    expect(ruleSet.resolveHunKind(tileKindToId(30, 0), HENAN_HUN_PRESET)).toBe(27);
    // 白(33) -> 中(31)
    expect(ruleSet.resolveHunKind(tileKindToId(33, 1), HENAN_HUN_PRESET)).toBe(31);
    // Normal next: 3万(2) -> 4万(3)
    expect(ruleSet.resolveHunKind(tileKindToId(2, 0), HENAN_HUN_PRESET)).toBe(3);
  });

  it('blocks discarding hun tiles and tiles not in hand, allows non-hun tiles in hand', () => {
    const hunKind = 5; // 6万
    const hunTile0 = tileKindToId(hunKind, 0);
    const nonHunTile = tileKindToId(0, 0);
    const notInHandTile = tileKindToId(1, 0);

    const state = createTestGameState({
      config: { enableHun: true, allowDiscardHun: false },
      hunKind,
      players: {
        0: { hand: [hunTile0, nonHunTile] },
      },
    });

    expect(ruleSet.canDiscardTile(state, 0, hunTile0)).toBe(false);
    expect(ruleSet.canDiscardTile(state, 0, nonHunTile)).toBe(true);
    expect(ruleSet.canDiscardTile(state, 0, notInHandTile)).toBe(false);
    expect(ruleSet.canDiscardTile(state, 0, -1)).toBe(false);

    // When hun is disabled, that kind is discardable if in hand
    const plainState = createTestGameState({
      config: { enableHun: false, allowDiscardHun: false },
      hunKind,
      players: {
        0: { hand: [hunTile0, nonHunTile] },
      },
    });
    expect(ruleSet.canDiscardTile(plainState, 0, hunTile0)).toBe(true);
  });

  it('blocks melding with hun tiles when allowMeldWithHun=false', () => {
    const hunKind = 27; // 东
    const hun0 = tileKindToId(hunKind, 0);
    const hun1 = tileKindToId(hunKind, 1);
    const hun2 = tileKindToId(hunKind, 2);
    const normal0 = tileKindToId(0, 0);
    const normal1 = tileKindToId(0, 1);
    const normal2 = tileKindToId(0, 2);

    const state = createTestGameState({
      config: { enableHun: true, allowMeldWithHun: false },
      hunKind,
    });

    expect(ruleSet.canMeldWithTiles(state, 0, [hun0, hun1, hun2])).toBe(false);
    expect(ruleSet.canMeldWithTiles(state, 0, [normal0, normal1, hun0])).toBe(false);
    expect(ruleSet.canMeldWithTiles(state, 0, [normal0, normal1, normal2])).toBe(true);
    expect(ruleSet.canMeldWithTiles(state, 0, [])).toBe(false);
    expect(ruleSet.canMeldWithTiles(state, 0, [999])).toBe(false);
  });
});
