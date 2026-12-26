import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BGM_ALLOWED_FORMATS,
  type BgmAudioFormat,
  type BgmTrackMeta,
  type DeleteBgmTrackResponse,
  type UpdateBgmTrackRequest,
} from '../../protocol';
import type {
  BgmStore,
  BgmStoreOptions,
  CreateBgmStoreFn,
  RegisterBgmUploadInput,
} from '../types';
import { createSerialQueue, readJsonFile, writeJsonFileAtomic } from './atomic-json';
import { ServerProtocolError } from './store-error';

const ALLOWED_FORMAT_SET = new Set<string>(BGM_ALLOWED_FORMATS);

interface PersistedBgmFile {
  readonly version: 1;
  readonly tracks: readonly BgmTrackMeta[];
}

function cloneTrack(track: BgmTrackMeta): BgmTrackMeta {
  return { ...track };
}

function deriveDefaultTitle(originalFilename: string, fallbackId: string): string {
  const base = path.basename(originalFilename, path.extname(originalFilename)).trim();
  if (base.length === 0) {
    return fallbackId;
  }
  return base.slice(0, 120);
}

function validateTrackTitle(title: unknown): string {
  if (typeof title !== 'string') {
    throw new ServerProtocolError('BAD_REQUEST', '曲目名称必须为字符串');
  }
  const trimmed = title.trim();
  if (trimmed.length < 1 || trimmed.length > 120) {
    throw new ServerProtocolError('BAD_REQUEST', '曲目名称长度须为 1~120 个字符');
  }
  return trimmed;
}

async function moveFileAcrossDevices(srcPath: string, destPath: string): Promise<void> {
  try {
    await fs.rename(srcPath, destPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'EXDEV') {
      await fs.copyFile(srcPath, destPath);
      await fs.unlink(srcPath);
      return;
    }
    throw err;
  }
}

