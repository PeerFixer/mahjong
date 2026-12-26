import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  BUILTIN_PRESETS,
  HENAN_HUN_PRESET,
  HENAN_NOWIND_PRESET,
  HENAN_PLAIN_PRESET,
  type Action,
  type PlayerView,
} from '../../src/core';
import {
  WS_CLOSE_CODES,
  WS_CLOSE_REASONS,
  type ManagedPreset,
  type ServerWsMessage,
} from '../../src/protocol';
import type { AttachedWsServer, PresetStore } from '../../src/server/types';
import { attachWsServer } from '../../src/server/ws/ws-server';

function createMockPresetStore(): PresetStore {
  const now = '2026-01-01T00:00:00.000Z';
  const presets: ManagedPreset[] = [
    {
      id: 'henan_hun',
      name: BUILTIN_PRESETS[0].name,
      description: BUILTIN_PRESETS[0].description,
      isBuiltin: true,
      enabled: true,
      order: 0,
      config: HENAN_HUN_PRESET,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'henan_plain',
      name: BUILTIN_PRESETS[1].name,
      description: BUILTIN_PRESETS[1].description,
      isBuiltin: true,
      enabled: true,
      order: 1,
      config: HENAN_PLAIN_PRESET,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'henan_nowind',
      name: BUILTIN_PRESETS[2].name,
      description: BUILTIN_PRESETS[2].description,
      isBuiltin: true,
      enabled: true,
      order: 2,
      config: HENAN_NOWIND_PRESET,
      createdAt: now,
      updatedAt: now,
    },
  ];
  return {
    init: async () => {},
    listPublic: async () => ({ presets, defaultPresetId: 'henan_hun' }),
    listAll: async () => ({ presets, defaultPresetId: 'henan_hun' }),
    getById: async (id) => presets.find((p) => p.id === id) ?? null,
    getDefaultPreset: async () => presets[0],
    create: async () => {
      throw new Error('not implemented');
    },
    duplicate: async () => {
      throw new Error('not implemented');
    },
    update: async () => {
      throw new Error('not implemented');
    },
    reorder: async () => {
      throw new Error('not implemented');
    },
    setDefault: async () => {
      throw new Error('not implemented');
    },
    remove: async () => {
      throw new Error('not implemented');
    },
  };
}

class TestWsClient {
  readonly ws: WebSocket;
  private readonly queue: ServerWsMessage[] = [];
  private readonly waiters: Array<(msg: ServerWsMessage) => void> = [];
  readonly closePromise: Promise<{ code: number; reason: string }>;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.closePromise = new Promise((resolve) => {
      ws.on('close', (code, reasonBuf) => {
        resolve({ code, reason: reasonBuf.toString('utf8') });
      });
    });
    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString('utf8')) as ServerWsMessage;
      const waiter = this.waiters.shift();
      if (waiter) {
        waiter(parsed);
      } else {
        this.queue.push(parsed);
      }
    });
  }

  static async connect(url: string): Promise<TestWsClient> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    return new TestWsClient(ws);
  }

  send(msg: unknown): void {
    this.ws.send(JSON.stringify(msg));
  }

  sendRaw(raw: string): void {
    this.ws.send(raw);
  }

  nextMessage(timeoutMs = 3000): Promise<ServerWsMessage> {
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
    timeoutMs = 3000,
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

  close(): void {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }
}

function pickAction(view: PlayerView): Action {
  const actions = view.legalActions;
  return (
    actions.find((a) => a.type === 'hu') ??
    actions.find((a) => a.type === 'select_xiapao') ??
    actions.find((a) => a.type === 'pass') ??
    actions.find((a) => a.type === 'discard') ??
    actions[0]
  );
}

