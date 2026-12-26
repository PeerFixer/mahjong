import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'vitest';
import { WebSocket } from 'ws';
import type { Action, PlayerView, SeatIndex } from '../../src/core';
import type { ServerWsMessage } from '../../src/protocol';
import { createApp } from '../../src/server/app';
import { createAdminAuth } from '../../src/server/auth/admin-auth';
import { resolveStoragePaths } from '../../src/server/storage/atomic-json';
import { createBgmStore } from '../../src/server/storage/bgm-store';
import { createPresetStore } from '../../src/server/storage/preset-store';
import type { AttachedWsServer, StoragePaths } from '../../src/server/types';
import { attachWsServer } from '../../src/server/ws/ws-server';

export interface E2EServerOptions {
  readonly dataDir?: string;
  readonly adminPassword?: string;
  readonly aiDelayMs?: number | readonly [number, number];
  readonly maxBgmFileSizeBytes?: number;
  readonly tokenTtlMs?: number;
}

export interface E2EServerHandle {
  readonly baseUrl: string;
  readonly wsUrl: string;
  readonly port: number;
  readonly rootTmpDir: string;
  readonly paths: StoragePaths;
  readonly uploadTempDir: string;
  readonly server: http.Server;
  readonly wsServer: AttachedWsServer;
  close(options?: { readonly keepDataDir?: boolean }): Promise<void>;
}

/**
 * Spins up a real Express 5 (`createApp`) + WebSocket (`attachWsServer`) server
 * bound to a random free port on 127.0.0.1 with an isolated temporary `data` directory.
 */
