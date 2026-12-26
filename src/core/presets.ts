import { MahjongError } from './errors';
import type { PresetId, RuleConfig } from './types';

export type BuiltinHenanPresetId = 'henan_hun' | 'henan_plain' | 'henan_nowind';
export type BuiltinMcrPresetId = 'mcr_standard' | 'mcr_casual';
export type BuiltinPresetId = BuiltinHenanPresetId | BuiltinMcrPresetId;

export interface PresetDefinition {
  readonly id: BuiltinPresetId;
  readonly name: string;
  readonly description: string;
  readonly config: RuleConfig;
}

/** 1. 河南麻将 · 郑州带混标准（默认） */
export const HENAN_HUN_PRESET: RuleConfig = {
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
};

/** 2. 河南麻将 · 纯素推倒胡 */
export const HENAN_PLAIN_PRESET: RuleConfig = {
  presetId: 'henan_plain',
  ruleSetId: 'henan',
  includeHonors: true,
  includeFlowers: false,
  allowChi: false,
  enableHun: false,
  hunRule: 'next_tile',
  allowDiscardHun: false,
  allowMeldWithHun: false,
  enableFourHunWin: false,
  winMode: 'allow_discard',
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
};

/** 3. 河南麻将 · 无风推倒胡 */
export const HENAN_NOWIND_PRESET: RuleConfig = {
  presetId: 'henan_nowind',
  ruleSetId: 'henan',
  includeHonors: false,
  includeFlowers: false,
  allowChi: false,
  enableHun: false,
  hunRule: 'next_tile',
  allowDiscardHun: false,
  allowMeldWithHun: false,
  enableFourHunWin: false,
  winMode: 'allow_discard',
  allowRobbingKong: true,
  allowMultiWin: true,
  enablePassRestriction: true,
  enableXiaPao: false,
  maxXiaPao: 3,
  baseScore: 1,
  dealerExtraBase: 0,
  keepKongOnDraw: true,
  matchMode: 'free',
  totalRounds: 8,
};

/** 4. 国标麻将 · 标准 8 番 */
export const MCR_STANDARD_PRESET: RuleConfig = {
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
};

/** 5. 国标麻将 · 休闲教学 */
export const MCR_CASUAL_PRESET: RuleConfig = {
  ...MCR_STANDARD_PRESET,
  presetId: 'mcr_casual',
  minFan: 0,
};

export const DEFAULT_RULE_CONFIG: RuleConfig = HENAN_HUN_PRESET;

export const BUILTIN_PRESETS: readonly PresetDefinition[] = [
  {
    id: 'henan_hun',
    name: '河南麻将 · 郑州带混标准',
    description: '136张带风、带混儿、只能自摸（允许抢杠胡）、开启下跑、荒庄不荒杠、定局8局',
    config: HENAN_HUN_PRESET,
  },
  {
    id: 'henan_plain',
    name: '河南麻将 · 纯素推倒胡',
    description: '136张带风、不带混儿、允许点炮（一炮多响）、开启下跑、荒庄不荒杠、定局8局',
    config: HENAN_PLAIN_PRESET,
  },
  {
    id: 'henan_nowind',
    name: '河南麻将 · 无风推倒胡',
    description: '108张无风、不带混儿、允许点炮（一炮多响）、关闭下跑、荒庄不荒杠、自由局',
    config: HENAN_NOWIND_PRESET,
  },
  {
    id: 'mcr_standard',
    name: '国标麻将 · 标准 8 番',
    description: '144张带花、允许吃牌、8番起胡（花牌不计入门槛）、截胡、8分底、严格轮庄、定局4局（东风圈）',
    config: MCR_STANDARD_PRESET,
  },
  {
    id: 'mcr_casual',
    name: '国标麻将 · 休闲教学',
    description: '144张带花、允许吃牌、0番起胡（无番和8番）、截胡、8分底、严格轮庄、定局4局',
    config: MCR_CASUAL_PRESET,
  },
];

export const PRESET_MAP: Readonly<Record<BuiltinPresetId, RuleConfig>> = {
  henan_hun: HENAN_HUN_PRESET,
  henan_plain: HENAN_PLAIN_PRESET,
  henan_nowind: HENAN_NOWIND_PRESET,
  mcr_standard: MCR_STANDARD_PRESET,
  mcr_casual: MCR_CASUAL_PRESET,
};

const VALID_PRESET_IDS: ReadonlySet<PresetId> = new Set([
  'henan_hun',
  'henan_plain',
  'henan_nowind',
  'mcr_standard',
  'mcr_casual',
  'custom',
  'mcr',
]);

export function resolveMinFan(config: Pick<RuleConfig, 'ruleSetId' | 'minFan'>): number {
  if (config.minFan !== undefined) {
    return config.minFan;
  }
  return config.ruleSetId === 'mcr' ? 8 : 0;
}

