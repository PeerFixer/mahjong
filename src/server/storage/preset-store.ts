import { randomUUID } from 'node:crypto';
import { BUILTIN_PRESETS, validateRuleConfig, type RuleConfig } from '../../core';
import type {
  CreatePresetRequest,
  DeletePresetResponse,
  DuplicatePresetRequest,
  ManagedPreset,
  PresetListPayload,
  SetDefaultPresetResponse,
  UpdatePresetRequest,
  UpdatePresetResponse,
} from '../../protocol';
import type { CreatePresetStoreFn, PresetStore, PresetStoreOptions } from '../types';
import { createSerialQueue, readJsonFile, writeJsonFileAtomic } from './atomic-json';
import { ServerProtocolError } from './store-error';

export const DEFAULT_FALLBACK_PRESET_ID = 'henan_hun';

const BUILTIN_IDS = new Set<string>(BUILTIN_PRESETS.map((p) => p.id));
const BUILTIN_EPOCH = '2025-01-01T00:00:00.000Z';

const REQUIRED_BOOLEAN_FIELDS: readonly (keyof RuleConfig)[] = [
  'includeHonors',
  'includeFlowers',
  'allowChi',
  'enableHun',
  'allowDiscardHun',
  'allowMeldWithHun',
  'enableFourHunWin',
  'allowRobbingKong',
  'allowMultiWin',
  'enablePassRestriction',
  'enableXiaPao',
  'keepKongOnDraw',
];

interface PersistedPresetsFile {
  readonly version: 1;
  readonly defaultPresetId: string;
  readonly orderIds: readonly string[];
  readonly customPresets: readonly ManagedPreset[];
  readonly disabledBuiltinIds?: readonly string[];
}

function cloneRuleConfig(config: RuleConfig): RuleConfig {
  return { ...config };
}

function clonePreset(preset: ManagedPreset): ManagedPreset {
  return {
    ...preset,
    config: cloneRuleConfig(preset.config),
  };
}

function validatePresetName(name: unknown): string {
  if (typeof name !== 'string') {
    throw new ServerProtocolError('BAD_REQUEST', '预设名称必须为字符串');
  }
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 40) {
    throw new ServerProtocolError('BAD_REQUEST', '预设名称长度须为 1~40 个字符');
  }
  return trimmed;
}

function validatePresetDescription(description: unknown): string {
  if (description === undefined) {
    return '';
  }
  if (typeof description !== 'string') {
    throw new ServerProtocolError('BAD_REQUEST', '预设说明必须为字符串');
  }
  const trimmed = description.trim();
  if (trimmed.length > 200) {
    throw new ServerProtocolError('BAD_REQUEST', '预设说明长度不能超过 200 个字符');
  }
  return trimmed;
}

export function validateManagedRuleConfig(rawConfig: unknown): RuleConfig {
  if (typeof rawConfig !== 'object' || rawConfig === null || Array.isArray(rawConfig)) {
    throw new ServerProtocolError('INVALID_RULE_CONFIG', '规则配置必须为对象');
  }

  const record = rawConfig as Record<string, unknown>;
  const errors: string[] = [];

  for (const field of REQUIRED_BOOLEAN_FIELDS) {
    if (typeof record[field] !== 'boolean') {
      errors.push(`${String(field)} must be a boolean`);
    }
  }

  if (errors.length > 0) {
    throw new ServerProtocolError(
      'INVALID_RULE_CONFIG',
      `规则配置校验失败: ${errors.join('; ')}`,
      { errors },
    );
  }

  const candidate: RuleConfig = {
    ...(rawConfig as RuleConfig),
    presetId: 'custom',
  };

  const baseResult = validateRuleConfig(candidate);
  const allErrors = [...baseResult.errors];

  // v2.0 business rule invariant: four-hun win cannot be enabled when hun is disabled
  if (!candidate.enableHun && candidate.enableFourHunWin) {
    allErrors.push('enableFourHunWin cannot be true when enableHun is false');
  }

  if (allErrors.length > 0) {
    throw new ServerProtocolError(
      'INVALID_RULE_CONFIG',
      `规则配置校验失败: ${allErrors.join('; ')}`,
      { errors: allErrors },
    );
  }

  return cloneRuleConfig(candidate);
}

function buildDuplicateName(sourceName: string): string {
  const suffix = ' (副本)';
  const maxBaseLength = 40 - suffix.length;
  const base = sourceName.length > maxBaseLength ? sourceName.slice(0, maxBaseLength) : sourceName;
  return `${base}${suffix}`;
}

