import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type { Action, RuleConfig, SeatIndex } from '../../core';
import type { ApiErrorBody, ServerWsMessage } from '../../protocol';
import type { AttachWsServerFn, AttachWsServerOptions, AttachedWsServer } from '../types';
import {
  RoomManager,
  RoomProtocolError,
  type RoomClientTransport,
  type RoomInstance,
} from '../rooms';

interface ConnectionContext {
  room: RoomInstance | null;
  seat: SeatIndex | null;
  readonly transport: RoomClientTransport;
}

interface ParsedEnvelope {
  readonly type: string;
  readonly requestId?: string;
  readonly payload: Record<string, unknown>;
}

function sendJson(ws: WebSocket, message: ServerWsMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function sendError(
  ws: WebSocket,
  error: ApiErrorBody,
  requestId?: string,
): void {
  const envelope: ServerWsMessage =
    requestId !== undefined
      ? { type: 'error', requestId, payload: error }
      : { type: 'error', payload: error };
  sendJson(ws, envelope);
}

function parseClientEnvelope(raw: RawData): ParsedEnvelope {
  let text: string;
  if (typeof raw === 'string') {
    text = raw;
  } else if (Buffer.isBuffer(raw)) {
    text = raw.toString('utf8');
  } else if (Array.isArray(raw)) {
    text = Buffer.concat(raw).toString('utf8');
  } else {
    text = Buffer.from(raw).toString('utf8');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new RoomProtocolError('BAD_REQUEST', '消息必须是合法的 JSON 字符串');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RoomProtocolError('BAD_REQUEST', '消息体必须是 JSON 对象');
  }

  const obj = parsed as Record<string, unknown>;
  if (typeof obj.type !== 'string' || obj.type.length === 0) {
    throw new RoomProtocolError('BAD_REQUEST', '消息缺少合法的 type 字段');
  }

  let requestId: string | undefined;
  if (obj.requestId !== undefined) {
    if (typeof obj.requestId !== 'string') {
      throw new RoomProtocolError('BAD_REQUEST', 'requestId 必须为字符串');
    }
    requestId = obj.requestId;
  }

  if (
    obj.payload === undefined ||
    obj.payload === null ||
    typeof obj.payload !== 'object' ||
    Array.isArray(obj.payload)
  ) {
    throw new RoomProtocolError('BAD_REQUEST', '消息缺少合法的 payload 对象');
  }

  return {
    type: obj.type,
    requestId,
    payload: obj.payload as Record<string, unknown>,
  };
}

function requireSeated(ctx: ConnectionContext): { room: RoomInstance; seat: SeatIndex } {
  if (!ctx.room || ctx.seat === null || ctx.room.isDestroyed()) {
    ctx.room = null;
    ctx.seat = null;
    throw new RoomProtocolError('ROOM_NOT_FOUND', '当前连接未加入任何房间');
  }
  return { room: ctx.room, seat: ctx.seat };
}

export const attachWsServer: AttachWsServerFn = (
  options: AttachWsServerOptions,
): AttachedWsServer => {
  const roomManager = new RoomManager({
    presetStore: options.presetStore,
    aiDelayMs: options.aiDelayMs,
  });

  const wss = new WebSocketServer({
    server: options.server,
    path: options.path ?? '/ws',
  });

  wss.on('connection', (ws) => {
    const transport: RoomClientTransport = {
      send(message) {
        sendJson(ws, message);
      },
      close(code, reason) {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(code, reason);
        }
      },
    };

    const ctx: ConnectionContext = {
      room: null,
      seat: null,
      transport,
    };

    const handleMessage = async (raw: RawData): Promise<void> => {
      let envelope: ParsedEnvelope;
      try {
        envelope = parseClientEnvelope(raw);
      } catch (err) {
        if (err instanceof RoomProtocolError) {
          sendError(ws, err.toErrorBody());
        } else {
          sendError(ws, { code: 'BAD_REQUEST', message: '无法解析客户端消息' });
        }
        return;
      }

      const { type, requestId, payload } = envelope;

      try {
        switch (type) {
          case 'ping': {
            const pong: ServerWsMessage =
              requestId !== undefined
                ? { type: 'pong', requestId, payload: { serverTime: Date.now() } }
                : { type: 'pong', payload: { serverTime: Date.now() } };
            sendJson(ws, pong);
            return;
          }

          case 'room.create': {
            if (ctx.room && ctx.seat !== null) {
              ctx.room.handleDisconnect(ctx.seat, ctx.transport);
              ctx.room = null;
              ctx.seat = null;
            }
            const { room, joined } = await roomManager.createRoom({
              playerToken: payload.playerToken as string,
              nickname: payload.nickname as string,
              presetId: payload.presetId as string | undefined,
              transport: ctx.transport,
            });

            if (ws.readyState !== WebSocket.OPEN) {
              room.destroy();
              return;
            }

            ctx.room = room;
            ctx.seat = joined.mySeat;
            const reply: ServerWsMessage =
              requestId !== undefined
                ? { type: 'room.joined', requestId, payload: joined }
                : { type: 'room.joined', payload: joined };
            sendJson(ws, reply);
            return;
          }

          case 'room.join': {
            const { room, joined } = roomManager.joinRoom({
              roomCode: payload.roomCode as string,
              playerToken: payload.playerToken as string,
              nickname: payload.nickname as string,
              transport: ctx.transport,
            });

            if (ctx.room && ctx.room !== room && ctx.seat !== null) {
              ctx.room.handleDisconnect(ctx.seat, ctx.transport);
            }
            ctx.room = room;
            ctx.seat = joined.mySeat;
            const reply: ServerWsMessage =
              requestId !== undefined
                ? { type: 'room.joined', requestId, payload: joined }
                : { type: 'room.joined', payload: joined };
            sendJson(ws, reply);
            return;
          }

          case 'room.reconnect': {
            const { room, joined } = roomManager.reconnectRoom({
              roomCode: payload.roomCode as string,
              playerToken: payload.playerToken as string,
              nickname: payload.nickname as string | undefined,
              transport: ctx.transport,
            });

            if (ctx.room && ctx.room !== room && ctx.seat !== null) {
              ctx.room.handleDisconnect(ctx.seat, ctx.transport);
            }
            ctx.room = room;
            ctx.seat = joined.mySeat;
            const reply: ServerWsMessage =
              requestId !== undefined
                ? { type: 'room.joined', requestId, payload: joined }
                : { type: 'room.joined', payload: joined };
            sendJson(ws, reply);
            return;
          }

          case 'room.leave': {
            const { room, seat } = requireSeated(ctx);
            const roomCode = room.roomCode;
            ctx.room = null;
            ctx.seat = null;
            room.leave(seat);
            const reply: ServerWsMessage =
              requestId !== undefined
                ? { type: 'room.closed', requestId, payload: { roomCode, reason: 'left' } }
                : { type: 'room.closed', payload: { roomCode, reason: 'left' } };
            sendJson(ws, reply);
            return;
          }

          case 'room.update_config': {
            const { room, seat } = requireSeated(ctx);
            const presetId = payload.presetId;
            if (presetId !== undefined && presetId !== null && typeof presetId !== 'string') {
              throw new RoomProtocolError('BAD_REQUEST', 'presetId 必须为字符串或 null');
            }
            room.updateConfig(seat, payload.config as RuleConfig, presetId);
            return;
          }

          case 'room.add_bot': {
            const { room, seat } = requireSeated(ctx);
            room.addBot(seat, payload.seat as SeatIndex | undefined);
            return;
          }

          case 'room.fill_bots': {
            const { room, seat } = requireSeated(ctx);
            room.fillBots(seat);
            return;
          }

          case 'room.remove_bot': {
            const { room, seat } = requireSeated(ctx);
            room.removeBot(seat, payload.seat as SeatIndex);
            return;
          }

          case 'room.start_match': {
            const { room, seat } = requireSeated(ctx);
            room.startMatch(seat);
            return;
          }

          case 'room.next_round': {
            const { room, seat } = requireSeated(ctx);
            room.nextRound(seat);
            return;
          }

          case 'room.restart_match': {
            const { room, seat } = requireSeated(ctx);
            const mode = payload.mode;
            if (mode !== 'rematch' && mode !== 'back_to_waiting') {
              throw new RoomProtocolError('BAD_REQUEST', 'restart mode 必须为 rematch 或 back_to_waiting');
            }
            room.restartMatch(seat, mode);
            return;
          }

          case 'room.takeover_seat': {
            const { room, seat } = requireSeated(ctx);
            room.takeoverSeat(seat, payload.seat as SeatIndex);
            return;
          }

          case 'game.submit_action': {
            const { room, seat } = requireSeated(ctx);
            if (!payload.action || typeof payload.action !== 'object') {
              throw new RoomProtocolError('INVALID_ACTION', '缺少合法的 action 对象');
            }
            room.submitAction(seat, payload.action as Action);
            return;
          }

          case 'game.set_god_mode': {
            const { room, seat } = requireSeated(ctx);
            if (typeof payload.enabled !== 'boolean') {
              throw new RoomProtocolError('BAD_REQUEST', 'enabled 必须为布尔值');
            }
            room.setGodMode(seat, payload.enabled);
            return;
          }

          default: {
            throw new RoomProtocolError('BAD_REQUEST', `不支持的消息类型: ${type}`);
          }
        }
      } catch (err) {
        if (err instanceof RoomProtocolError) {
          sendError(ws, err.toErrorBody(), requestId);
        } else {
          sendError(
            ws,
            {
              code: 'INTERNAL_ERROR',
              message: err instanceof Error ? err.message : '服务端内部错误',
            },
            requestId,
          );
        }
      }
    };

    ws.on('message', (raw) => {
      void handleMessage(raw);
    });

    ws.on('close', () => {
      if (ctx.room && ctx.seat !== null) {
        ctx.room.handleDisconnect(ctx.seat, ctx.transport);
        ctx.room = null;
        ctx.seat = null;
      }
    });

    ws.on('error', () => {
      if (ctx.room && ctx.seat !== null) {
        ctx.room.handleDisconnect(ctx.seat, ctx.transport);
        ctx.room = null;
        ctx.seat = null;
      }
    });
  });

  return {
    wss,
    async close(): Promise<void> {
      roomManager.disposeAll();
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // ignore close errors
        }
      }
      await new Promise<void>((resolve, reject) => {
        wss.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    },
  };
};
