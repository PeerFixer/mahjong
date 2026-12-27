import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import {
  BGM_MAX_FILE_SIZE_BYTES,
  type BgmAudioFormat,
  type BgmTrackMeta,
  type BgmUploadFailure,
  type CreatePresetRequest,
  type DuplicatePresetRequest,
  type ReorderBgmTracksRequest,
  type ReorderPresetsRequest,
  type UpdateBgmTrackRequest,
  type UpdatePresetRequest,
} from '../../protocol';
import { extractBearerToken } from '../auth/admin-auth';
import { ServerProtocolError } from '../storage/store-error';
import type { AdminAuth, BgmStore, PresetStore } from '../types';

const EXTENSION_TO_FORMAT: Readonly<Record<string, BgmAudioFormat>> = {
  '.mp3': 'mp3',
  '.wav': 'wav',
  '.ogg': 'ogg',
};

const FORMAT_ALLOWED_MIMES: Readonly<Record<BgmAudioFormat, ReadonlySet<string>>> = {
  mp3: new Set(['audio/mpeg', 'audio/mp3', 'audio/x-mpeg', 'audio/x-mp3']),
  wav: new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave']),
  ogg: new Set(['audio/ogg', 'application/ogg', 'audio/x-ogg', 'audio/opus']),
};

const FORMAT_CANONICAL_MIME: Readonly<Record<BgmAudioFormat, string>> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
};

function paramAsString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? '';
  }
  return value ?? '';
}

function detectAudioFormat(filename: string, rawMimeType: string): BgmAudioFormat | null {
  const ext = path.extname(filename).toLowerCase();
  const format = EXTENSION_TO_FORMAT[ext];
  if (!format) {
    return null;
  }
  const normalizedMime = rawMimeType.toLowerCase().split(';')[0].trim();
  const allowedMimes = FORMAT_ALLOWED_MIMES[format];
  if (!allowedMimes.has(normalizedMime)) {
    return null;
  }
  return format;
}

export interface AdminRoutesDeps {
  readonly presetStore: PresetStore;
  readonly bgmStore: BgmStore;
  readonly adminAuth: AdminAuth;
  readonly bgmUploadTempDir?: string;
  readonly maxBgmFileSizeBytes?: number;
}

