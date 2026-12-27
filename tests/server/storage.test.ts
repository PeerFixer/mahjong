import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HENAN_HUN_PRESET,
  HENAN_PLAIN_PRESET,
  MCR_CASUAL_PRESET,
  MCR_STANDARD_PRESET,
  type RuleConfig,
} from '../../src/core';
import {
  createSerialQueue,
  readJsonFile,
  resolveStoragePaths,
  writeJsonFileAtomic,
} from '../../src/server/storage/atomic-json';
import { createBgmStore } from '../../src/server/storage/bgm-store';
import { createPresetStore, DEFAULT_FALLBACK_PRESET_ID } from '../../src/server/storage/preset-store';
import { isServerProtocolError } from '../../src/server/storage/store-error';

async function expectProtocolError(
  promise: Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  try {
    await promise;
    expect.fail(`Expected ServerProtocolError(${expectedCode}), but promise resolved`);
  } catch (err) {
    expect(isServerProtocolError(err)).toBe(true);
    if (isServerProtocolError(err)) {
      expect(err.code).toBe(expectedCode);
    }
  }
}

describe('atomic-json & resolveStoragePaths', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mahjong-atomic-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('resolves storage paths from custom and default directories', () => {
    const custom = resolveStoragePaths(tmpDir);
    expect(custom.dataDir).toBe(path.resolve(tmpDir));
    expect(custom.presetsFile).toBe(path.join(path.resolve(tmpDir), 'presets.json'));
    expect(custom.bgmFile).toBe(path.join(path.resolve(tmpDir), 'bgm.json'));
    expect(custom.bgmAudioDir).toBe(path.join(path.resolve(tmpDir), 'bgm'));

    const fallback = resolveStoragePaths();
    expect(fallback.dataDir).toBe(path.resolve(process.cwd(), 'data'));
  });

  it('returns null when reading a non-existent JSON file', async () => {
    const data = await readJsonFile(path.join(tmpDir, 'missing.json'));
    expect(data).toBeNull();
  });

  it('writes JSON atomically under concurrent queued writes without leaving temp files', async () => {
    const filePath = path.join(tmpDir, 'nested', 'state.json');
    const enqueue = createSerialQueue();

    const tasks = Array.from({ length: 15 }, (_, idx) =>
      enqueue(async () => {
        await writeJsonFileAtomic(filePath, { count: idx });
        return idx;
      }),
    );

    const results = await Promise.all(tasks);
    expect(results).toEqual(Array.from({ length: 15 }, (_, idx) => idx));

    const finalData = await readJsonFile<{ count: number }>(filePath);
    expect(finalData).toEqual({ count: 14 });

    const dirEntries = await fs.readdir(path.dirname(filePath));
    expect(dirEntries).toEqual(['state.json']);
  });
});