export const createBgmStore: CreateBgmStoreFn = (options: BgmStoreOptions): BgmStore => {
  const { bgmFile, bgmAudioDir } = options;
  const enqueue = createSerialQueue();

  let initialized = false;
  let tracks: BgmTrackMeta[] = [];

  function audioFilePathFor(id: string, format: BgmAudioFormat): string {
    return path.join(bgmAudioDir, `${id}.${format}`);
  }

  function normalizeOrders(list: readonly BgmTrackMeta[]): BgmTrackMeta[] {
    return list.map((track, idx) => ({
      ...cloneTrack(track),
      order: idx,
    }));
  }

  async function persist(): Promise<void> {
    tracks = normalizeOrders(tracks);
    const payload: PersistedBgmFile = {
      version: 1,
      tracks,
    };
    await writeJsonFileAtomic(bgmFile, payload);
  }

  async function loadOrInitialize(): Promise<void> {
    await fs.mkdir(bgmAudioDir, { recursive: true });
    const existing = await readJsonFile<PersistedBgmFile>(bgmFile);
    if (!existing) {
      tracks = [];
      await persist();
      initialized = true;
      return;
    }

    const loaded = Array.isArray(existing.tracks) ? existing.tracks : [];
    tracks = normalizeOrders(
      [...loaded].sort((a, b) => a.order - b.order),
    );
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

    async listPublic(): Promise<readonly BgmTrackMeta[]> {
      return enqueue(async () => {
        await ensureInit();
        return tracks.filter((t) => t.enabled).map(cloneTrack);
      });
    },

    async listAll(): Promise<readonly BgmTrackMeta[]> {
      return enqueue(async () => {
        await ensureInit();
        return tracks.map(cloneTrack);
      });
    },

    async getById(id: string): Promise<BgmTrackMeta | null> {
      return enqueue(async () => {
        await ensureInit();
        const found = tracks.find((t) => t.id === id);
        return found ? cloneTrack(found) : null;
      });
    },

    async getAudioFilePath(id: string): Promise<string | null> {
      return enqueue(async () => {
        await ensureInit();
        const found = tracks.find((t) => t.id === id);
        if (!found) {
          return null;
        }
        const filePath = audioFilePathFor(found.id, found.format);
        try {
          await fs.access(filePath);
          return filePath;
        } catch {
          return null;
        }
      });
    },

    async createFromUpload(input: RegisterBgmUploadInput): Promise<BgmTrackMeta> {
      return enqueue(async () => {
        await ensureInit();
        if (!ALLOWED_FORMAT_SET.has(input.format)) {
          throw new ServerProtocolError(
            'UNSUPPORTED_MEDIA_TYPE',
            `不支持的音频格式: ${String(input.format)}`,
          );
        }

        const id = `bgm_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
        const destPath = audioFilePathFor(id, input.format);
        await fs.mkdir(bgmAudioDir, { recursive: true });
        await moveFileAcrossDevices(input.tempFilePath, destPath);

        const track: BgmTrackMeta = {
          id,
          title: deriveDefaultTitle(input.originalFilename, id),
          originalFilename: input.originalFilename,
          format: input.format,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          enabled: true,
          order: tracks.length,
          uploadedAt: new Date().toISOString(),
          streamUrl: `/api/bgm/${id}/stream`,
        };

        const prevTracks = tracks;
        tracks = [...tracks, track];
        try {
          await persist();
        } catch (err) {
          tracks = prevTracks;
          await fs.unlink(destPath).catch(() => {});
          throw err;
        }

        return cloneTrack(tracks.find((t) => t.id === id)!);
      });
    },

    async update(id: string, input: UpdateBgmTrackRequest): Promise<BgmTrackMeta> {
      return enqueue(async () => {
        await ensureInit();
        if (!input || typeof input !== 'object') {
          throw new ServerProtocolError('BAD_REQUEST', '请求体不能为空');
        }

        const existing = tracks.find((t) => t.id === id);
        if (!existing) {
          throw new ServerProtocolError('NOT_FOUND', `未找到 BGM 曲目: ${id}`);
        }

        const nextTitle =
          input.title !== undefined ? validateTrackTitle(input.title) : existing.title;
        if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
          throw new ServerProtocolError('BAD_REQUEST', 'enabled 必须为布尔值');
        }
        const nextEnabled = input.enabled !== undefined ? input.enabled : existing.enabled;

        const updated: BgmTrackMeta = {
          ...existing,
          title: nextTitle,
          enabled: nextEnabled,
        };

        tracks = tracks.map((t) => (t.id === id ? updated : t));
        await persist();

        return cloneTrack(tracks.find((t) => t.id === id)!);
      });
    },

    async reorder(orderedIds: readonly string[]): Promise<readonly BgmTrackMeta[]> {
      return enqueue(async () => {
        await ensureInit();
        if (!Array.isArray(orderedIds)) {
          throw new ServerProtocolError('BAD_REQUEST', 'orderedIds 必须为字符串数组');
        }

        const trackMap = new Map<string, BgmTrackMeta>();
        for (const t of tracks) {
          trackMap.set(t.id, t);
        }

        const seen = new Set<string>();
        const reordered: BgmTrackMeta[] = [];
        for (const id of orderedIds) {
          if (typeof id !== 'string' || !trackMap.has(id) || seen.has(id)) {
            throw new ServerProtocolError(
              'BAD_REQUEST',
              'orderedIds 必须包含且仅包含当前全部曲目 ID',
            );
          }
          seen.add(id);
          reordered.push(trackMap.get(id)!);
        }

        if (seen.size !== trackMap.size) {
          throw new ServerProtocolError(
            'BAD_REQUEST',
            'orderedIds 必须包含且仅包含当前全部曲目 ID',
          );
        }

        tracks = normalizeOrders(reordered);
        await persist();

        return tracks.map(cloneTrack);
      });
    },

    async remove(id: string): Promise<DeleteBgmTrackResponse> {
      return enqueue(async () => {
        await ensureInit();
        const target = tracks.find((t) => t.id === id);
        if (!target) {
          throw new ServerProtocolError('NOT_FOUND', `未找到 BGM 曲目: ${id}`);
        }

        tracks = normalizeOrders(tracks.filter((t) => t.id !== id));
        await persist();

        const filePath = audioFilePathFor(target.id, target.format);
        await fs.unlink(filePath).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== 'ENOENT') {
            throw err;
          }
        });

        return { deletedId: id };
      });
    },
  };
};
