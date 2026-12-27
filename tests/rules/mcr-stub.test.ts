import { describe, expect, it } from 'vitest';
import {
  FLOWER_KIND_START,
  FULL_TILE_COUNT,
  STANDARD_TILE_COUNT,
  createRuleConfig,
  tileKindToId,
} from '../../src/core';
import { McrRuleSet, McrRuleSetStub } from '../../src/rules';
import { createTestGameState, createTestWinContext } from './helpers';

describe('McrRuleSet (formal MCR 1998 ruleset & stub compatibility)', () => {
  const mcr = new McrRuleSet();

  it('exposes MCR metadata, compatibility alias, and creates 136 or 144 tile pool', () => {
    expect(mcr.id).toBe('mcr');
    expect(mcr.name).toBe('国标麻将（MCR 1998）');
    expect(McrRuleSetStub).toBe(McrRuleSet);

    const noFlowerCfg = createRuleConfig('mcr_standard', {
      includeFlowers: false,
    });
    expect(mcr.createTilePool(noFlowerCfg)).toHaveLength(STANDARD_TILE_COUNT);

    const flowerCfg = createRuleConfig('mcr_standard', {
      includeFlowers: true,
    });
    const fullPool = mcr.createTilePool(flowerCfg);
    expect(fullPool).toHaveLength(FULL_TILE_COUNT);
    expect(fullPool[fullPool.length - 1]).toBe(143);
  });

  it('returns null for resolveHunKind and forbids discarding or melding flower tiles', () => {
    const state = createTestGameState({
      config: createRuleConfig('mcr_standard'),
    });
    const normalTile = tileKindToId(0);
    const flowerTile = tileKindToId(FLOWER_KIND_START);

    expect(mcr.resolveHunKind(normalTile, state.config)).toBeNull();
    expect(mcr.canDiscardTile(state, 0, normalTile)).toBe(true);
    expect(mcr.canDiscardTile(state, 0, flowerTile)).toBe(false);
    expect(
      mcr.canMeldWithTiles(state, 0, [tileKindToId(0), tileKindToId(1), tileKindToId(2)]),
    ).toBe(true);
    expect(mcr.canMeldWithTiles(state, 0, [flowerTile])).toBe(false);
    expect(mcr.canMeldWithTiles(state, 0, [])).toBe(false);
  });

  it('rotates dealer counter-clockwise every round and advances prevalent wind every 4 rounds', () => {
    const r1 = createTestGameState({
      config: createRuleConfig('mcr_standard'),
      roundIndex: 1,
      dealerSeat: 0,
      prevalentWind: 'east',
    });
    expect(mcr.dealerRotationPolicy.getNextRoundDealer(r1, 'win', [0])).toEqual({
      nextDealerSeat: 1,
      nextPrevalentWind: 'east',
    });

    const r4 = createTestGameState({
      config: createRuleConfig('mcr_standard'),
      roundIndex: 4,
      dealerSeat: 3,
      prevalentWind: 'east',
    });
    expect(mcr.dealerRotationPolicy.getNextRoundDealer(r4, 'draw', [])).toEqual({
      nextDealerSeat: 0,
      nextPrevalentWind: 'south',
    });

    const r16 = createTestGameState({
      config: createRuleConfig('mcr_standard'),
      roundIndex: 16,
      dealerSeat: 3,
      prevalentWind: 'north',
    });
    expect(mcr.dealerRotationPolicy.getNextRoundDealer(r16, 'win', [2], 1)).toEqual({
      nextDealerSeat: 0,
      nextPrevalentWind: 'east',
    });
  });

  it('provides zero-sum MCR settlement and zero kong score records', () => {
    const config = createRuleConfig('mcr_standard');
    const state = createTestGameState({
      config,
      dealerSeat: 0,
      roundIndex: 1,
    });
    // 清一色 111 222 333 444 55 万 -> >= 8 番
    const hand = [
      tileKindToId(0, 0), tileKindToId(0, 1), tileKindToId(0, 2),
      tileKindToId(1, 0), tileKindToId(1, 1), tileKindToId(1, 2),
      tileKindToId(2, 0), tileKindToId(2, 1), tileKindToId(2, 2),
      tileKindToId(3, 0), tileKindToId(3, 1), tileKindToId(3, 2),
      tileKindToId(4, 0), tileKindToId(4, 1),
    ];
    const ctx = createTestWinContext(0, { hand, winTile: tileKindToId(4, 1), winType: 'self_draw' });

    expect(mcr.scoreCalculator.meetsMinWinThreshold(ctx, config)).toBe(true);

    const kong = mcr.scoreCalculator.createKongScoreRecord('concealed_kong', 0, 1);
    expect(kong.scoreDeltas).toEqual([0, 0, 0, 0]);

    const winSettlement = mcr.scoreCalculator.calculateWinSettlement(state, [ctx], 'self_draw');
    expect(winSettlement.netDeltas.reduce((a, b) => a + b, 0)).toBe(0);
    expect(winSettlement.winners[0].baseFan).toBeGreaterThanOrEqual(8);

    const drawSettlement = mcr.scoreCalculator.calculateDrawSettlement(state);
    expect(drawSettlement.netDeltas).toEqual([0, 0, 0, 0]);
  });
});