describe('PresetStore', () => {
  let tmpDir: string;
  let presetsFile: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mahjong-presets-'));
    presetsFile = resolveStoragePaths(tmpDir).presetsFile;
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('seeds 5 builtin presets on first init with henan_hun as default', async () => {
    const store = createPresetStore({ presetsFile });
    await store.init();

    const all = await store.listAll();
    expect(all.defaultPresetId).toBe(DEFAULT_FALLBACK_PRESET_ID);
    expect(all.presets.map((p) => p.id)).toEqual([
      'henan_hun',
      'henan_plain',
      'henan_nowind',
      'mcr_standard',
      'mcr_casual',
    ]);
    expect(all.presets.every((p) => p.isBuiltin && p.enabled)).toBe(true);

    const def = await store.getDefaultPreset();
    expect(def.id).toBe('henan_hun');
  });

  it('protects all 5 builtin presets (Henan & MCR) from update and removal, while allowing duplicate', async () => {
    const store = createPresetStore({ presetsFile });
    await store.init();

    await expectProtocolError(
      store.update('henan_hun', { name: '非法修改' }),
      'BUILTIN_PRESET_READONLY',
    );
    await expectProtocolError(store.remove('henan_plain'), 'BUILTIN_PRESET_READONLY');
    await expectProtocolError(
      store.update('mcr_standard', { name: '非法修改国标' }),
      'BUILTIN_PRESET_READONLY',
    );
    await expectProtocolError(store.remove('mcr_casual'), 'BUILTIN_PRESET_READONLY');

    const copy = await store.duplicate('henan_hun');
    expect(copy.isBuiltin).toBe(false);
    expect(copy.id.startsWith('custom_')).toBe(true);
    expect(copy.name).toContain('(副本)');
    expect(copy.config.presetId).toBe('custom');
    expect(copy.config.enableHun).toBe(HENAN_HUN_PRESET.enableHun);

    const mcrCopy = await store.duplicate('mcr_standard');
    expect(mcrCopy.isBuiltin).toBe(false);
    expect(mcrCopy.config.presetId).toBe('custom');
    expect(mcrCopy.config.ruleSetId).toBe('mcr');
    expect(mcrCopy.config.minFan).toBe(MCR_STANDARD_PRESET.minFan);
    expect(mcrCopy.config.includeFlowers).toBe(true);
  });

  it('validates RuleConfig invariants including minFan and MCR cross-field constraints', async () => {
    const store = createPresetStore({ presetsFile });
    await store.init();

    const invalidFourHun: RuleConfig = {
      ...HENAN_PLAIN_PRESET,
      enableHun: false,
      enableFourHunWin: true,
    };
    await expectProtocolError(
      store.create({ name: '非法四混', config: invalidFourHun }),
      'INVALID_RULE_CONFIG',
    );

    const invalidFlowers: RuleConfig = {
      ...HENAN_HUN_PRESET,
      includeFlowers: true,
    };
    await expectProtocolError(
      store.create({ name: '非法花牌', config: invalidFlowers }),
      'INVALID_RULE_CONFIG',
    );

    const invalidBaseScore: RuleConfig = {
      ...HENAN_HUN_PRESET,
      baseScore: 0,
    };
    await expectProtocolError(
      store.create({ name: '非法底分', config: invalidBaseScore }),
      'INVALID_RULE_CONFIG',
    );

    // Invalid minFan values
    await expectProtocolError(
      store.create({ name: '负数番数', config: { ...MCR_STANDARD_PRESET, minFan: -1 } }),
      'INVALID_RULE_CONFIG',
    );
    await expectProtocolError(
      store.create({ name: '小数番数', config: { ...MCR_STANDARD_PRESET, minFan: 2.5 } }),
      'INVALID_RULE_CONFIG',
    );
    await expectProtocolError(
      store.create({
        name: '字符串番数',
        config: { ...MCR_STANDARD_PRESET, minFan: '8' as unknown as number },
      }),
      'INVALID_RULE_CONFIG',
    );

    // MCR cross-field constraints
    const invalidMcrConfigs: Array<{ label: string; config: RuleConfig }> = [
      { label: 'MCR带混', config: { ...MCR_STANDARD_PRESET, enableHun: true } },
      { label: 'MCR四混', config: { ...MCR_STANDARD_PRESET, enableFourHunWin: true } },
      { label: 'MCR下跑', config: { ...MCR_STANDARD_PRESET, enableXiaPao: true } },
      { label: 'MCR庄加底', config: { ...MCR_STANDARD_PRESET, dealerExtraBase: 1 } },
      { label: 'MCR无字', config: { ...MCR_STANDARD_PRESET, includeHonors: false } },
      { label: 'MCR仅自摸', config: { ...MCR_STANDARD_PRESET, winMode: 'self_draw_only' } },
    ];
    for (const item of invalidMcrConfigs) {
      await expectProtocolError(
        store.create({ name: item.label, config: item.config }),
        'INVALID_RULE_CONFIG',
      );
    }
  });

  it('supports MCR preset CRUD, minFan persistence, and setting MCR preset as site default', async () => {
    const store = createPresetStore({ presetsFile });
    await store.init();

    const created = await store.create({
      name: '国标进阶12番',
      description: '高门槛竞技国标',
      config: { ...MCR_STANDARD_PRESET, minFan: 12, allowMultiWin: true, totalRounds: 8 },
    });
    expect(created.config.ruleSetId).toBe('mcr');
    expect(created.config.minFan).toBe(12);
    expect(created.config.allowMultiWin).toBe(true);

    const updated = await store.update(created.id, {
      config: { ...MCR_CASUAL_PRESET, minFan: 4 },
    });
    expect(updated.preset.config.minFan).toBe(4);

    // Builtin MCR preset can be set as default
    const defBuiltin = await store.setDefault('mcr_standard');
    expect(defBuiltin.defaultPresetId).toBe('mcr_standard');
    expect((await store.getDefaultPreset()).id).toBe('mcr_standard');

    // Custom MCR preset can be set as default and persists across restart
    await store.setDefault(created.id);
    const reloaded = createPresetStore({ presetsFile });
    await reloaded.init();
    expect((await reloaded.getDefaultPreset()).id).toBe(created.id);
    expect((await reloaded.getById(created.id))?.config.minFan).toBe(4);
  });

  it('supports CRUD, setDefault, fallback to henan_hun on disable/delete, reorder, and restart persistence', async () => {
    const store = createPresetStore({ presetsFile });
    await store.init();

    const created = await store.create({
      name: '周末亲友局',
      description: '4局快速带混',
      config: { ...HENAN_HUN_PRESET, totalRounds: 4, baseScore: 2 },
    });
    expect(created.config.presetId).toBe('custom');
    expect(created.config.totalRounds).toBe(4);

    // Set as default
    const setDef = await store.setDefault(created.id);
    expect(setDef.defaultPresetId).toBe(created.id);

    // Disabling default preset falls back to henan_hun
    const disabledRes = await store.update(created.id, { enabled: false });
    expect(disabledRes.preset.enabled).toBe(false);
    expect(disabledRes.defaultPresetId).toBe('henan_hun');
    expect(disabledRes.fallbackToDefault).toBe(true);

    // Disabled preset is excluded from listPublic and cannot be set as default
    const pub = await store.listPublic();
    expect(pub.presets.some((p) => p.id === created.id)).toBe(false);
    await expectProtocolError(store.setDefault(created.id), 'PRESET_DISABLED');

    // Re-enable and set default again
    await store.update(created.id, { enabled: true });
    await store.setDefault(created.id);

    // Reorder (put custom preset first)
    const reordered = await store.reorder([
      created.id,
      'henan_nowind',
      'henan_hun',
      'henan_plain',
      'mcr_standard',
      'mcr_casual',
    ]);
    expect(reordered.presets.map((p) => p.id)).toEqual([
      created.id,
      'henan_nowind',
      'henan_hun',
      'henan_plain',
      'mcr_standard',
      'mcr_casual',
    ]);
    expect(reordered.presets.map((p) => p.order)).toEqual([0, 1, 2, 3, 4, 5]);

    // Restart persistence check
    const reloadedStore = createPresetStore({ presetsFile });
    await reloadedStore.init();
    const reloadedAll = await reloadedStore.listAll();
    expect(reloadedAll.defaultPresetId).toBe(created.id);
    expect(reloadedAll.presets.map((p) => p.id)).toEqual([
      created.id,
      'henan_nowind',
      'henan_hun',
      'henan_plain',
      'mcr_standard',
      'mcr_casual',
    ]);

    // Deleting default preset falls back to the first remaining enabled preset in order
    const delRes = await reloadedStore.remove(created.id);
    expect(delRes.deletedId).toBe(created.id);
    expect(delRes.defaultPresetId).toBe('henan_nowind');
    expect(delRes.fallbackToDefault).toBe(true);
    expect(await reloadedStore.getById(created.id)).toBeNull();
  });

  it('supports toggling builtin presets, persists disabledBuiltinIds across restart, enforces at-least-one-enabled, and falls back default by order', async () => {
    const store = createPresetStore({ presetsFile });
    await store.init();

    // Modifying builtin name/description/config is still forbidden even when enabled is also passed
    await expectProtocolError(
      store.update('henan_hun', { name: '改名', enabled: false }),
      'BUILTIN_PRESET_READONLY',
    );
    await expectProtocolError(
      store.update('henan_hun', { description: '改说明' }),
      'BUILTIN_PRESET_READONLY',
    );
    await expectProtocolError(
      store.update('mcr_standard', { config: { ...MCR_STANDARD_PRESET, minFan: 4 } }),
      'BUILTIN_PRESET_READONLY',
    );

    // Disabling current default builtin preset (henan_hun) falls back to next enabled in order (henan_plain)
    const disableDefaultRes = await store.update('henan_hun', { enabled: false });
    expect(disableDefaultRes.preset.enabled).toBe(false);
    expect(disableDefaultRes.fallbackToDefault).toBe(true);
    expect(disableDefaultRes.defaultPresetId).toBe('henan_plain');
    expect((await store.getDefaultPreset()).id).toBe('henan_plain');

    // Disabled builtin preset is excluded from listPublic and cannot be set as default
    const pub1 = await store.listPublic();
    expect(pub1.defaultPresetId).toBe('henan_plain');
    expect(pub1.presets.map((p) => p.id)).toEqual([
      'henan_plain',
      'henan_nowind',
      'mcr_standard',
      'mcr_casual',
    ]);
    await expectProtocolError(store.setDefault('henan_hun'), 'PRESET_DISABLED');

    // Disable 3 more presets so only mcr_casual remains enabled
    await store.update('henan_nowind', { enabled: false });
    await store.update('mcr_standard', { enabled: false });
    const disablePlainRes = await store.update('henan_plain', { enabled: false });
    expect(disablePlainRes.fallbackToDefault).toBe(true);
    expect(disablePlainRes.defaultPresetId).toBe('mcr_casual');

    // Disabling the last remaining enabled preset is rejected
    await expectProtocolError(store.update('mcr_casual', { enabled: false }), 'BAD_REQUEST');

    // Restart persistence preserves disabledBuiltinIds and fallback defaultPresetId
    const reloaded = createPresetStore({ presetsFile });
    await reloaded.init();
    const reloadedPublic = await reloaded.listPublic();
    expect(reloadedPublic.defaultPresetId).toBe('mcr_casual');
    expect(reloadedPublic.presets.map((p) => p.id)).toEqual(['mcr_casual']);

    const reloadedAll = await reloaded.listAll();
    expect(reloadedAll.presets.find((p) => p.id === 'henan_hun')?.enabled).toBe(false);
    expect(reloadedAll.presets.find((p) => p.id === 'mcr_casual')?.enabled).toBe(true);

    // Re-enabling a builtin preset restores visibility and allows setting as default
    const reEnableRes = await reloaded.update('henan_hun', { enabled: true });
    expect(reEnableRes.preset.enabled).toBe(true);
    expect(reEnableRes.fallbackToDefault).toBe(false);
    await reloaded.setDefault('henan_hun');
    expect((await reloaded.getDefaultPreset()).id).toBe('henan_hun');

    // Backward compatibility: loading legacy presets.json without disabledBuiltinIds enables all builtins
    await writeJsonFileAtomic(presetsFile, {
      version: 1,
      defaultPresetId: 'henan_hun',
      orderIds: ['henan_hun', 'henan_plain', 'henan_nowind', 'mcr_standard', 'mcr_casual'],
      customPresets: [],
    });
    const legacyStore = createPresetStore({ presetsFile });
    await legacyStore.init();
    expect((await legacyStore.listAll()).presets.every((p) => p.enabled)).toBe(true);
  });
});