describe('WS Protocol Server (attachWsServer)', () => {
  let server: http.Server;
  let attached: AttachedWsServer;
  let wsUrl: string;
  const openClients: TestWsClient[] = [];

  async function connectClient(): Promise<TestWsClient> {
    const client = await TestWsClient.connect(wsUrl);
    openClients.push(client);
    return client;
  }

  beforeEach(async () => {
    server = http.createServer();
    attached = attachWsServer({
      server,
      presetStore: createMockPresetStore(),
      path: '/ws',
      aiDelayMs: 0,
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
  });

  afterEach(async () => {
    for (const c of openClients) {
      c.close();
    }
    openClients.length = 0;
    await attached.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('handles ping/pong and validates malformed envelopes', async () => {
    const c = await connectClient();

    c.send({ type: 'ping', requestId: 'p1', payload: { clientTime: 123 } });
    const pong = await c.waitForType('pong');
    expect(pong.requestId).toBe('p1');
    expect(typeof pong.payload.serverTime).toBe('number');

    c.sendRaw('{invalid json');
    const err1 = await c.waitForType('error');
    expect(err1.payload.code).toBe('BAD_REQUEST');

    c.send({ type: 'unknown.type', requestId: 'u1', payload: {} });
    const err2 = await c.waitForType('error');
    expect(err2.requestId).toBe('u1');
    expect(err2.payload.code).toBe('BAD_REQUEST');
  });

  it('runs a full 1-human + 3-bot round over WebSocket and delivers ReplayRecord', async () => {
    const host = await connectClient();

    host.send({
      type: 'room.create',
      requestId: 'c1',
      payload: {
        playerToken: 'ws-host-1',
        nickname: '测试房主',
        presetId: 'henan_nowind',
      },
    });
    const joined = await host.waitForType('room.joined');
    expect(joined.requestId).toBe('c1');
    expect(joined.payload.mySeat).toBe(0);
    expect(joined.payload.roomState.godModeAllowed).toBe(true);

    host.send({ type: 'room.fill_bots', payload: {} });
    const filled = await host.waitForType('room.state');
    expect(filled.payload.roomState.canStart).toBe(true);

    host.send({ type: 'room.start_match', payload: {} });
    let latestState = (await host.waitForType('game.state')).payload;
    expect(latestState.view.viewerSeat).toBe(0);

    // Play until round_over
    let guard = 0;
    while (latestState.view.phase !== 'round_over' && guard < 500) {
      guard += 1;
      const action = pickAction(latestState.view);
      host.send({ type: 'game.submit_action', payload: { action } });
      latestState = (await host.waitForType('game.state')).payload;
      // Anti-cheat check: other players' hands must be null
      expect(latestState.view.players[1].hand).toBeNull();
      expect(latestState.view.players[2].hand).toBeNull();
      expect(latestState.view.players[3].hand).toBeNull();
    }

    expect(latestState.view.phase).toBe('round_over');
    const replayMsg = await host.waitForType('game.replay');
    expect(replayMsg.payload.replay.roundIndex).toBe(1);

    // Leave room
    host.send({ type: 'room.leave', requestId: 'l1', payload: {} });
    const closed = await host.waitForType('room.closed');
    expect(closed.requestId).toBe('l1');
    expect(closed.payload.reason).toBe('left');
  });

  it('supports 2-human join, forbids godMode, handles disconnect/takeover/reconnect & connection replacement', async () => {
    const host = await connectClient();
    const guest = await connectClient();

    host.send({
      type: 'room.create',
      payload: { playerToken: 'tok-host', nickname: '房主', presetId: 'henan_hun' },
    });
    const hostJoined = await host.waitForType('room.joined');
    const roomCode = hostJoined.payload.roomCode;

    guest.send({
      type: 'room.join',
      payload: { roomCode, playerToken: 'tok-guest', nickname: '好友' },
    });
    const guestJoined = await guest.waitForType('room.joined');
    expect(guestJoined.payload.mySeat).toBe(1);
    expect(guestJoined.payload.roomState.humanCount).toBe(2);

    // Multi-human godMode forbidden
    host.send({ type: 'game.set_god_mode', requestId: 'gm1', payload: { enabled: true } });
    const gmErr = await host.waitForType('error');
    expect(gmErr.requestId).toBe('gm1');
    expect(gmErr.payload.code).toBe('GOD_MODE_FORBIDDEN');

    // Fill bots & start match
    host.send({ type: 'room.fill_bots', payload: {} });
    await host.waitForType('room.state');
    host.send({ type: 'room.start_match', payload: {} });
    await host.waitForType('game.state');
    await guest.waitForType('game.state');

    // Host submits xiapao
    host.send({
      type: 'game.submit_action',
      payload: { action: { type: 'select_xiapao', seat: 0, pao: 1 } },
    });
    await host.waitForType('game.state');

    // Guest disconnects unexpectedly
    guest.close();
    const offlineState = await host.waitForType('room.state');
    expect(offlineState.payload.roomState.seats[1].isOnline).toBe(false);

    // Host triggers bot takeover on seat 1 -> AI finishes xiapao & deals
    host.send({ type: 'room.takeover_seat', payload: { seat: 1 } });
    const takeoverRoomState = await host.waitForType('room.state');
    expect(takeoverRoomState.payload.roomState.seats[1].isBotTakeover).toBe(true);
    const afterTakeoverGame = await host.waitForType('game.state');
    expect(afterTakeoverGame.payload.view.phase).not.toBe('xiapao');

    // Guest reconnects on a new socket -> cancels bot takeover
    const guest2 = await connectClient();
    guest2.send({
      type: 'room.reconnect',
      requestId: 'rc1',
      payload: { roomCode, playerToken: 'tok-guest' },
    });
    const reconnected = await guest2.waitForType('room.joined');
    expect(reconnected.requestId).toBe('rc1');
    expect(reconnected.payload.reconnected).toBe(true);
    expect(reconnected.payload.roomState.seats[1].isOnline).toBe(true);
    expect(reconnected.payload.roomState.seats[1].isBotTakeover).toBe(false);

    // A third socket reconnecting with same token replaces guest2 with close code 4001
    const guest3 = await connectClient();
    guest3.send({
      type: 'room.reconnect',
      payload: { roomCode, playerToken: 'tok-guest' },
    });
    await guest3.waitForType('room.joined');
    const replacedClose = await guest2.closePromise;
    expect(replacedClose.code).toBe(WS_CLOSE_CODES.REPLACED_BY_NEW_CONNECTION);
    expect(replacedClose.reason).toBe(WS_CLOSE_REASONS.REPLACED_BY_NEW_CONNECTION);
  });
});