const VALID_TOTAL_ROUNDS: ReadonlySet<number> = new Set([4, 8, 16]);

export interface RuleConfigValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

export function validateRuleConfig(config: RuleConfig): RuleConfigValidationResult {
  const errors: string[] = [];

  if (!VALID_PRESET_IDS.has(config.presetId)) {
    errors.push(`Invalid presetId: ${String(config.presetId)}`);
  }
  if (config.ruleSetId !== 'henan' && config.ruleSetId !== 'mcr') {
    errors.push(`Invalid ruleSetId: ${String(config.ruleSetId)}`);
  }
  if (config.hunRule !== 'next_tile') {
    errors.push(`Invalid hunRule: ${String(config.hunRule)}`);
  }
  if (config.winMode !== 'self_draw_only' && config.winMode !== 'allow_discard') {
    errors.push(`Invalid winMode: ${String(config.winMode)}`);
  }
  if (!Number.isInteger(config.maxXiaPao) || config.maxXiaPao < 0 || config.maxXiaPao > 3) {
    errors.push(`maxXiaPao must be an integer in 0..3, got ${config.maxXiaPao}`);
  }
  if (!Number.isInteger(config.baseScore) || config.baseScore < 1) {
    errors.push(`baseScore must be a positive integer, got ${config.baseScore}`);
  }
  if (config.dealerExtraBase !== 0 && config.dealerExtraBase !== 1) {
    errors.push(`dealerExtraBase must be 0 or 1, got ${String(config.dealerExtraBase)}`);
  }
  if (config.matchMode !== 'free' && config.matchMode !== 'fixed') {
    errors.push(`Invalid matchMode: ${String(config.matchMode)}`);
  }
  if (!VALID_TOTAL_ROUNDS.has(config.totalRounds)) {
    errors.push(`totalRounds must be 4, 8, or 16, got ${String(config.totalRounds)}`);
  }
  if (config.minFan !== undefined && (!Number.isInteger(config.minFan) || config.minFan < 0)) {
    errors.push(`minFan must be a non-negative integer, got ${String(config.minFan)}`);
  }

  // MVP Henan invariants (SPEC §3)
  if (config.ruleSetId === 'henan') {
    if (config.includeFlowers) {
      errors.push('Henan ruleset does not support flower tiles (includeFlowers must be false)');
    }
    if (config.allowDiscardHun) {
      errors.push('MVP Henan ruleset forbids discarding hun tiles (allowDiscardHun must be false)');
    }
    if (config.allowMeldWithHun) {
      errors.push(
        'MVP Henan ruleset forbids melding with hun tiles (allowMeldWithHun must be false)',
      );
    }
  }

  // MCR 1998 invariants (SPEC_V3 §2 & ARCHITECTURE_V3 §2.2)
  if (config.ruleSetId === 'mcr') {
    if (config.includeHonors !== true) {
      errors.push('MCR ruleset requires honor tiles (includeHonors must be true)');
    }
    if (config.enableHun !== false) {
      errors.push('MCR ruleset does not support hun tiles (enableHun must be false)');
    }
    if (config.enableFourHunWin !== false) {
      errors.push('MCR ruleset forbids four-hun win (enableFourHunWin must be false)');
    }
    if (config.enableXiaPao !== false) {
      errors.push('MCR ruleset forbids xiapao (enableXiaPao must be false)');
    }
    if (config.dealerExtraBase !== 0) {
      errors.push('MCR ruleset forbids dealer extra base (dealerExtraBase must be 0)');
    }
    if (config.winMode !== 'allow_discard') {
      errors.push("MCR ruleset requires winMode to be 'allow_discard'");
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function assertValidRuleConfig(config: RuleConfig): void {
  const result = validateRuleConfig(config);
  if (!result.valid) {
    throw new MahjongError('INVALID_CONFIG', `Invalid RuleConfig: ${result.errors.join('; ')}`, {
      errors: result.errors,
    });
  }
}

export function createRuleConfig(
  presetId: BuiltinPresetId = 'henan_hun',
  overrides?: Partial<RuleConfig>,
): RuleConfig {
  const base = PRESET_MAP[presetId];
  if (!base) {
    throw new MahjongError('INVALID_CONFIG', `Unknown presetId: ${String(presetId)}`, {
      presetId,
    });
  }

  const hasOverrides = overrides !== undefined && Object.keys(overrides).length > 0;
  const merged: RuleConfig = {
    ...base,
    ...overrides,
    presetId: overrides?.presetId ?? (hasOverrides ? 'custom' : base.presetId),
  };

  assertValidRuleConfig(merged);
  return merged;
}