describe('BgmStore', () => {
  let tmpDir: string;
  let bgmFile: string;
  let bgmAudioDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mahjong-bgm-'));
    const paths = resolveStoragePaths(tmpDir);
    bgmFile = paths.bgmFile;
    bgmAudioDir = paths.bgmAudioDir;
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('registers uploads, supports update/reorder/public filter, persists across restart, and removes disk file on delete', async () => {
    const store = createBgmStore({ bgmFile, bgmAudioDir });
    await store.init();

    const temp1 = path.join(tmpDir, 'upload1.mp3');
    const temp2 = path.join(tmpDir, 'upload2.wav');
    await fs.writeFile(temp1, Buffer.from('FAKE_MP3_CONTENT'));
    await fs.writeFile(temp2, Buffer.from('FAKE_WAV_CONTENT_LONGER'));

    const track1 = await store.createFromUpload({
      originalFilename: '茶馆闲情.mp3',
      format: 'mp3',
      mimeType: 'audio/mpeg',
      sizeBytes: 16,
      tempFilePath: temp1,
    });
    const track2 = await store.createFromUpload({
      originalFilename: '竹林清风.wav',
      format: 'wav',
      mimeType: 'audio/wav',
      sizeBytes: 23,
      tempFilePath: temp2,
    });

    expect(track1.title).toBe('茶馆闲情');
    expect(track1.streamUrl).toBe(`/api/bgm/${track1.id}/stream`);
    expect(track2.order).toBe(1);

    const audioPath1 = await store.getAudioFilePath(track1.id);
    expect(audioPath1).not.toBeNull();
    expect(await fs.readFile(audioPath1!, 'utf8')).toBe('FAKE_MP3_CONTENT');

    // Update title & disable track1
    const updated1 = await store.update(track1.id, { title: '茶馆夜话', enabled: false });
    expect(updated1.title).toBe('茶馆夜话');
    expect(updated1.enabled).toBe(false);

    const publicTracks = await store.listPublic();
    expect(publicTracks.map((t) => t.id)).toEqual([track2.id]);

    // Reorder
    const reordered = await store.reorder([track2.id, track1.id]);
    expect(reordered.map((t) => t.id)).toEqual([track2.id, track1.id]);
    expect(reordered.map((t) => t.order)).toEqual([0, 1]);

    // Restart persistence
    const reloaded = createBgmStore({ bgmFile, bgmAudioDir });
    await reloaded.init();
    const allReloaded = await reloaded.listAll();
    expect(allReloaded.map((t) => t.id)).toEqual([track2.id, track1.id]);
    expect(allReloaded[1]?.title).toBe('茶馆夜话');

    // Delete removes metadata and disk file
    const removed = await reloaded.remove(track1.id);
    expect(removed.deletedId).toBe(track1.id);
    expect(await reloaded.getById(track1.id)).toBeNull();
    expect(await reloaded.getAudioFilePath(track1.id)).toBeNull();
    await expect(fs.access(audioPath1!)).rejects.toThrow();
  });
});