export function createAdminRouter(deps: AdminRoutesDeps): Router {
  const { presetStore, bgmStore, adminAuth } = deps;
  const maxBgmFileSizeBytes =
    typeof deps.maxBgmFileSizeBytes === 'number' && deps.maxBgmFileSizeBytes > 0
      ? deps.maxBgmFileSizeBytes
      : BGM_MAX_FILE_SIZE_BYTES;
  const uploadTempDir =
    deps.bgmUploadTempDir ?? path.join(os.tmpdir(), 'mahjong-bgm-uploads');

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      try {
        fs.mkdirSync(uploadTempDir, { recursive: true });
        cb(null, uploadTempDir);
      } catch (err) {
        cb(err as Error, uploadTempDir);
      }
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '');
      const tempName = `upload_${Date.now()}_${randomBytes(8).toString('hex')}${ext}`;
      cb(null, tempName);
    },
  });

  const upload = multer({
    storage,
    defParamCharset: 'utf8',
  });
  const router = Router();

  // --------------------------------------------------------------------------
  // Auth (public status & login)
  // --------------------------------------------------------------------------

  router.get('/auth/status', (req, res) => {
    const token = extractBearerToken(req);
    res.status(200).json({
      ok: true,
      data: adminAuth.getStatus(token),
    });
  });

  router.post('/auth/login', (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body.password !== 'string') {
      throw new ServerProtocolError('BAD_REQUEST', '请输入管理员口令');
    }

    const result = adminAuth.login(body.password);
    if (!result) {
      throw new ServerProtocolError('UNAUTHORIZED', '管理员口令错误');
    }

    res.status(200).json({ ok: true, data: result });
  });

  // --------------------------------------------------------------------------
  // Auth guard for all remaining /api/admin/* endpoints
  // --------------------------------------------------------------------------

  router.use(adminAuth.requireAuthMiddleware());

  router.post('/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    adminAuth.logout(token);
    res.status(200).json({
      ok: true,
      data: { loggedOut: true },
    });
  });

  // --------------------------------------------------------------------------
  // Presets management
  // --------------------------------------------------------------------------

  router.get('/presets', async (_req, res) => {
    const data = await presetStore.listAll();
    res.status(200).json({ ok: true, data });
  });

  router.post('/presets', async (req, res) => {
    const preset = await presetStore.create(req.body as CreatePresetRequest);
    res.status(201).json({ ok: true, data: { preset } });
  });

  router.put('/presets/reorder', async (req, res) => {
    const body = req.body as Partial<ReorderPresetsRequest> | undefined;
    if (!body || !Array.isArray(body.orderedIds)) {
      throw new ServerProtocolError('BAD_REQUEST', 'orderedIds 必须为字符串数组');
    }
    const data = await presetStore.reorder(body.orderedIds);
    res.status(200).json({ ok: true, data });
  });

  router.post('/presets/:id/duplicate', async (req, res) => {
    const id = paramAsString(req.params.id);
    const preset = await presetStore.duplicate(id, req.body as DuplicatePresetRequest | undefined);
    res.status(201).json({ ok: true, data: { preset } });
  });

  router.post('/presets/:id/set-default', async (req, res) => {
    const id = paramAsString(req.params.id);
    const data = await presetStore.setDefault(id);
    res.status(200).json({ ok: true, data });
  });

  router.patch('/presets/:id', async (req, res) => {
    const id = paramAsString(req.params.id);
    const data = await presetStore.update(id, req.body as UpdatePresetRequest);
    res.status(200).json({ ok: true, data });
  });

  router.put('/presets/:id', async (req, res) => {
    const id = paramAsString(req.params.id);
    const data = await presetStore.update(id, req.body as UpdatePresetRequest);
    res.status(200).json({ ok: true, data });
  });

  router.delete('/presets/:id', async (req, res) => {
    const id = paramAsString(req.params.id);
    const data = await presetStore.remove(id);
    res.status(200).json({ ok: true, data });
  });

  // --------------------------------------------------------------------------
  // BGM library management
  // --------------------------------------------------------------------------

  router.get('/bgm', async (_req, res) => {
    const tracks = await bgmStore.listAll();
    res.status(200).json({ ok: true, data: { tracks } });
  });

  router.post('/bgm/upload', upload.array('files'), async (req, res) => {
    const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];
    if (files.length === 0) {
      throw new ServerProtocolError('BAD_REQUEST', '请至少选择一个音频文件');
    }

    const uploaded: BgmTrackMeta[] = [];
    const failed: BgmUploadFailure[] = [];

    for (const file of files) {
      const originalFilename = file.originalname || 'unknown';
      const format = detectAudioFormat(originalFilename, file.mimetype || '');

      if (!format) {
        await fsp.unlink(file.path).catch(() => {});
        failed.push({
          filename: originalFilename,
          code: 'UNSUPPORTED_MEDIA_TYPE',
          message: '仅支持 mp3、wav、ogg 格式的音频文件',
        });
        continue;
      }

      if (file.size > maxBgmFileSizeBytes) {
        await fsp.unlink(file.path).catch(() => {});
        failed.push({
          filename: originalFilename,
          code: 'FILE_TOO_LARGE',
          message: `文件大小超过上限（最大 ${Math.round(maxBgmFileSizeBytes / (1024 * 1024) * 100) / 100} MB）`,
        });
        continue;
      }

      if (file.size <= 0) {
        await fsp.unlink(file.path).catch(() => {});
        failed.push({
          filename: originalFilename,
          code: 'BAD_REQUEST',
          message: '音频文件不能为空',
        });
        continue;
      }

      try {
        const track = await bgmStore.createFromUpload({
          originalFilename,
          format,
          mimeType: FORMAT_CANONICAL_MIME[format],
          sizeBytes: file.size,
          tempFilePath: file.path,
        });
        uploaded.push(track);
      } catch (err) {
        await fsp.unlink(file.path).catch(() => {});
        failed.push({
          filename: originalFilename,
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : '保存音频文件失败',
        });
      }
    }

    res.status(200).json({
      ok: true,
      data: {
        uploaded,
        failed,
      },
    });
  });

  router.put('/bgm/reorder', async (req, res) => {
    const body = req.body as Partial<ReorderBgmTracksRequest> | undefined;
    if (!body || !Array.isArray(body.orderedIds)) {
      throw new ServerProtocolError('BAD_REQUEST', 'orderedIds 必须为字符串数组');
    }
    const tracks = await bgmStore.reorder(body.orderedIds);
    res.status(200).json({ ok: true, data: { tracks } });
  });

  router.patch('/bgm/:id', async (req, res) => {
    const id = paramAsString(req.params.id);
    const track = await bgmStore.update(id, req.body as UpdateBgmTrackRequest);
    res.status(200).json({ ok: true, data: { track } });
  });

  router.delete('/bgm/:id', async (req, res) => {
    const id = paramAsString(req.params.id);
    const data = await bgmStore.remove(id);
    res.status(200).json({ ok: true, data });
  });

  return router;
}