export async function startE2EServer(
  options: E2EServerOptions = {},
): Promise<E2EServerHandle> {
  const ownsTmpDir = !options.dataDir;
  const rootTmpDir = options.dataDir
    ? path.dirname(options.dataDir)
    : await fs.mkdtemp(path.join(os.tmpdir(), 'mahjong-e2e-'));
  const dataDir = options.dataDir ?? path.join(rootTmpDir, 'data');
  const uploadTempDir = path.join(rootTmpDir, 'uploads');

  const paths = resolveStoragePaths(dataDir);
  const presetStore = createPresetStore({ presetsFile: paths.presetsFile });
  const bgmStore = createBgmStore({
    bgmFile: paths.bgmFile,
    bgmAudioDir: paths.bgmAudioDir,
  });
  await Promise.all([presetStore.init(), bgmStore.init()]);

  const adminAuth = createAdminAuth({
    password: options.adminPassword ?? '',
    tokenTtlMs: options.tokenTtlMs,
  });

  const app = createApp({
    presetStore,
    bgmStore,
    adminAuth,
    bgmUploadTempDir: uploadTempDir,
    maxBgmFileSizeBytes: options.maxBgmFileSizeBytes,
  });

  const server = http.createServer(app);
  const wsServer = attachWsServer({
    server,
    presetStore,
    path: '/ws',
    aiDelayMs: options.aiDelayMs ?? 0,
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

  let closed = false;
  return {
    baseUrl,
    wsUrl,
    port: addr.port,
    rootTmpDir,
    paths,
    uploadTempDir,
    server,
    wsServer,
    async close(closeOpts?: { readonly keepDataDir?: boolean }) {
      if (closed) return;
      closed = true;
      await wsServer.close();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      if (ownsTmpDir && !closeOpts?.keepDataDir) {
        await fs.rm(rootTmpDir, { recursive: true, force: true });
      }
    },
  };
}

/**
 * Real WebSocket client that records every received message for packet-level
 * anti-cheat and protocol invariant assertions.
 */
export class E2EWsClient {
  readonly ws: WebSocket;
  readonly recordedMessages: ServerWsMessage[] = [];
  readonly closePromise: Promise<{ readonly code: number; readonly reason: string }>;
  private readonly queue: ServerWsMessage[] = [];
  private readonly waiters: Array<(msg: ServerWsMessage) => void> = [];
  private readonly subscribers = new Set<(msg: ServerWsMessage) => void>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.closePromise = new Promise((resolve) => {
      ws.on('close', (code, reasonBuf) => {
        resolve({ code, reason: reasonBuf.toString('utf8') });
      });
    });
    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString('utf8')) as ServerWsMessage;
      this.recordedMessages.push(parsed);
      for (const sub of this.subscribers) {
        sub(parsed);
      }
      const waiter = this.waiters.shift();
      if (waiter) {
        waiter(parsed);
      } else {
        this.queue.push(parsed);
      }
    });
  }

  subscribe(fn: (msg: ServerWsMessage) => void): () => void {
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  }

  static async connect(wsUrl: string): Promise<E2EWsClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    return new E2EWsClient(ws);
  }

  send(msg: unknown): void {
    this.ws.send(JSON.stringify(msg));
  }

  nextMessage(timeoutMs = 5000): Promise<ServerWsMessage> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(onMsg);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for WS message after ${timeoutMs}ms`));
      }, timeoutMs);

      const onMsg = (msg: ServerWsMessage): void => {
        clearTimeout(timer);
        resolve(msg);
      };
      this.waiters.push(onMsg);
    });
  }

  async waitForType<T extends ServerWsMessage['type']>(
    type: T,
    timeoutMs = 5000,
  ): Promise<Extract<ServerWsMessage, { type: T }>> {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const remaining = Math.max(50, deadline - Date.now());
      const msg = await this.nextMessage(remaining);
      if (msg.type === type) {
        return msg as Extract<ServerWsMessage, { type: T }>;
      }
    }
  }

  async waitForPredicate(
    predicate: (msg: ServerWsMessage) => boolean,
    timeoutMs = 5000,
  ): Promise<ServerWsMessage> {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const remaining = Math.max(50, deadline - Date.now());
      const msg = await this.nextMessage(remaining);
      if (predicate(msg)) {
        return msg;
      }
    }
  }

  drainQueued(): ServerWsMessage[] {
    return this.queue.splice(0, this.queue.length);
  }

  close(): void {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }
}

/**
 * Deterministic action picker for driving real human seats through full matches.
 */
export function pickSimpleAction(view: PlayerView): Action {
  const actions = view.legalActions;
  if (actions.length === 0) {
    throw new Error(`No legal actions available for seat ${view.viewerSeat} in phase ${view.phase}`);
  }
  return (
    actions.find((a) => a.type === 'hu') ??
    actions.find((a) => a.type === 'select_xiapao') ??
    actions.find((a) => a.type === 'concealed_kong') ??
    actions.find((a) => a.type === 'added_kong') ??
    actions.find((a) => a.type === 'exposed_kong') ??
    actions.find((a) => a.type === 'peng') ??
    actions.find((a) => a.type === 'pass') ??
    actions.find((a) => a.type === 'discard') ??
    actions[0]
  );
}

/**
 * Verifies PROTOCOL_V2 §4.2 anti-cheat and information isolation invariants
 * against every `game.state` and `game.replay` packet received by a seat.
 */
export function assertPacketAntiCheatInvariants(
  messages: readonly ServerWsMessage[],
  mySeat: SeatIndex,
  options: { readonly isMultiHuman: boolean },
): void {
  let lastKnownGamePhase: PlayerView['phase'] | null = null;

  for (const msg of messages) {
    if (msg.type === 'game.replay') {
      // Invariant 6: Replay must never be delivered mid-round while playing
      expect(lastKnownGamePhase).toBe('round_over');
      continue;
    }

    if (msg.type !== 'game.state') {
      continue;
    }

    const { view, audioCues } = msg.payload;
    lastKnownGamePhase = view.phase;
    expect(view.viewerSeat).toBe(mySeat);

    // Invariant 4: Multi-human rooms strictly forbid godMode
    if (options.isMultiHuman) {
      expect(view.godMode).toBe(false);
    }

    // Invariants 1 & 2: Hidden hands & concealed kongs during active play (non-godMode)
    if (view.phase !== 'round_over' && !view.godMode) {
      for (const p of view.players) {
        if (p.seat !== mySeat) {
          expect(p.hand).toBeNull();
          for (const meld of p.melds) {
            if (meld.isConcealed) {
              expect(meld.tiles).toBeNull();
            }
          }
        }
      }
    }

    // Invariant 3: AudioCueEvent privacy
    for (const cue of audioCues) {
      if (cue.kind === 'tile_draw') {
        expect('tile' in cue).toBe(false);
        expect('tiles' in cue).toBe(false);
      } else if (cue.kind === 'meld_kong') {
        expect('tile' in cue).toBe(false);
        expect('tiles' in cue).toBe(false);
      } else if (cue.kind === 'turn_attention') {
        expect(view.legalActions.length).toBeGreaterThan(0);
        if (cue.reason === 'my_turn') {
          expect(view.phase).toBe('playing_turn');
          expect(view.turnSeat).toBe(mySeat);
        } else if (cue.reason === 'claim_available') {
          expect(['awaiting_claim', 'awaiting_rob_kong']).toContain(view.phase);
        }
      }
    }
  }
}
