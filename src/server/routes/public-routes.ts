import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { Router } from 'express';
import type { BgmAudioFormat } from '../../protocol';
import type { BgmStore, PresetStore } from '../types';
import { ServerProtocolError } from '../storage/store-error';

const FORMAT_CONTENT_TYPE: Readonly<Record<BgmAudioFormat, string>> = {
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

interface ByteRange {
  readonly start: number;
  readonly end: number;
}

function parseByteRange(rangeHeader: string, fileSize: number): ByteRange | null {
  if (fileSize <= 0) {
    return null;
  }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) {
    return null;
  }

  const [, startStr, endStr] = match;
  if (startStr === '' && endStr === '') {
    return null;
  }

  let start: number;
  let end: number;

  if (startStr === '') {
    const suffixLength = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      return null;
    }
    start = Math.max(0, fileSize - suffixLength);
    end = fileSize - 1;
  } else {
    start = Number.parseInt(startStr, 10);
    end = endStr === '' ? fileSize - 1 : Number.parseInt(endStr, 10);
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      return null;
    }
    if (start < 0 || start >= fileSize) {
      return null;
    }
    end = Math.min(end, fileSize - 1);
    if (end < start) {
      return null;
    }
  }

  return { start, end };
}

export interface PublicRoutesDeps {
  readonly presetStore: PresetStore;
  readonly bgmStore: BgmStore;
}

export function createPublicRouter(deps: PublicRoutesDeps): Router {
  const { presetStore, bgmStore } = deps;
  const router = Router();

  router.get('/health', (_req, res) => {
    res.status(200).json({
      ok: true,
      data: {
        status: 'ok',
        timestamp: new Date().toISOString(),
      },
    });
  });

  router.get('/presets', async (_req, res) => {
    const data = await presetStore.listPublic();
    res.status(200).json({ ok: true, data });
  });

  router.get('/bgm', async (_req, res) => {
    const tracks = await bgmStore.listPublic();
    res.status(200).json({ ok: true, data: { tracks } });
  });

  router.get('/bgm/:id/stream', async (req, res) => {
    const id = paramAsString(req.params.id);
    const track = await bgmStore.getById(id);
    const filePath = track ? await bgmStore.getAudioFilePath(id) : null;
    if (!track || !filePath) {
      throw new ServerProtocolError('NOT_FOUND', `未找到 BGM 音频文件: ${id}`);
    }

    const stat = await fsp.stat(filePath);
    const fileSize = stat.size;
    const contentType = FORMAT_CONTENT_TYPE[track.format];
    const rangeHeader = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);

    if (typeof rangeHeader === 'string' && rangeHeader.length > 0) {
      const parsed = parseByteRange(rangeHeader, fileSize);
      if (!parsed) {
        res.setHeader('Content-Range', `bytes */${fileSize}`);
        res.status(416).end();
        return;
      }

      const { start, end } = parsed;
      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', String(chunkSize));

      const stream = fs.createReadStream(filePath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) {
          res.status(500).end();
        } else {
          res.end();
        }
      });
      stream.pipe(res);
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(fileSize));
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).end();
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  });

  return router;
}
