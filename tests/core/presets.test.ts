import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRESETS,
  DEFAULT_RULE_CONFIG,
  HENAN_HUN_PRESET,
  HENAN_NOWIND_PRESET,
  HENAN_PLAIN_PRESET,
  MCR_CASUAL_PRESET,
  MCR_STANDARD_PRESET,
  MahjongError,
  PRESET_MAP,
  assertValidRuleConfig,
  createRuleConfig,
  resolveMinFan,
  validateRuleConfig,
} from '../../src/core';

describe('src/core/presets', () => {
  it('validates all 5 built-in presets (3 Henan + 2 MCR) and preserves DEFAULT_RULE_CONFIG', () => {
    expect(BUILTIN_PRESETS).toHaveLength(5);
    expect(BUILTIN_PRESETS.map((p) => p.id)).toEqual([
      'henan_hun',
      'henan_plain',
      'henan_nowind',
      'mcr_standard',
      'mcr_casual',
    ]);
    expect(DEFAULT_RULE_CONFIG).toEqual(HENAN_HUN_PRESET);

    for (const preset of BUILTIN_PRESETS) {
      expect(PRESET_MAP[preset.id]).toEqual(preset.config);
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

    // 4. 国标麻将 · 标准 8 番
    expect(MCR_STANDARD_PRESET).toMatchObject({
      presetId: 'mcr_standard',
      ruleSetId: 'mcr',
      includeHonors: true,
      includeFlowers: true,
      allowChi: true,
      enableHun: false,
      hunRule: 'next_tile',
      allowDiscardHun: false,
      allowMeldWithHun: false,
      enableFourHunWin: false,
      winMode: 'allow_discard',
      allowRobbingKong: true,
      allowMultiWin: false,
      enablePassRestriction: true,
      enableXiaPao: false,
      maxXiaPao: 0,
      baseScore: 8,
      dealerExtraBase: 0,
      keepKongOnDraw: false,
      matchMode: 'fixed',
      totalRounds: 4,
      minFan: 8,
    });

    // 5. 国标麻将 · 休闲教学
    expect(MCR_CASUAL_PRESET).toMatchObject({
      ...MCR_STANDARD_PRESET,
      presetId: 'mcr_casual',
      minFan: 0,
    });
  });

  it('creates configs from Henan and MCR presets with and without overrides', () => {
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

    const mcrStandard = createRuleConfig('mcr_standard');
    expect(mcrStandard).toEqual(MCR_STANDARD_PRESET);

    const mcrCasual = createRuleConfig('mcr_casual');
    expect(mcrCasual).toEqual(MCR_CASUAL_PRESET);

    const customMcr = createRuleConfig('mcr_standard', {
      minFan: 16,
      totalRounds: 8,
      includeFlowers: false,
    });
    expect(customMcr.presetId).toBe('custom');
    expect(customMcr.ruleSetId).toBe('mcr');
    expect(customMcr.minFan).toBe(16);
    expect(customMcr.totalRounds).toBe(8);
    expect(customMcr.includeFlowers).toBe(false);

    // Backward compatibility with legacy presetId 'mcr' and allowed MCR overrides (SPEC_V3 §2 & §4.1)
    const legacyAndAllowedMcr = createRuleConfig('mcr_standard', {
      presetId: 'mcr',
      includeFlowers: false,
      allowChi: false,
      allowMultiWin: true,
      matchMode: 'free',
      totalRounds: 16,
    });
    expect(legacyAndAllowedMcr.presetId).toBe('mcr');
    expect(legacyAndAllowedMcr.ruleSetId).toBe('mcr');
    expect(legacyAndAllowedMcr.includeFlowers).toBe(false);
    expect(legacyAndAllowedMcr.allowChi).toBe(false);
    expect(legacyAndAllowedMcr.allowMultiWin).toBe(true);
    expect(legacyAndAllowedMcr.matchMode).toBe('free');
    expect(legacyAndAllowedMcr.totalRounds).toBe(16);

    expect(() => createRuleConfig('unknown_preset' as never)).toThrowError(MahjongError);
    expect(() => createRuleConfig('mcr_standard', { enableHun: true })).toThrowError(MahjongError);
  });

  it('resolves minFan defaults and explicit values', () => {
    expect(resolveMinFan({ ruleSetId: 'henan' })).toBe(0);
    expect(resolveMinFan({ ruleSetId: 'henan', minFan: undefined })).toBe(0);
    expect(resolveMinFan({ ruleSetId: 'mcr' })).toBe(8);
    expect(resolveMinFan({ ruleSetId: 'mcr', minFan: undefined })).toBe(8);

    expect(resolveMinFan({ ruleSetId: 'mcr', minFan: 0 })).toBe(0);
    expect(resolveMinFan({ ruleSetId: 'mcr', minFan: 8 })).toBe(8);
    expect(resolveMinFan({ ruleSetId: 'mcr', minFan: 12 })).toBe(12);
    expect(resolveMinFan({ ruleSetId: 'henan', minFan: 12 })).toBe(12);
  });

  it('accepts valid minFan values (0, 8, 16) and rejects invalid rule configs with MahjongError(INVALID_CONFIG)', () => {
    for (const minFan of [0, -0, 8, 16]) {
      const validMcr = { ...MCR_STANDARD_PRESET, minFan };
      const result = validateRuleConfig(validMcr);
      expect(result.valid).toBe(true);
      expect(result.errors).toEqual([]);
      expect(() => assertValidRuleConfig(validMcr)).not.toThrow();
    }

    const invalidCases = [
      // Existing Henan & general invalid cases
      { ...HENAN_HUN_PRESET, baseScore: 0 },
      { ...HENAN_HUN_PRESET, maxXiaPao: 4 },
      { ...HENAN_HUN_PRESET, includeFlowers: true },
      { ...HENAN_HUN_PRESET, allowDiscardHun: true },
      { ...HENAN_HUN_PRESET, allowMeldWithHun: true },
      { ...HENAN_HUN_PRESET, totalRounds: 12 as 4 | 8 | 16 },
      // Invalid minFan values
      { ...MCR_STANDARD_PRESET, minFan: -1 },
      { ...MCR_STANDARD_PRESET, minFan: 1.5 },
      { ...MCR_STANDARD_PRESET, minFan: Number.NaN },
      { ...MCR_STANDARD_PRESET, minFan: Number.POSITIVE_INFINITY },
      { ...MCR_STANDARD_PRESET, minFan: Number.NEGATIVE_INFINITY },
      // All 6 MCR invariants
      { ...MCR_STANDARD_PRESET, includeHonors: false },
      { ...MCR_STANDARD_PRESET, enableHun: true },
      { ...MCR_STANDARD_PRESET, enableFourHunWin: true },
      { ...MCR_STANDARD_PRESET, enableXiaPao: true },
      { ...MCR_STANDARD_PRESET, dealerExtraBase: 1 as 0 | 1 },
      { ...MCR_STANDARD_PRESET, winMode: 'self_draw_only' as const },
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