export const createPresetStore: CreatePresetStoreFn = (
  options: PresetStoreOptions,
): PresetStore => {
  const { presetsFile } = options;
  const enqueue = createSerialQueue();

  let initialized = false;
  let defaultPresetId = DEFAULT_FALLBACK_PRESET_ID;
  let customPresets: ManagedPreset[] = [];
  let orderIds: string[] = BUILTIN_PRESETS.map((p) => p.id);
  let disabledBuiltinIds = new Set<string>();

  function buildAllPresets(): ManagedPreset[] {
    const customMap = new Map<string, ManagedPreset>();
    for (const preset of customPresets) {
      customMap.set(preset.id, preset);
    }

    const builtinMap = new Map<string, ManagedPreset>();
    BUILTIN_PRESETS.forEach((def, idx) => {
      builtinMap.set(def.id, {
        id: def.id,
        name: def.name,
        description: def.description,
        isBuiltin: true,
        enabled: !disabledBuiltinIds.has(def.id),
        order: idx,
        config: cloneRuleConfig(def.config),
        createdAt: BUILTIN_EPOCH,
        updatedAt: BUILTIN_EPOCH,
      });
    });

    const seen = new Set<string>();
    const ordered: ManagedPreset[] = [];

    for (const id of orderIds) {
      if (seen.has(id)) continue;
      const preset = builtinMap.get(id) ?? customMap.get(id);
      if (preset) {
        seen.add(id);
        ordered.push(preset);
      }
    }

    // Append any builtin or custom presets missing from orderIds
    for (const def of BUILTIN_PRESETS) {
      if (!seen.has(def.id)) {
        seen.add(def.id);
        ordered.push(builtinMap.get(def.id)!);
      }
    }
    for (const preset of customPresets) {
      if (!seen.has(preset.id)) {
        seen.add(preset.id);
        ordered.push(preset);
      }
    }

    return ordered.map((preset, index) => ({
      ...clonePreset(preset),
      order: index,
    }));
  }

  function pickFallbackDefaultPresetId(
    all: readonly ManagedPreset[],
    excludeId?: string,
  ): string | null {
    const candidate = all.find((p) => p.id !== excludeId && p.enabled);
    return candidate ? candidate.id : null;
  }

  async function persist(): Promise<void> {
    const all = buildAllPresets();
    orderIds = all.map((p) => p.id);
    customPresets = all.filter((p) => !p.isBuiltin);
    const orderedDisabledBuiltins = BUILTIN_PRESETS.map((p) => p.id).filter((id) =>
      disabledBuiltinIds.has(id),
    );

    const payload: PersistedPresetsFile = {
      version: 1,
      defaultPresetId,
      orderIds,
      customPresets,
      disabledBuiltinIds: orderedDisabledBuiltins,
    };
    await writeJsonFileAtomic(presetsFile, payload);
  }

  async function loadOrInitialize(): Promise<void> {
    const existing = await readJsonFile<PersistedPresetsFile>(presetsFile);
    if (!existing) {
      defaultPresetId = DEFAULT_FALLBACK_PRESET_ID;
      customPresets = [];
      orderIds = BUILTIN_PRESETS.map((p) => p.id);
      disabledBuiltinIds = new Set<string>();
      await persist();
      initialized = true;
      return;
    }

    customPresets = Array.isArray(existing.customPresets)
      ? existing.customPresets
          .filter((p) => p && typeof p.id === 'string' && !BUILTIN_IDS.has(p.id))
          .map((p) => ({
            ...clonePreset(p),
            isBuiltin: false,
          }))
      : [];

    orderIds = Array.isArray(existing.orderIds)
      ? existing.orderIds.filter((id): id is string => typeof id === 'string')
      : BUILTIN_PRESETS.map((p) => p.id);

    disabledBuiltinIds = new Set<string>(
      Array.isArray(existing.disabledBuiltinIds)
        ? existing.disabledBuiltinIds.filter(
            (id): id is string => typeof id === 'string' && BUILTIN_IDS.has(id),
          )
        : [],
    );

    let all = buildAllPresets();
    if (!all.some((p) => p.enabled)) {
      disabledBuiltinIds.delete(DEFAULT_FALLBACK_PRESET_ID);
      all = buildAllPresets();
    }
    orderIds = all.map((p) => p.id);

    const candidateDefault =
      typeof existing.defaultPresetId === 'string' ? existing.defaultPresetId : '';
    const defaultPreset =
      all.find((p) => p.id === candidateDefault && p.enabled) ??
      all.find((p) => p.id === DEFAULT_FALLBACK_PRESET_ID && p.enabled) ??
      all.find((p) => p.enabled)!;
    defaultPresetId = defaultPreset.id;

    initialized = true;
  }

  async function ensureInit(): Promise<void> {
    if (!initialized) {
      await loadOrInitialize();
    }
  }

  return {
    async init(): Promise<void> {
      await enqueue(async () => {
        await loadOrInitialize();
      });
    },

    async listPublic(): Promise<PresetListPayload> {
      return enqueue(async () => {
        await ensureInit();
        const all = buildAllPresets();
        return {
          presets: all.filter((p) => p.enabled),
          defaultPresetId,
        };
      });
    },

    async listAll(): Promise<PresetListPayload> {
      return enqueue(async () => {
        await ensureInit();
        return {
          presets: buildAllPresets(),
          defaultPresetId,
        };
      });
    },

    async getById(id: string): Promise<ManagedPreset | null> {
      return enqueue(async () => {
        await ensureInit();
        const found = buildAllPresets().find((p) => p.id === id);
        return found ?? null;
      });
    },

    async getDefaultPreset(): Promise<ManagedPreset> {
      return enqueue(async () => {
        await ensureInit();
        const all = buildAllPresets();
        const found =
          all.find((p) => p.id === defaultPresetId && p.enabled) ??
          all.find((p) => p.id === DEFAULT_FALLBACK_PRESET_ID && p.enabled) ??
          all.find((p) => p.enabled)!;
        return found;
      });
    },

    async create(input: CreatePresetRequest): Promise<ManagedPreset> {
      return enqueue(async () => {
        await ensureInit();
        if (!input || typeof input !== 'object') {
          throw new ServerProtocolError('BAD_REQUEST', '请求体不能为空');
        }
        const name = validatePresetName(input.name);
        const description = validatePresetDescription(input.description);
        const config = validateManagedRuleConfig(input.config);
        if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
          throw new ServerProtocolError('BAD_REQUEST', 'enabled 必须为布尔值');
        }
        const enabled = input.enabled ?? true;
        const now = new Date().toISOString();
        const id = `custom_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

        const created: ManagedPreset = {
          id,
          name,
          description,
          isBuiltin: false,
          enabled,
          order: orderIds.length,
          config,
          createdAt: now,
          updatedAt: now,
        };

        customPresets = [...customPresets, created];
        orderIds = [...orderIds, id];
        await persist();

        const saved = buildAllPresets().find((p) => p.id === id)!;
        return saved;
      });
    },

    async duplicate(id: string, input?: DuplicatePresetRequest): Promise<ManagedPreset> {
      return enqueue(async () => {
        await ensureInit();
        const source = buildAllPresets().find((p) => p.id === id);
        if (!source) {
          throw new ServerProtocolError('NOT_FOUND', `未找到预设: ${id}`);
        }

        const name =
          input?.name !== undefined
            ? validatePresetName(input.name)
            : buildDuplicateName(source.name);

        const config = validateManagedRuleConfig({
          ...source.config,
          presetId: 'custom',
        });

        const now = new Date().toISOString();
        const newId = `custom_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

        const duplicated: ManagedPreset = {
          id: newId,
          name,
          description: source.description,
          isBuiltin: false,
          enabled: true,
          order: orderIds.length,
          config,
          createdAt: now,
          updatedAt: now,
        };

        customPresets = [...customPresets, duplicated];
        orderIds = [...orderIds, newId];
        await persist();

        return buildAllPresets().find((p) => p.id === newId)!;
      });
    },

    async update(id: string, input: UpdatePresetRequest): Promise<UpdatePresetResponse> {
      return enqueue(async () => {
        await ensureInit();
        if (!input || typeof input !== 'object') {
          throw new ServerProtocolError('BAD_REQUEST', '请求体不能为空');
        }

        const all = buildAllPresets();
        const existing = all.find((p) => p.id === id);
        if (!existing) {
          throw new ServerProtocolError('NOT_FOUND', `未找到预设: ${id}`);
        }

        if (existing.isBuiltin) {
          if (
            input.name !== undefined ||
            input.description !== undefined ||
            input.config !== undefined
          ) {
            throw new ServerProtocolError(
              'BUILTIN_PRESET_READONLY',
              '内置预设只读，仅允许切换启用状态，禁止修改名称、说明或规则配置',
            );
          }
          if (typeof input.enabled !== 'boolean') {
            throw new ServerProtocolError('BAD_REQUEST', 'enabled 必须为布尔值');
          }

          const nextEnabled = input.enabled;
          if (existing.enabled && !nextEnabled) {
            const enabledCount = all.filter((p) => p.enabled).length;
            if (enabledCount <= 1) {
              throw new ServerProtocolError('BAD_REQUEST', '至少需要保留一个启用的玩法预设');
            }
          }

          if (nextEnabled) {
            disabledBuiltinIds.delete(id);
          } else {
            disabledBuiltinIds.add(id);
          }

          let fallbackToDefault = false;
          if (defaultPresetId === id && !nextEnabled) {
            const fallbackId = pickFallbackDefaultPresetId(all, id);
            if (!fallbackId) {
              throw new ServerProtocolError('BAD_REQUEST', '至少需要保留一个启用的玩法预设');
            }
            defaultPresetId = fallbackId;
            fallbackToDefault = true;
          }

          await persist();

          return {
            preset: buildAllPresets().find((p) => p.id === id)!,
            defaultPresetId,
            fallbackToDefault,
          };
        }

        const nextName =
          input.name !== undefined ? validatePresetName(input.name) : existing.name;
        const nextDescription =
          input.description !== undefined
            ? validatePresetDescription(input.description)
            : existing.description;
        const nextConfig =
          input.config !== undefined
            ? validateManagedRuleConfig(input.config)
            : cloneRuleConfig(existing.config);

        if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
          throw new ServerProtocolError('BAD_REQUEST', 'enabled 必须为布尔值');
        }
        const nextEnabled = input.enabled !== undefined ? input.enabled : existing.enabled;

        if (existing.enabled && !nextEnabled) {
          const enabledCount = all.filter((p) => p.enabled).length;
          if (enabledCount <= 1) {
            throw new ServerProtocolError('BAD_REQUEST', '至少需要保留一个启用的玩法预设');
          }
        }

        const updated: ManagedPreset = {
          ...existing,
          name: nextName,
          description: nextDescription,
          config: nextConfig,
          enabled: nextEnabled,
          updatedAt: new Date().toISOString(),
        };

        customPresets = customPresets.map((p) => (p.id === id ? updated : p));

        let fallbackToDefault = false;
        if (defaultPresetId === id && !nextEnabled) {
          const fallbackId = pickFallbackDefaultPresetId(all, id);
          if (!fallbackId) {
            throw new ServerProtocolError('BAD_REQUEST', '至少需要保留一个启用的玩法预设');
          }
          defaultPresetId = fallbackId;
          fallbackToDefault = true;
        }

        await persist();

        return {
          preset: buildAllPresets().find((p) => p.id === id)!,
          defaultPresetId,
          fallbackToDefault,
        };
      });
    },

    async reorder(nextOrderedIds: readonly string[]): Promise<PresetListPayload> {
      return enqueue(async () => {
        await ensureInit();
        if (!Array.isArray(nextOrderedIds)) {
          throw new ServerProtocolError('BAD_REQUEST', 'orderedIds 必须为字符串数组');
        }

        const all = buildAllPresets();
        const existingIds = new Set(all.map((p) => p.id));
        const seen = new Set<string>();

        for (const id of nextOrderedIds) {
          if (typeof id !== 'string' || !existingIds.has(id) || seen.has(id)) {
            throw new ServerProtocolError(
              'BAD_REQUEST',
              'orderedIds 必须包含且仅包含当前全部预设 ID',
            );
          }
          seen.add(id);
        }

        if (seen.size !== existingIds.size) {
          throw new ServerProtocolError(
            'BAD_REQUEST',
            'orderedIds 必须包含且仅包含当前全部预设 ID',
          );
        }

        orderIds = [...nextOrderedIds];
        await persist();

        return {
          presets: buildAllPresets(),
          defaultPresetId,
        };
      });
    },

    async setDefault(id: string): Promise<SetDefaultPresetResponse> {
      return enqueue(async () => {
        await ensureInit();
        const target = buildAllPresets().find((p) => p.id === id);
        if (!target) {
          throw new ServerProtocolError('NOT_FOUND', `未找到预设: ${id}`);
        }
        if (!target.enabled) {
          throw new ServerProtocolError('PRESET_DISABLED', '已停用的预设不能设为全站默认');
        }

        defaultPresetId = id;
        await persist();

        return { defaultPresetId };
      });
    },

    async remove(id: string): Promise<DeletePresetResponse> {
      return enqueue(async () => {
        await ensureInit();
        const all = buildAllPresets();
        const target = all.find((p) => p.id === id);
        if (!target) {
          throw new ServerProtocolError('NOT_FOUND', `未找到预设: ${id}`);
        }
        if (target.isBuiltin) {
          throw new ServerProtocolError('BUILTIN_PRESET_READONLY', '内置预设只读，禁止删除');
        }

        if (target.enabled) {
          const enabledCount = all.filter((p) => p.enabled).length;
          if (enabledCount <= 1) {
            throw new ServerProtocolError('BAD_REQUEST', '至少需要保留一个启用的玩法预设');
          }
        }

        customPresets = customPresets.filter((p) => p.id !== id);
        orderIds = orderIds.filter((item) => item !== id);

        let fallbackToDefault = false;
        if (defaultPresetId === id) {
          const fallbackId = pickFallbackDefaultPresetId(all, id);
          if (!fallbackId) {
            throw new ServerProtocolError('BAD_REQUEST', '至少需要保留一个启用的玩法预设');
          }
          defaultPresetId = fallbackId;
          fallbackToDefault = true;
        }

        await persist();

        return {
          deletedId: id,
          defaultPresetId,
          fallbackToDefault,
        };
      });
    },
  };
};
