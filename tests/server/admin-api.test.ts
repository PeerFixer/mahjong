import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HENAN_HUN_PRESET,
  HENAN_PLAIN_PRESET,
  MCR_STANDARD_PRESET,
} from '../../src/core';
import type {
  AdminAuthStatusResponse,
  AdminLoginResponse,
  ApiFailure,
  ApiSuccess,
  BgmBatchUploadResult,
  BgmListPayload,
  CreatePresetResponse,
  DeleteBgmTrackResponse,
  DeletePresetResponse,
  DuplicatePresetResponse,
  PresetListPayload,
  SetDefaultPresetResponse,
  UpdateBgmTrackResponse,
  UpdatePresetResponse,
} from '../../src/protocol';
import { createApp } from '../../src/server/app';
import { createAdminAuth } from '../../src/server/auth/admin-auth';
import { resolveStoragePaths } from '../../src/server/storage/atomic-json';
import { createBgmStore } from '../../src/server/storage/bgm-store';
import { createPresetStore } from '../../src/server/storage/preset-store';

interface TestServerContext {
  readonly baseUrl: string;
  readonly tmpDir: string;
  readonly bgmAudioDir: string;
  readonly uploadTempDir: string;
  close(): Promise<void>;
}

async function startTestServer(options?: {
  password?: string;
  tokenTtlMs?: number;
  maxBgmFileSizeBytes?: number;
  withDistDir?: boolean;
}): Promise<TestServerContext> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mahjong-api-'));
  const paths = resolveStoragePaths(path.join(tmpDir, 'data'));
  const uploadTempDir = path.join(tmpDir, 'uploads');

  const presetStore = createPresetStore({ presetsFile: paths.presetsFile });
  const bgmStore = createBgmStore({
    bgmFile: paths.bgmFile,
    bgmAudioDir: paths.bgmAudioDir,
  });
  await presetStore.init();
  await bgmStore.init();

  const adminAuth = createAdminAuth({
    password: options?.password ?? '',
    tokenTtlMs: options?.tokenTtlMs,
  });

  let distDir: string | undefined;
  if (options?.withDistDir) {
    distDir = path.join(tmpDir, 'dist');
    await fs.mkdir(distDir, { recursive: true });
    await fs.writeFile(
      path.join(distDir, 'index.html'),
      '<!doctype html><html><body>SPA_INDEX</body></html>',
      'utf8',
    );
  }

  const app = createApp({
    presetStore,
    bgmStore,
    adminAuth,
    bgmUploadTempDir: uploadTempDir,
    maxBgmFileSizeBytes: options?.maxBgmFileSizeBytes,
    distDir,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    tmpDir,
    bgmAudioDir: paths.bgmAudioDir,
    uploadTempDir,
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await fs.rm(tmpDir, { recursive: true, force: true });
    },
  };
}

