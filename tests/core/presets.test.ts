import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRESETS,
  DEFAULT_RULE_CONFIG,
  HENAN_HUN_PRESET,
  HENAN_NOWIND_PRESET,
  HENAN_PLAIN_PRESET,
  MahjongError,
  assertValidRuleConfig,
  createRuleConfig,
  validateRuleConfig,
} from '../../src/core';

describe('src/core/presets', () => {
  it('validates all 3 built-in Henan presets and matches SPEC §2.2 & §3', () => {
    expect(BUILTIN_PRESETS).toHaveLength(3);
    expect(DEFAULT_RULE_CONFIG).toEqual(HENAN_HUN_PRESET);

    for (const preset of BUILTIN_PRESETS) {
      const result = validateRuleConfig(preset.config);
      expect(result.valid).toBe(true);
      expect(result.errors).toEqual([]);
      expect(() => assertValidRuleConfig(preset.config)).not.toThrow();
    }

    // 1. 河南麻将 · 郑州带混标准（默认）
    expect(HENAN_HUN_PRESET).toMatchObject({
      presetId: 'henan_hun',
      ruleSetId: 'henan',
      includeHonors: true,
      includeFlowers: false,
      allowChi: false,
      enableHun: true,
      hunRule: 'next_tile',
      allowDiscardHun: false,
      allowMeldWithHun: false,
      enableFourHunWin: true,
      winMode: 'self_draw_only',
      allowRobbingKong: true,
      allowMultiWin: true,
      enablePassRestriction: true,
      enableXiaPao: true,
      maxXiaPao: 3,
      baseScore: 1,
      dealerExtraBase: 0,
      keepKongOnDraw: true,
      matchMode: 'fixed',
      totalRounds: 8,
    });

    // 2. 河南麻将 · 纯素推倒胡
    expect(HENAN_PLAIN_PRESET).toMatchObject({
      presetId: 'henan_plain',
      ruleSetId: 'henan',
      includeHonors: true,
      enableHun: false,
      winMode: 'allow_discard',
      allowMultiWin: true,
      enableXiaPao: true,
      keepKongOnDraw: true,
      matchMode: 'fixed',
      totalRounds: 8,
    });

    // 3. 河南麻将 · 无风推倒胡
    expect(HENAN_NOWIND_PRESET).toMatchObject({
      presetId: 'henan_nowind',
      ruleSetId: 'henan',
      includeHonors: false,
      enableHun: false,
      winMode: 'allow_discard',
      allowMultiWin: true,
      enableXiaPao: false,
      keepKongOnDraw: true,
      matchMode: 'free',
    });
  });

  it('creates custom configs from presets with overrides', () => {
    const custom = createRuleConfig('henan_hun', {
      winMode: 'allow_discard',
      dealerExtraBase: 1,
      totalRounds: 16,
    });

    expect(custom.presetId).toBe('custom');
    expect(custom.winMode).toBe('allow_discard');
    expect(custom.dealerExtraBase).toBe(1);
    expect(custom.totalRounds).toBe(16);
    expect(custom.enableHun).toBe(true);
  });

  it('rejects invalid rule configs with MahjongError(INVALID_CONFIG)', () => {
    const invalidCases = [
      { ...HENAN_HUN_PRESET, baseScore: 0 },
      { ...HENAN_HUN_PRESET, maxXiaPao: 4 },
      { ...HENAN_HUN_PRESET, includeFlowers: true },
      { ...HENAN_HUN_PRESET, allowDiscardHun: true },
      { ...HENAN_HUN_PRESET, allowMeldWithHun: true },
      { ...HENAN_HUN_PRESET, totalRounds: 12 as 4 | 8 | 16 },
    ];

    for (const badConfig of invalidCases) {
      const result = validateRuleConfig(badConfig);
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);

      expect(() => assertValidRuleConfig(badConfig)).toThrowError(MahjongError);
      try {
        assertValidRuleConfig(badConfig);
      } catch (err) {
        expect((err as MahjongError).code).toBe('INVALID_CONFIG');
      }
    }
  });
});
