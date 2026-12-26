import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveStoragePaths } from './storage/atomic-json';
import { createPresetStore } from './storage/preset-store';
import { createBgmStore } from './storage/bgm-store';
import { createAdminAuth } from './auth/admin-auth';
import { createApp } from './app';
import { attachWsServer } from './ws/ws-server';
import type { AttachedWsServer } from './types';

export interface StartServerOptions {
  readonly port?: number;
  readonly host?: string;
  readonly dataDir?: string;
  readonly distDir?: string;
  readonly adminPassword?: string;
  readonly aiDelayMs?: number | readonly [number, number];
}

export interface RunningServer {
  readonly server: http.Server;
  readonly wsServer: AttachedWsServer;
  readonly port: number;
  close(): Promise<void>;
}

const DEFAULT_PORT = 3001;

function parsePort(raw: string | undefined): number {
  if (!raw) return DEFAULT_PORT;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    return DEFAULT_PORT;
  }
  return parsed;
}

export async function startServer(options?: StartServerOptions): Promise<RunningServer> {
  const port = options?.port ?? parsePort(process.env.PORT);
  const host = options?.host ?? process.env.HOST ?? '0.0.0.0';
  const storagePaths = resolveStoragePaths(options?.dataDir ?? process.env.DATA_DIR);
  const distDir = options?.distDir ?? path.resolve(process.cwd(), 'dist');
  const adminPassword =
    options?.adminPassword !== undefined
      ? options.adminPassword
      : process.env.ADMIN_PASSWORD;

  const presetStore = createPresetStore({ presetsFile: storagePaths.presetsFile });
  const bgmStore = createBgmStore({
    bgmFile: storagePaths.bgmFile,
    bgmAudioDir: storagePaths.bgmAudioDir,
  });
  const adminAuth = createAdminAuth({ password: adminPassword });

  await Promise.all([presetStore.init(), bgmStore.init()]);

  const app = createApp({
    presetStore,
    bgmStore,
    adminAuth,
    distDir,
  });

  const server = http.createServer(app);
  const wsServer = attachWsServer({
    server,
    presetStore,
    path: '/ws',
    aiDelayMs: options?.aiDelayMs,
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort =
    address && typeof address === 'object' ? address.port : port;

  let closingPromise: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closingPromise) return closingPromise;
    closingPromise = (async () => {
      await wsServer.close();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    })();
    return closingPromise;
  };

  return {
    server,
    wsServer,
    port: actualPort,
    close,
  };
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isMainModule()) {
  startServer()
    .then((running) => {
      const authStatus = process.env.ADMIN_PASSWORD?.trim()
        ? 'enabled'
        : 'disabled (passwordless)';
      console.log(
        `[mahjong-server] Listening on http://localhost:${running.port} (WS: /ws, Admin Auth: ${authStatus})`,
      );

      let shuttingDown = false;
      const shutdown = (signal: NodeJS.Signals): void => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`[mahjong-server] Received ${signal}, shutting down gracefully...`);
        const forceTimer = setTimeout(() => {
          console.error('[mahjong-server] Forced exit after shutdown timeout');
          process.exit(1);
        }, 5000);
        forceTimer.unref();

        running
          .close()
          .then(() => {
            clearTimeout(forceTimer);
            process.exit(0);
          })
          .catch((err) => {
            clearTimeout(forceTimer);
            console.error('[mahjong-server] Error during shutdown:', err);
            process.exit(1);
          });
      };

      process.on('SIGINT', () => shutdown('SIGINT'));
      process.on('SIGTERM', () => shutdown('SIGTERM'));
    })
    .catch((err) => {
      console.error('[mahjong-server] Failed to start server:', err);
      process.exit(1);
    });
}