describe('Admin Auth & Public/Admin API', () => {
  const contexts: TestServerContext[] = [];

  async function createCtx(opts?: Parameters<typeof startTestServer>[0]): Promise<TestServerContext> {
    const ctx = await startTestServer(opts);
    contexts.push(ctx);
    return ctx;
  }

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop()!;
      await ctx.close();
    }
  });

  it('serves /api/health, returns JSON 404 for unknown /api/*, and serves SPA fallback when distDir exists', async () => {
    const ctx = await createCtx({ withDistDir: true });

    const healthRes = await fetch(`${ctx.baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as ApiSuccess<{ status: string }>;
    expect(healthJson.ok).toBe(true);
    expect(healthJson.data.status).toBe('ok');

    const notFoundRes = await fetch(`${ctx.baseUrl}/api/does-not-exist`);
    expect(notFoundRes.status).toBe(404);
    const notFoundJson = (await notFoundRes.json()) as ApiFailure;
    expect(notFoundJson.ok).toBe(false);
    expect(notFoundJson.error.code).toBe('NOT_FOUND');

    const spaAdminRes = await fetch(`${ctx.baseUrl}/admin`);
    expect(spaAdminRes.status).toBe(200);
    expect(await spaAdminRes.text()).toContain('SPA_INDEX');

    const spaRootRes = await fetch(`${ctx.baseUrl}/`);
    expect(spaRootRes.status).toBe(200);
    expect(await spaRootRes.text()).toContain('SPA_INDEX');
  });

  it('allows passwordless admin access when ADMIN_PASSWORD is not configured', async () => {
    const ctx = await createCtx({ password: '' });

    const statusRes = await fetch(`${ctx.baseUrl}/api/admin/auth/status`);
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as ApiSuccess<AdminAuthStatusResponse>;
    expect(statusJson.data).toEqual({ authRequired: false, authenticated: true });

    const presetsRes = await fetch(`${ctx.baseUrl}/api/admin/presets`);
    expect(presetsRes.status).toBe(200);

    const logoutRes = await fetch(`${ctx.baseUrl}/api/admin/auth/logout`, { method: 'POST' });
    expect(logoutRes.status).toBe(200);
  });

  it('enforces Bearer token auth, login, logout, and TTL expiration when password is configured', async () => {
    const ctx = await createCtx({ password: 'mahjong-secret', tokenTtlMs: 80 });

    const statusBefore = (await (
      await fetch(`${ctx.baseUrl}/api/admin/auth/status`)
    ).json()) as ApiSuccess<AdminAuthStatusResponse>;
    expect(statusBefore.data).toEqual({ authRequired: true, authenticated: false });

    // Unauthenticated admin access rejected
    const unauthRes = await fetch(`${ctx.baseUrl}/api/admin/presets`);
    expect(unauthRes.status).toBe(401);
    const unauthJson = (await unauthRes.json()) as ApiFailure;
    expect(unauthJson.error.code).toBe('UNAUTHORIZED');

    // Wrong password rejected
    const badLogin = await fetch(`${ctx.baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    expect(badLogin.status).toBe(401);

    // Correct password succeeds
    const okLogin = await fetch(`${ctx.baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'mahjong-secret' }),
    });
    expect(okLogin.status).toBe(200);
    const loginJson = (await okLogin.json()) as ApiSuccess<AdminLoginResponse>;
    const token = loginJson.data.token;
    expect(token.length).toBeGreaterThan(16);

    const authHeaders = { Authorization: `Bearer ${token}` };
    const statusAuthed = (await (
      await fetch(`${ctx.baseUrl}/api/admin/auth/status`, { headers: authHeaders })
    ).json()) as ApiSuccess<AdminAuthStatusResponse>;
    expect(statusAuthed.data).toEqual({ authRequired: true, authenticated: true });

    const authedPresets = await fetch(`${ctx.baseUrl}/api/admin/presets`, {
      headers: authHeaders,
    });
    expect(authedPresets.status).toBe(200);

    // Logout revokes token
    const logoutRes = await fetch(`${ctx.baseUrl}/api/admin/auth/logout`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await fetch(`${ctx.baseUrl}/api/admin/presets`, {
      headers: authHeaders,
    });
    expect(afterLogout.status).toBe(401);

    // TTL expiration test
    const login2 = (await (
      await fetch(`${ctx.baseUrl}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'mahjong-secret' }),
      })
    ).json()) as ApiSuccess<AdminLoginResponse>;
    await new Promise((r) => setTimeout(r, 110));

    const expiredRes = await fetch(`${ctx.baseUrl}/api/admin/presets`, {
      headers: { Authorization: `Bearer ${login2.data.token}` },
    });
    expect(expiredRes.status).toBe(401);
  });

  describe('Presets REST API', () => {
    let ctx: TestServerContext;

    beforeEach(async () => {
      ctx = await createCtx({ password: '' });
    });

    it('supports full preset lifecycle, builtin protection, validation, reorder, and default fallback', async () => {
      // Builtin readonly protection
      const patchBuiltin = await fetch(`${ctx.baseUrl}/api/admin/presets/henan_hun`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '改名' }),
      });
      expect(patchBuiltin.status).toBe(403);
      expect(((await patchBuiltin.json()) as ApiFailure).error.code).toBe(
        'BUILTIN_PRESET_READONLY',
      );

      const deleteBuiltin = await fetch(`${ctx.baseUrl}/api/admin/presets/henan_plain`, {
        method: 'DELETE',
      });
      expect(deleteBuiltin.status).toBe(403);

      // Invalid rule config rejected
      const badCreate = await fetch(`${ctx.baseUrl}/api/admin/presets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '非法配置',
          config: { ...HENAN_PLAIN_PRESET, enableHun: false, enableFourHunWin: true },
        }),
      });
      expect(badCreate.status).toBe(400);
      expect(((await badCreate.json()) as ApiFailure).error.code).toBe('INVALID_RULE_CONFIG');

      // Duplicate builtin preset
      const dupRes = await fetch(`${ctx.baseUrl}/api/admin/presets/henan_hun/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '自定义带混' }),
      });
      expect(dupRes.status).toBe(201);
      const dupJson = (await dupRes.json()) as ApiSuccess<DuplicatePresetResponse>;
      const customId = dupJson.data.preset.id;
      expect(dupJson.data.preset.isBuiltin).toBe(false);
      expect(dupJson.data.preset.config.presetId).toBe('custom');

      // Create another custom preset
      const createRes = await fetch(`${ctx.baseUrl}/api/admin/presets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '十六局大场',
          description: '长局竞技',
          config: { ...HENAN_HUN_PRESET, totalRounds: 16 },
        }),
      });
      expect(createRes.status).toBe(201);
      const createdId = ((await createRes.json()) as ApiSuccess<CreatePresetResponse>).data.preset
        .id;

      // Set default
      const setDefRes = await fetch(
        `${ctx.baseUrl}/api/admin/presets/${customId}/set-default`,
        { method: 'POST' },
      );
      expect(setDefRes.status).toBe(200);
      expect(
        ((await setDefRes.json()) as ApiSuccess<SetDefaultPresetResponse>).data.defaultPresetId,
      ).toBe(customId);

      // Disable default -> fallback to henan_hun
      const patchRes = await fetch(`${ctx.baseUrl}/api/admin/presets/${customId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      expect(patchRes.status).toBe(200);
      const patchJson = (await patchRes.json()) as ApiSuccess<UpdatePresetResponse>;
      expect(patchJson.data.defaultPresetId).toBe('henan_hun');
      expect(patchJson.data.fallbackToDefault).toBe(true);

      // Public endpoint hides disabled preset
      const pubRes = await fetch(`${ctx.baseUrl}/api/presets`);
      const pubJson = (await pubRes.json()) as ApiSuccess<PresetListPayload>;
      expect(pubJson.data.presets.some((p) => p.id === customId)).toBe(false);
      expect(pubJson.data.presets.some((p) => p.id === createdId)).toBe(true);

      // Reorder
      const reorderRes = await fetch(`${ctx.baseUrl}/api/admin/presets/reorder`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderedIds: [
            createdId,
            'henan_hun',
            'henan_plain',
            'henan_nowind',
            'mcr_standard',
            'mcr_casual',
            customId,
          ],
        }),
      });
      expect(reorderRes.status).toBe(200);
      const reorderedJson = (await reorderRes.json()) as ApiSuccess<PresetListPayload>;
      expect(reorderedJson.data.presets[0]?.id).toBe(createdId);

      // Delete custom preset
      const delRes = await fetch(`${ctx.baseUrl}/api/admin/presets/${customId}`, {
        method: 'DELETE',
      });
      expect(delRes.status).toBe(200);
      expect(((await delRes.json()) as ApiSuccess<DeletePresetResponse>).data.deletedId).toBe(
        customId,
      );
    });

    it('supports 5 builtin presets, MCR preset CRUD, duplicating builtin MCR preset, setDefault, and rejects invalid MCR/minFan configs', async () => {
      // Initial list has 5 builtin presets with henan_hun as default
      const initialRes = await fetch(`${ctx.baseUrl}/api/presets`);
      expect(initialRes.status).toBe(200);
      const initialJson = (await initialRes.json()) as ApiSuccess<PresetListPayload>;
      expect(initialJson.data.defaultPresetId).toBe('henan_hun');
      expect(initialJson.data.presets.map((p) => p.id)).toEqual([
        'henan_hun',
        'henan_plain',
        'henan_nowind',
        'mcr_standard',
        'mcr_casual',
      ]);

      // Builtin MCR presets are readonly
      const patchMcrBuiltin = await fetch(`${ctx.baseUrl}/api/admin/presets/mcr_standard`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '篡改国标' }),
      });
      expect(patchMcrBuiltin.status).toBe(403);
      expect(((await patchMcrBuiltin.json()) as ApiFailure).error.code).toBe(
        'BUILTIN_PRESET_READONLY',
      );

      const deleteMcrBuiltin = await fetch(`${ctx.baseUrl}/api/admin/presets/mcr_casual`, {
        method: 'DELETE',
      });
      expect(deleteMcrBuiltin.status).toBe(403);

      // Reject negative minFan and MCR constraint violations
      const badMinFan = await fetch(`${ctx.baseUrl}/api/admin/presets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '非法负番',
          config: { ...MCR_STANDARD_PRESET, minFan: -2 },
        }),
      });
      expect(badMinFan.status).toBe(400);
      expect(((await badMinFan.json()) as ApiFailure).error.code).toBe('INVALID_RULE_CONFIG');

      const badMcrHun = await fetch(`${ctx.baseUrl}/api/admin/presets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '国标非法开混',
          config: { ...MCR_STANDARD_PRESET, enableHun: true },
        }),
      });
      expect(badMcrHun.status).toBe(400);
      expect(((await badMcrHun.json()) as ApiFailure).error.code).toBe('INVALID_RULE_CONFIG');

      // Duplicate builtin MCR preset
      const dupMcrRes = await fetch(
        `${ctx.baseUrl}/api/admin/presets/mcr_standard/duplicate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: '国标8番定制版' }),
        },
      );
      expect(dupMcrRes.status).toBe(201);
      const dupMcrJson = (await dupMcrRes.json()) as ApiSuccess<DuplicatePresetResponse>;
      expect(dupMcrJson.data.preset.config.ruleSetId).toBe('mcr');
      expect(dupMcrJson.data.preset.config.minFan).toBe(8);

      // Create custom MCR preset with custom minFan
      const createMcrRes = await fetch(`${ctx.baseUrl}/api/admin/presets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '国标6番亲友局',
          description: '降低起胡门槛至6番',
          config: { ...MCR_STANDARD_PRESET, minFan: 6, totalRounds: 8 },
        }),
      });
      expect(createMcrRes.status).toBe(201);
      const createdMcr = (
        (await createMcrRes.json()) as ApiSuccess<CreatePresetResponse>
      ).data.preset;
      expect(createdMcr.config.minFan).toBe(6);

      // Set builtin MCR preset as site default
      const setDefRes = await fetch(
        `${ctx.baseUrl}/api/admin/presets/mcr_standard/set-default`,
        { method: 'POST' },
      );
      expect(setDefRes.status).toBe(200);
      expect(
        ((await setDefRes.json()) as ApiSuccess<SetDefaultPresetResponse>).data.defaultPresetId,
      ).toBe('mcr_standard');

      // Update custom MCR preset minFan
      const updateMcrRes = await fetch(`${ctx.baseUrl}/api/admin/presets/${createdMcr.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: { ...MCR_STANDARD_PRESET, minFan: 10 },
        }),
      });
      expect(updateMcrRes.status).toBe(200);
      const updatedMcr = (
        (await updateMcrRes.json()) as ApiSuccess<UpdatePresetResponse>
      ).data.preset;
      expect(updatedMcr.config.minFan).toBe(10);
    });

    it('allows toggling builtin preset enabled via PUT/PATCH, blocks readonly field edits, auto-falls back default, and prevents disabling last enabled preset', async () => {
      // Editing name/config on builtin via PUT or PATCH still returns BUILTIN_PRESET_READONLY
      const putNameRes = await fetch(`${ctx.baseUrl}/api/admin/presets/henan_hun`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '非法改名', enabled: false }),
      });
      expect(putNameRes.status).toBe(403);
      expect(((await putNameRes.json()) as ApiFailure).error.code).toBe(
        'BUILTIN_PRESET_READONLY',
      );

      const patchConfigRes = await fetch(`${ctx.baseUrl}/api/admin/presets/mcr_standard`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: { ...MCR_STANDARD_PRESET, minFan: 2 } }),
      });
      expect(patchConfigRes.status).toBe(403);
      expect(((await patchConfigRes.json()) as ApiFailure).error.code).toBe(
        'BUILTIN_PRESET_READONLY',
      );

      // Disabling default builtin preset henan_hun via PUT succeeds and falls back to henan_plain
      const disableDefaultRes = await fetch(`${ctx.baseUrl}/api/admin/presets/henan_hun`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      expect(disableDefaultRes.status).toBe(200);
      const disableDefaultJson = (await disableDefaultRes.json()) as ApiSuccess<UpdatePresetResponse>;
      expect(disableDefaultJson.data.preset.enabled).toBe(false);
      expect(disableDefaultJson.data.fallbackToDefault).toBe(true);
      expect(disableDefaultJson.data.defaultPresetId).toBe('henan_plain');

      // Public /api/presets hides disabled builtin preset
      const pubRes = await fetch(`${ctx.baseUrl}/api/presets`);
      const pubJson = (await pubRes.json()) as ApiSuccess<PresetListPayload>;
      expect(pubJson.data.defaultPresetId).toBe('henan_plain');
      expect(pubJson.data.presets.some((p) => p.id === 'henan_hun')).toBe(false);

      // Disabled builtin preset cannot be set as default
      const setDisabledDefault = await fetch(
        `${ctx.baseUrl}/api/admin/presets/henan_hun/set-default`,
        { method: 'POST' },
      );
      expect(setDisabledDefault.status).toBe(409);
      expect(((await setDisabledDefault.json()) as ApiFailure).error.code).toBe(
        'PRESET_DISABLED',
      );

      // Disable 3 more presets via PATCH until only mcr_casual remains enabled
      for (const id of ['henan_plain', 'henan_nowind', 'mcr_standard']) {
        const res = await fetch(`${ctx.baseUrl}/api/admin/presets/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: false }),
        });
        expect(res.status).toBe(200);
      }

      // Disabling the last remaining enabled preset is rejected with BAD_REQUEST
      const disableLastRes = await fetch(`${ctx.baseUrl}/api/admin/presets/mcr_casual`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      expect(disableLastRes.status).toBe(400);
      const disableLastErr = (await disableLastRes.json()) as ApiFailure;
      expect(disableLastErr.error.code).toBe('BAD_REQUEST');
      expect(disableLastErr.error.message).toContain('至少需要保留一个启用的玩法预设');

      // Re-enable henan_hun via PUT
      const reEnableRes = await fetch(`${ctx.baseUrl}/api/admin/presets/henan_hun`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
      expect(reEnableRes.status).toBe(200);
      expect(
        ((await reEnableRes.json()) as ApiSuccess<UpdatePresetResponse>).data.preset.enabled,
      ).toBe(true);
    });
  });

  describe('BGM Batch Upload, Management & Range Streaming', () => {
    let ctx: TestServerContext;

    beforeEach(async () => {
      ctx = await createCtx({ password: '', maxBgmFileSizeBytes: 1024 });
    });

    it('handles partial-success batch upload, rename/disable/reorder, HTTP Range 206 streaming, and delete cleanup', async () => {
      const mp3Bytes = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ');
      const wavBytes = Buffer.from('RIFF____WAVEfmt_TEST_WAV_DATA');
      const oggBytes = Buffer.from('OggS_TEST_OGG_DATA');
      const oversizedBytes = Buffer.alloc(1025, 0x41);

      const form = new FormData();
      form.append('files', new Blob([mp3Bytes], { type: 'audio/mpeg' }), 'track-one.mp3');
      form.append('files', new Blob([wavBytes], { type: 'audio/wav' }), 'track-two.wav');
      form.append('files', new Blob([oggBytes], { type: 'audio/ogg' }), 'track-three.ogg');
      form.append('files', new Blob(['not audio'], { type: 'text/plain' }), 'notes.txt');
      form.append('files', new Blob(['spoofed'], { type: 'text/plain' }), 'spoof.mp3');
      form.append('files', new Blob([oversizedBytes], { type: 'audio/mpeg' }), 'huge.mp3');

      const uploadRes = await fetch(`${ctx.baseUrl}/api/admin/bgm/upload`, {
        method: 'POST',
        body: form,
      });
      expect(uploadRes.status).toBe(200);
      const uploadJson = (await uploadRes.json()) as ApiSuccess<BgmBatchUploadResult>;

      expect(uploadJson.data.uploaded).toHaveLength(3);
      expect(uploadJson.data.failed).toHaveLength(3);

      const failedByName = new Map(uploadJson.data.failed.map((f) => [f.filename, f.code]));
      expect(failedByName.get('notes.txt')).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect(failedByName.get('spoof.mp3')).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect(failedByName.get('huge.mp3')).toBe('FILE_TOO_LARGE');

      // Temp upload dir should have no leftover files
      const tempEntries = await fs.readdir(ctx.uploadTempDir).catch(() => []);
      expect(tempEntries).toHaveLength(0);

      const [t1, t2, t3] = uploadJson.data.uploaded;

      // Full stream (200 OK)
      const fullStreamRes = await fetch(`${ctx.baseUrl}${t1.streamUrl}`);
      expect(fullStreamRes.status).toBe(200);
      expect(fullStreamRes.headers.get('accept-ranges')).toBe('bytes');
      expect(fullStreamRes.headers.get('content-type')).toBe('audio/mpeg');
      expect(fullStreamRes.headers.get('content-length')).toBe(String(mp3Bytes.length));
      expect(Buffer.from(await fullStreamRes.arrayBuffer())).toEqual(mp3Bytes);

      // Partial Range stream (206 Partial Content)
      const rangeRes = await fetch(`${ctx.baseUrl}${t1.streamUrl}`, {
        headers: { Range: 'bytes=5-14' },
      });
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get('accept-ranges')).toBe('bytes');
      expect(rangeRes.headers.get('content-type')).toBe('audio/mpeg');
      expect(rangeRes.headers.get('content-range')).toBe(`bytes 5-14/${mp3Bytes.length}`);
      expect(rangeRes.headers.get('content-length')).toBe('10');
      expect(Buffer.from(await rangeRes.arrayBuffer())).toEqual(mp3Bytes.subarray(5, 15));

      // Out-of-bounds Range (416)
      const badRangeRes = await fetch(`${ctx.baseUrl}${t1.streamUrl}`, {
        headers: { Range: 'bytes=9999-' },
      });
      expect(badRangeRes.status).toBe(416);

      // Update track title & disable t2
      const patchRes = await fetch(`${ctx.baseUrl}/api/admin/bgm/${t2.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '重命名曲目', enabled: false }),
      });
      expect(patchRes.status).toBe(200);
      const patchJson = (await patchRes.json()) as ApiSuccess<UpdateBgmTrackResponse>;
      expect(patchJson.data.track.title).toBe('重命名曲目');
      expect(patchJson.data.track.enabled).toBe(false);

      // Public /api/bgm excludes disabled t2
      const pubBgm = (await (
        await fetch(`${ctx.baseUrl}/api/bgm`)
      ).json()) as ApiSuccess<BgmListPayload>;
      expect(pubBgm.data.tracks.map((t) => t.id)).toEqual([t1.id, t3.id]);

      // Reorder
      const reorderRes = await fetch(`${ctx.baseUrl}/api/admin/bgm/reorder`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedIds: [t3.id, t2.id, t1.id] }),
      });
      expect(reorderRes.status).toBe(200);
      const reorderJson = (await reorderRes.json()) as ApiSuccess<BgmListPayload>;
      expect(reorderJson.data.tracks.map((t) => t.id)).toEqual([t3.id, t2.id, t1.id]);

      // Delete t1 cleans up disk file and subsequent stream returns 404
      const delRes = await fetch(`${ctx.baseUrl}/api/admin/bgm/${t1.id}`, {
        method: 'DELETE',
      });
      expect(delRes.status).toBe(200);
      expect(((await delRes.json()) as ApiSuccess<DeleteBgmTrackResponse>).data.deletedId).toBe(
        t1.id,
      );

      const streamAfterDel = await fetch(`${ctx.baseUrl}${t1.streamUrl}`);
      expect(streamAfterDel.status).toBe(404);
      const diskFiles = await fs.readdir(ctx.bgmAudioDir);
      expect(diskFiles.some((f) => f.startsWith(t1.id))).toBe(false);
    });
  });
});
