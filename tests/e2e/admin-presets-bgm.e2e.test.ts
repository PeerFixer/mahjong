import fs from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { HENAN_HUN_PRESET, HENAN_PLAIN_PRESET } from '../../src/core';
import {
  BGM_MAX_FILE_SIZE_BYTES,
  type AdminAuthStatusResponse,
  type AdminLoginResponse,
  type ApiFailure,
  type ApiSuccess,
  type BgmBatchUploadResult,
  type BgmListPayload,
  type CreatePresetResponse,
  type DeleteBgmTrackResponse,
  type DeletePresetResponse,
  type DuplicatePresetResponse,
  type PresetListPayload,
  type SetDefaultPresetResponse,
  type UpdateBgmTrackResponse,
  type UpdatePresetResponse,
} from '../../src/protocol';
import { E2EWsClient, startE2EServer, type E2EServerHandle } from './helpers';

describe('E2E: Admin Auth, Restart Persistence, Presets Lifecycle & BGM Streaming', () => {
  const handles: E2EServerHandle[] = [];
  const tempRootsToClean: string[] = [];
  const openClients: E2EWsClient[] = [];

  afterEach(async () => {
    for (const c of openClients) {
      c.close();
    }
    openClients.length = 0;

    while (handles.length > 0) {
      const h = handles.pop()!;
      await h.close();
    }
    while (tempRootsToClean.length > 0) {
      const dir = tempRootsToClean.pop()!;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('a) verifies passwordless mode, password-protected auth flow, and full data persistence across server restarts', async () => {
    // 1. Passwordless mode when ADMIN_PASSWORD is not set
    const passwordless = await startE2EServer({ adminPassword: '' });
    handles.push(passwordless);

    const statusNoAuth = (await (
      await fetch(`${passwordless.baseUrl}/api/admin/auth/status`)
    ).json()) as ApiSuccess<AdminAuthStatusResponse>;
    expect(statusNoAuth.ok).toBe(true);
    expect(statusNoAuth.data).toEqual({ authRequired: false, authenticated: true });

    const directAdminRead = await fetch(`${passwordless.baseUrl}/api/admin/presets`);
    expect(directAdminRead.status).toBe(200);
    await passwordless.close();
    handles.pop();

    // 2. Password-protected mode + persistence across restart
    const server1 = await startE2EServer({ adminPassword: 'e2e-admin-secret' });
    handles.push(server1);
    tempRootsToClean.push(server1.rootTmpDir);

    const statusBefore = (await (
      await fetch(`${server1.baseUrl}/api/admin/auth/status`)
    ).json()) as ApiSuccess<AdminAuthStatusResponse>;
    expect(statusBefore.data).toEqual({ authRequired: true, authenticated: false });

    // Unauthenticated write operations rejected
    const unauthCreate = await fetch(`${server1.baseUrl}/api/admin/presets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '未鉴权预设', config: HENAN_HUN_PRESET }),
    });
    expect(unauthCreate.status).toBe(401);
    expect(((await unauthCreate.json()) as ApiFailure).error.code).toBe('UNAUTHORIZED');

    // Wrong password rejected
    const badLogin = await fetch(`${server1.baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    expect(badLogin.status).toBe(401);

    // Valid login issues Bearer token
    const goodLogin = await fetch(`${server1.baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'e2e-admin-secret' }),
    });
    expect(goodLogin.status).toBe(200);
    const { token } = ((await goodLogin.json()) as ApiSuccess<AdminLoginResponse>).data;
    const authHeaders = { Authorization: `Bearer ${token}` };

    // Create custom preset & set as global default
    const createPresetRes = await fetch(`${server1.baseUrl}/api/admin/presets`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '持久化测试预设',
        description: '重启后应保留',
        config: { ...HENAN_HUN_PRESET, baseScore: 7, totalRounds: 4 },
      }),
    });
    expect(createPresetRes.status).toBe(201);
    const createdPreset = (
      (await createPresetRes.json()) as ApiSuccess<CreatePresetResponse>
    ).data.preset;

    const setDefRes = await fetch(
      `${server1.baseUrl}/api/admin/presets/${createdPreset.id}/set-default`,
      { method: 'POST', headers: authHeaders },
    );
    expect(setDefRes.status).toBe(200);

    // Disable a builtin preset to verify builtin disabled state persists across restart
    const disableBuiltinRes = await fetch(`${server1.baseUrl}/api/admin/presets/henan_plain`, {
      method: 'PATCH',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    expect(disableBuiltinRes.status).toBe(200);

    // Upload a BGM track & rename it
    const bgmBytes = Buffer.from('ID3_PERSISTENCE_AUDIO_PAYLOAD_1234567890');
    const form = new FormData();
    form.append('files', new Blob([bgmBytes], { type: 'audio/mpeg' }), 'persist-bgm.mp3');
    const uploadRes = await fetch(`${server1.baseUrl}/api/admin/bgm/upload`, {
      method: 'POST',
      headers: authHeaders,
      body: form,
    });
    expect(uploadRes.status).toBe(200);
    const uploadedTrack = (
      (await uploadRes.json()) as ApiSuccess<BgmBatchUploadResult>
    ).data.uploaded[0];
    expect(uploadedTrack).toBeDefined();

    const renameRes = await fetch(`${server1.baseUrl}/api/admin/bgm/${uploadedTrack.id}`, {
      method: 'PATCH',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '重启保留曲目' }),
    });
    expect(renameRes.status).toBe(200);

    // Logout revokes token
    const logoutRes = await fetch(`${server1.baseUrl}/api/admin/auth/logout`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(logoutRes.status).toBe(200);
    const afterLogout = await fetch(`${server1.baseUrl}/api/admin/presets`, {
      headers: authHeaders,
    });
    expect(afterLogout.status).toBe(401);

    // Shut down Server 1 while keeping dataDir on disk
    const persistedDataDir = server1.paths.dataDir;
    await server1.close({ keepDataDir: true });
    handles.pop();

    // Start Server 2 on the SAME dataDir
    const server2 = await startE2EServer({
      dataDir: persistedDataDir,
      adminPassword: 'e2e-admin-secret',
    });
    handles.push(server2);

    // Verify public endpoints reflect persisted presets, defaultPresetId, disabled builtins, and BGM
    const pubPresets = (
      (await (await fetch(`${server2.baseUrl}/api/presets`)).json()) as ApiSuccess<PresetListPayload>
    ).data;
    expect(pubPresets.defaultPresetId).toBe(createdPreset.id);
    expect(pubPresets.presets.some((p) => p.id === 'henan_plain')).toBe(false);
    const foundPreset = pubPresets.presets.find((p) => p.id === createdPreset.id);
    expect(foundPreset).toBeDefined();
    expect(foundPreset?.name).toBe('持久化测试预设');
    expect(foundPreset?.config.baseScore).toBe(7);

    const pubBgm = (
      (await (await fetch(`${server2.baseUrl}/api/bgm`)).json()) as ApiSuccess<BgmListPayload>
    ).data;
    expect(pubBgm.tracks).toHaveLength(1);
    expect(pubBgm.tracks[0].id).toBe(uploadedTrack.id);
    expect(pubBgm.tracks[0].title).toBe('重启保留曲目');

    // Verify audio stream still serves exact bytes after restart
    const streamRes = await fetch(`${server2.baseUrl}${uploadedTrack.streamUrl}`);
    expect(streamRes.status).toBe(200);
    expect(Buffer.from(await streamRes.arrayBuffer())).toEqual(bgmBytes);

    // Verify a newly created WS room on Server 2 automatically selects the persisted default preset
    const host = await E2EWsClient.connect(server2.wsUrl);
    openClients.push(host);
    host.send({
      type: 'room.create',
      payload: { playerToken: 'persist-host-1', nickname: '重启验证房主' },
    });
    const joined = await host.waitForType('room.joined');
    expect(joined.payload.roomState.selectedPresetId).toBe(createdPreset.id);
    expect(joined.payload.roomState.config.baseScore).toBe(7);
  });

  it('b) verifies preset lifecycle: builtin protection, duplicate, CRUD/toggle/reorder, default fallback, and running-room isolation', async () => {
    const srv = await startE2EServer({ adminPassword: '', aiDelayMs: 0 });
    handles.push(srv);

    // Builtin 3 presets cannot be edited or deleted
    for (const builtinId of ['henan_hun', 'henan_plain', 'henan_nowind']) {
      const patchRes = await fetch(`${srv.baseUrl}/api/admin/presets/${builtinId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '非法修改' }),
      });
      expect(patchRes.status).toBe(403);
      expect(((await patchRes.json()) as ApiFailure).error.code).toBe(
        'BUILTIN_PRESET_READONLY',
      );

      const delRes = await fetch(`${srv.baseUrl}/api/admin/presets/${builtinId}`, {
        method: 'DELETE',
      });
      expect(delRes.status).toBe(403);
      expect(((await delRes.json()) as ApiFailure).error.code).toBe(
        'BUILTIN_PRESET_READONLY',
      );
    }

    // Duplicate builtin preset succeeds
    const dupRes = await fetch(`${srv.baseUrl}/api/admin/presets/henan_hun/duplicate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '房主开局专用预设' }),
    });
    expect(dupRes.status).toBe(201);
    const dupPreset = (
      (await dupRes.json()) as ApiSuccess<DuplicatePresetResponse>
    ).data.preset;
    expect(dupPreset.isBuiltin).toBe(false);
    expect(dupPreset.config.presetId).toBe('custom');

    // Update duplicated preset config (baseScore=3, enableXiaPao=false)
    const editRes = await fetch(`${srv.baseUrl}/api/admin/presets/${dupPreset.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: {
          ...dupPreset.config,
          baseScore: 3,
          enableXiaPao: false,
          matchMode: 'fixed',
          totalRounds: 4,
        },
      }),
    });
    expect(editRes.status).toBe(200);

    // Invalid rule config rejected
    const invalidRes = await fetch(`${srv.baseUrl}/api/admin/presets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '无混四混冲突',
        config: { ...HENAN_PLAIN_PRESET, enableHun: false, enableFourHunWin: true },
      }),
    });
    expect(invalidRes.status).toBe(400);
    expect(((await invalidRes.json()) as ApiFailure).error.code).toBe('INVALID_RULE_CONFIG');

    // Set dupPreset as global default
    const setDef1 = await fetch(`${srv.baseUrl}/api/admin/presets/${dupPreset.id}/set-default`, {
      method: 'POST',
    });
    expect(setDef1.status).toBe(200);
    expect(
      ((await setDef1.json()) as ApiSuccess<SetDefaultPresetResponse>).data.defaultPresetId,
    ).toBe(dupPreset.id);

    // Start a real WS room using this default preset
    const host = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(host);
    host.send({
      type: 'room.create',
      payload: { playerToken: 'iso-host', nickname: '隔离验证房主' },
    });
    const hostJoined = await host.waitForType('room.joined');
    expect(hostJoined.payload.roomState.selectedPresetId).toBe(dupPreset.id);
    expect(hostJoined.payload.roomState.config.baseScore).toBe(3);
    expect(hostJoined.payload.roomState.config.enableXiaPao).toBe(false);

    host.send({ type: 'room.fill_bots', payload: {} });
    await host.waitForType('room.state');
    host.send({ type: 'room.start_match', payload: {} });
    const firstGameState = await host.waitForType('game.state');
    expect(firstGameState.payload.view.config.baseScore).toBe(3);
    expect(firstGameState.payload.view.config.enableXiaPao).toBe(false);

    // Admin modifies the preset while the room is actively playing
    const mutateRes = await fetch(`${srv.baseUrl}/api/admin/presets/${dupPreset.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: { ...HENAN_HUN_PRESET, baseScore: 99, enableXiaPao: true },
      }),
    });
    expect(mutateRes.status).toBe(200);

    // Reorder presets
    const reorderRes = await fetch(`${srv.baseUrl}/api/admin/presets/reorder`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderedIds: [
          dupPreset.id,
          'henan_nowind',
          'henan_plain',
          'henan_hun',
          'mcr_standard',
          'mcr_casual',
        ],
      }),
    });
    expect(reorderRes.status).toBe(200);
    const reordered = ((await reorderRes.json()) as ApiSuccess<PresetListPayload>).data;
    expect(reordered.presets[0].id).toBe(dupPreset.id);

    // Disabling default preset auto-falls back to the first remaining enabled preset in order (henan_nowind)
    const disableDefRes = await fetch(`${srv.baseUrl}/api/admin/presets/${dupPreset.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    expect(disableDefRes.status).toBe(200);
    const disableData = ((await disableDefRes.json()) as ApiSuccess<UpdatePresetResponse>).data;
    expect(disableData.defaultPresetId).toBe('henan_nowind');
    expect(disableData.fallbackToDefault).toBe(true);

    // Re-enable, set default again, then delete -> auto-falls back to first remaining enabled preset (henan_nowind)
    await fetch(`${srv.baseUrl}/api/admin/presets/${dupPreset.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    await fetch(`${srv.baseUrl}/api/admin/presets/${dupPreset.id}/set-default`, {
      method: 'POST',
    });
    const delDefRes = await fetch(`${srv.baseUrl}/api/admin/presets/${dupPreset.id}`, {
      method: 'DELETE',
    });
    expect(delDefRes.status).toBe(200);
    const delData = ((await delDefRes.json()) as ApiSuccess<DeletePresetResponse>).data;
    expect(delData.deletedId).toBe(dupPreset.id);
    expect(delData.defaultPresetId).toBe('henan_nowind');
    expect(delData.fallbackToDefault).toBe(true);

    // Running room MUST remain completely unaffected (still baseScore=3, enableXiaPao=false)
    const hostAction = firstGameState.payload.view.legalActions[0];
    host.send({ type: 'game.submit_action', payload: { action: hostAction } });
    const nextGameState = await host.waitForType('game.state');
    expect(nextGameState.payload.view.config.baseScore).toBe(3);
    expect(nextGameState.payload.view.config.enableXiaPao).toBe(false);

    // Meanwhile, a brand new room picks up the fallback global default 'henan_nowind'
    const host2 = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(host2);
    host2.send({
      type: 'room.create',
      payload: { playerToken: 'iso-host-2', nickname: '新房间房主' },
    });
    const joined2 = await host2.waitForType('room.joined');
    expect(joined2.payload.roomState.selectedPresetId).toBe('henan_nowind');
    expect(joined2.payload.roomState.config.baseScore).toBe(HENAN_HUN_PRESET.baseScore);
  });

  it('c) verifies BGM batch upload (valid mp3/wav/ogg + invalid format + real >20MB rejection), Range 206 streaming, and delete disk cleanup', async () => {
    const srv = await startE2EServer({ adminPassword: '' });
    handles.push(srv);

    const mp3Data = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz');
    const wavData = Buffer.from('RIFF____WAVEfmt_E2E_WAV_CONTENT_DATA');
    const oggData = Buffer.from('OggS_E2E_OGG_CONTENT_DATA');
    const over20MbData = Buffer.alloc(BGM_MAX_FILE_SIZE_BYTES + 1, 0x55);

    const form = new FormData();
    form.append('files', new Blob([mp3Data], { type: 'audio/mpeg' }), '欢乐麻将背景音乐.mp3');
    form.append('files', new Blob([wavData], { type: 'audio/wav' }), 'bgm-beta.wav');
    form.append('files', new Blob([oggData], { type: 'audio/ogg' }), 'bgm-gamma.ogg');
    form.append('files', new Blob(['invalid text'], { type: 'text/plain' }), 'readme.txt');
    form.append('files', new Blob(['fake mp3'], { type: 'application/octet-stream' }), 'fake.mp3');
    form.append('files', new Blob([over20MbData], { type: 'audio/mpeg' }), 'oversized-20mb.mp3');

    const uploadRes = await fetch(`${srv.baseUrl}/api/admin/bgm/upload`, {
      method: 'POST',
      body: form,
    });
    expect(uploadRes.status).toBe(200);
    const uploadResult = (
      (await uploadRes.json()) as ApiSuccess<BgmBatchUploadResult>
    ).data;

    expect(uploadResult.uploaded).toHaveLength(3);
    expect(uploadResult.failed).toHaveLength(3);

    const uploadedFormats = uploadResult.uploaded.map((t) => t.format).sort();
    expect(uploadedFormats).toEqual(['mp3', 'ogg', 'wav']);

    const mp3Uploaded = uploadResult.uploaded.find((t) => t.format === 'mp3')!;
    expect(mp3Uploaded.originalFilename).toBe('欢乐麻将背景音乐.mp3');
    expect(mp3Uploaded.title).toBe('欢乐麻将背景音乐');

    const failedMap = new Map(uploadResult.failed.map((f) => [f.filename, f.code]));
    expect(failedMap.get('readme.txt')).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(failedMap.get('fake.mp3')).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(failedMap.get('oversized-20mb.mp3')).toBe('FILE_TOO_LARGE');

    // Temp directory must have zero leftover temp files
    const leftoverTemp = await fs.readdir(srv.uploadTempDir).catch(() => []);
    expect(leftoverTemp).toHaveLength(0);

    const mp3Track = uploadResult.uploaded.find((t) => t.format === 'mp3')!;
    const wavTrack = uploadResult.uploaded.find((t) => t.format === 'wav')!;
    const oggTrack = uploadResult.uploaded.find((t) => t.format === 'ogg')!;

    // Full stream (200 OK)
    const fullRes = await fetch(`${srv.baseUrl}${mp3Track.streamUrl}`);
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers.get('accept-ranges')).toBe('bytes');
    expect(fullRes.headers.get('content-type')).toBe('audio/mpeg');
    expect(fullRes.headers.get('content-length')).toBe(String(mp3Data.length));
    expect(Buffer.from(await fullRes.arrayBuffer())).toEqual(mp3Data);

    // Partial HTTP Range stream (206 Partial Content)
    const rangeRes = await fetch(`${srv.baseUrl}${mp3Track.streamUrl}`, {
      headers: { Range: 'bytes=10-29' },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('accept-ranges')).toBe('bytes');
    expect(rangeRes.headers.get('content-type')).toBe('audio/mpeg');
    expect(rangeRes.headers.get('content-range')).toBe(`bytes 10-29/${mp3Data.length}`);
    expect(rangeRes.headers.get('content-length')).toBe('20');
    expect(Buffer.from(await rangeRes.arrayBuffer())).toEqual(mp3Data.subarray(10, 30));

    // Rename, disable wavTrack, and reorder
    const patchRes = await fetch(`${srv.baseUrl}/api/admin/bgm/${wavTrack.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '已停用曲目', enabled: false }),
    });
    expect(patchRes.status).toBe(200);
    expect(
      ((await patchRes.json()) as ApiSuccess<UpdateBgmTrackResponse>).data.track.enabled,
    ).toBe(false);

    const reorderRes = await fetch(`${srv.baseUrl}/api/admin/bgm/reorder`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderedIds: [oggTrack.id, mp3Track.id, wavTrack.id] }),
    });
    expect(reorderRes.status).toBe(200);

    // Public list excludes disabled wavTrack and follows new order
    const pubBgm = (
      (await (await fetch(`${srv.baseUrl}/api/bgm`)).json()) as ApiSuccess<BgmListPayload>
    ).data;
    expect(pubBgm.tracks.map((t) => t.id)).toEqual([oggTrack.id, mp3Track.id]);

    // Delete mp3Track -> cleans up disk file and returns 404 on stream
    const diskBefore = await fs.readdir(srv.paths.bgmAudioDir);
    expect(diskBefore.some((f) => f.startsWith(mp3Track.id))).toBe(true);

    const delRes = await fetch(`${srv.baseUrl}/api/admin/bgm/${mp3Track.id}`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(200);
    expect(((await delRes.json()) as ApiSuccess<DeleteBgmTrackResponse>).data.deletedId).toBe(
      mp3Track.id,
    );

    const diskAfter = await fs.readdir(srv.paths.bgmAudioDir);
    expect(diskAfter.some((f) => f.startsWith(mp3Track.id))).toBe(false);

    const streamAfterDel = await fetch(`${srv.baseUrl}${mp3Track.streamUrl}`);
    expect(streamAfterDel.status).toBe(404);
  });
});
