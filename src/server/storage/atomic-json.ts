import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ResolveStoragePathsFn, StoragePaths } from '../types';

export const resolveStoragePaths: ResolveStoragePathsFn = (dataDir?: string): StoragePaths => {
  const resolvedDataDir = dataDir ? path.resolve(dataDir) : path.resolve(process.cwd(), 'data');
  return {
    dataDir: resolvedDataDir,
    presetsFile: path.join(resolvedDataDir, 'presets.json'),
    bgmFile: path.join(resolvedDataDir, 'bgm.json'),
    bgmAudioDir: path.join(resolvedDataDir, 'bgm'),
  };
};

export async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

export async function writeJsonFileAtomic(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });

  const suffix = `${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}`;
  const tempPath = `${filePath}.${suffix}.tmp`;
  const payload = `${JSON.stringify(data, null, 2)}\n`;

  try {
    await fs.writeFile(tempPath, payload, 'utf8');
    await fs.rename(tempPath, filePath);
  } catch (err) {
    await fs.unlink(tempPath).catch(() => {});
    throw err;
  }
}

export type SerialQueueRunner = <T>(task: () => Promise<T>) => Promise<T>;

export function createSerialQueue(): SerialQueueRunner {
  let tail: Promise<void> = Promise.resolve();

  return <T>(task: () => Promise<T>): Promise<T> => {
    const next = tail.then(task, task);
    tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
}
