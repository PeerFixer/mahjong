import { randomInt } from 'node:crypto';
import type { PresetStore } from '../types';
import { RoomProtocolError } from './errors';
import {
  RoomInstance,
  type RoomClientTransport,
  type RoomJoinedResult,
} from './room-instance';

export interface RoomManagerOptions {
  readonly presetStore: PresetStore;
  readonly aiDelayMs?: number | readonly [number, number];
  readonly offlineRoomTtlMs?: number;
  /** Optional room code generator override (useful for deterministic collision tests). */
  readonly codeGenerator?: () => string;
}

export const ROOM_CODE_PATTERN = /^[0-9A-Z]{6}$/;

export function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new RoomProtocolError('BAD_REQUEST', '房间号必须为字符串');
  }
  const normalized = raw.trim().toUpperCase();
  if (!ROOM_CODE_PATTERN.test(normalized)) {
    throw new RoomProtocolError('BAD_REQUEST', '房间号必须为 6 位数字或大写字母');
  }
  return normalized;
}

export function normalizePlayerToken(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new RoomProtocolError('BAD_REQUEST', 'playerToken 必须为非空字符串');
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 128) {
    throw new RoomProtocolError('BAD_REQUEST', 'playerToken 长度不合法');
  }
  return trimmed;
}

export function normalizeNickname(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new RoomProtocolError('BAD_REQUEST', '昵称必须为字符串');
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > 16) {
    throw new RoomProtocolError('BAD_REQUEST', '昵称长度须为 1~16 个字符');
  }
  return trimmed;
}

function defaultGenerateRoomCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export class RoomManager {
  private readonly presetStore: PresetStore;
  private readonly aiDelayMs?: number | readonly [number, number];
  private readonly offlineRoomTtlMs?: number;
  private readonly codeGenerator: () => string;
  private readonly rooms = new Map<string, RoomInstance>();

  constructor(options: RoomManagerOptions) {
    this.presetStore = options.presetStore;
    this.aiDelayMs = options.aiDelayMs;
    this.offlineRoomTtlMs = options.offlineRoomTtlMs;
    this.codeGenerator = options.codeGenerator ?? defaultGenerateRoomCode;
  }

  getRoom(roomCode: string): RoomInstance | undefined {
    return this.rooms.get(roomCode.trim().toUpperCase());
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  async createRoom(params: {
    readonly playerToken: string;
    readonly nickname: string;
    readonly transport: RoomClientTransport;
    readonly presetId?: string;
    readonly seed?: number;
  }): Promise<{ readonly room: RoomInstance; readonly joined: RoomJoinedResult }> {
    const playerToken = normalizePlayerToken(params.playerToken);
    const nickname = normalizeNickname(params.nickname);

    let preset;
    if (params.presetId !== undefined) {
      if (typeof params.presetId !== 'string' || params.presetId.trim().length === 0) {
        throw new RoomProtocolError('BAD_REQUEST', 'presetId 必须为非空字符串');
      }
      preset = await this.presetStore.getById(params.presetId.trim());
      if (!preset) {
        throw new RoomProtocolError('NOT_FOUND', `未找到玩法预设: ${params.presetId}`);
      }
      if (!preset.enabled) {
        throw new RoomProtocolError('PRESET_DISABLED', `玩法预设已停用: ${params.presetId}`);
      }
    } else {
      preset = await this.presetStore.getDefaultPreset();
    }

    const roomCode = this.allocateUniqueRoomCode();
    const room = new RoomInstance({
      roomCode,
      selectedPresetId: preset.id,
      config: preset.config,
      hostToken: playerToken,
      hostNickname: nickname,
      hostTransport: params.transport,
      aiDelayMs: this.aiDelayMs,
      offlineRoomTtlMs: this.offlineRoomTtlMs,
      seed: params.seed,
      onDestroyed: (code) => {
        if (this.rooms.get(code) === room) {
          this.rooms.delete(code);
        }
      },
    });

    this.rooms.set(roomCode, room);
    const joined = room.buildJoinedResult(0, false);
    return { room, joined };
  }

  joinRoom(params: {
    readonly roomCode: string;
    readonly playerToken: string;
    readonly nickname: string;
    readonly transport: RoomClientTransport;
  }): { readonly room: RoomInstance; readonly joined: RoomJoinedResult } {
    const code = normalizeRoomCode(params.roomCode);
    const playerToken = normalizePlayerToken(params.playerToken);
    const nickname = normalizeNickname(params.nickname);

    const room = this.rooms.get(code);
    if (!room || room.isDestroyed()) {
      throw new RoomProtocolError('ROOM_NOT_FOUND', `房间 ${code} 不存在或已关闭`);
    }

    const joined = room.join(playerToken, nickname, params.transport);
    return { room, joined };
  }

  reconnectRoom(params: {
    readonly roomCode: string;
    readonly playerToken: string;
    readonly transport: RoomClientTransport;
    readonly nickname?: string;
  }): { readonly room: RoomInstance; readonly joined: RoomJoinedResult } {
    const code = normalizeRoomCode(params.roomCode);
    const playerToken = normalizePlayerToken(params.playerToken);
    const nickname =
      params.nickname !== undefined ? normalizeNickname(params.nickname) : undefined;

    const room = this.rooms.get(code);
    if (!room || room.isDestroyed()) {
      throw new RoomProtocolError('ROOM_NOT_FOUND', `房间 ${code} 不存在或已关闭`);
    }

    const joined = room.reconnect(playerToken, params.transport, nickname);
    return { room, joined };
  }

  disposeAll(): void {
    const allRooms = Array.from(this.rooms.values());
    this.rooms.clear();
    for (const room of allRooms) {
      room.destroy();
    }
  }

  private allocateUniqueRoomCode(): string {
    const MAX_ATTEMPTS = 128;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const candidate = this.codeGenerator().trim().toUpperCase();
      if (ROOM_CODE_PATTERN.test(candidate) && !this.rooms.has(candidate)) {
        return candidate;
      }
    }
    throw new RoomProtocolError('INTERNAL_ERROR', '无法生成唯一房间号，请稍后重试');
  }
}
