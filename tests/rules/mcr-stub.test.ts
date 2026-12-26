import { describe, expect, it } from 'vitest';
import {
  FULL_TILE_COUNT,
  STANDARD_TILE_COUNT,
  createRuleConfig,
  tileKindToId,
} from '../../src/core';
import { McrRuleSetStub } from '../../src/rules';
import { createMockHuEvaluator, createTestGameState, createTestWinContext } from './helpers';

describe('McrRuleSetStub (Phase 2 reservation)', () => {
  const mcr = new McrRuleSetStub(createMockHuEvaluator());

  it('exposes MCR metadata and creates 136 or 144 tile pool', () => {
    expect(mcr.id).toBe('mcr');
    expect(mcr.name).toBe('国标麻将（预留）');

    const noFlowerCfg = createRuleConfig('henan_plain', {
      presetId: 'mcr',
      ruleSetId: 'mcr',
      includeFlowers: false,
    });
    expect(mcr.createTilePool(noFlowerCfg)).toHaveLength(STANDARD_TILE_COUNT);

    const flowerCfg = createRuleConfig('henan_plain', {
      presetId: 'mcr',
      ruleSetId: 'mcr',
      includeFlowers: true,
    });
    const fullPool = mcr.createTilePool(flowerCfg);
    expect(fullPool).toHaveLength(FULL_TILE_COUNT);
    expect(fullPool[fullPool.length - 1]).toBe(143);
  });

  it('returns null for resolveHunKind and allows valid discards/melds', () => {
    const state = createTestGameState({
      config: { presetId: 'mcr', ruleSetId: 'mcr', includeFlowers: true },
    });
    expect(mcr.resolveHunKind(tileKindToId(0), state.config)).toBeNull();
    expect(mcr.canDiscardTile(state, 0, tileKindToId(0))).toBe(true);
    expect(mcr.canMeldWithTiles(state, 0, [tileKindToId(0), tileKindToId(1), tileKindToId(2)])).toBe(
      true,
    );
  });

  it('rotates dealer counter-clockwise every round and advances prevalent wind every 4 rounds', () => {
    const r1 = createTestGameState({ roundIndex: 1, dealerSeat: 0, prevalentWind: 'east' });
    expect(mcr.dealerRotationPolicy.getNextRoundDealer(r1, 'win', [0])).toEqual({
      nextDealerSeat: 1,
      nextPrevalentWind: 'east',
    });

    const r4 = createTestGameState({ roundIndex: 4, dealerSeat: 3, prevalentWind: 'east' });
    expect(mcr.dealerRotationPolicy.getNextRoundDealer(r4, 'draw', [])).toEqual({
      nextDealerSeat: 0,
      nextPrevalentWind: 'south',
    });

    const r16 = createTestGameState({ roundIndex: 16, dealerSeat: 3, prevalentWind: 'north' });
    expect(mcr.dealerRotationPolicy.getNextRoundDealer(r16, 'win', [2], 1)).toEqual({
      nextDealerSeat: 0,
      nextPrevalentWind: 'east',
    });
  });

  it('provides zero-sum stub scoring placeholders', () => {
    const state = createTestGameState({
      config: { presetId: 'mcr', ruleSetId: 'mcr' },
      dealerSeat: 0,
      roundIndex: 1,
    });
    const ctx = createTestWinContext(0);
    expect(mcr.scoreCalculator.meetsMinWinThreshold(ctx, state.config)).toBe(true);

    const kong = mcr.scoreCalculator.createKongScoreRecord('concealed_kong', 0, 1);
    expect(kong.scoreDeltas).toEqual([0, 0, 0, 0]);

    const winSettlement = mcr.scoreCalculator.calculateWinSettlement(state, [ctx], 'self_draw');
    expect(winSettlement.netDeltas.reduce((a, b) => a + b, 0)).toBe(0);

    const drawSettlement = mcr.scoreCalculator.calculateDrawSettlement(state);
    expect(drawSettlement.netDeltas).toEqual([0, 0, 0, 0]);
  });
});
