import { describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_PRESETS,
  HENAN_HUN_PRESET,
  HENAN_NOWIND_PRESET,
  HENAN_PLAIN_PRESET,
  MCR_CASUAL_PRESET,
  MCR_STANDARD_PRESET,
  type Action,
  type GameEvent,
  type PlayerView,
  type SeatIndex,
} from '../../src/core';
import {
  WS_CLOSE_CODES,
  WS_CLOSE_REASONS,
  type ManagedPreset,
  type PresetListPayload,
  type ServerWsMessage,
} from '../../src/protocol';
import type { PresetStore } from '../../src/server/types';
import {
  ROOM_CODE_PATTERN,
  RoomManager,
  RoomProtocolError,
  projectAudioCues,
  type RoomClientTransport,
} from '../../src/server/rooms';

function createMockPresetStore(overrides?: {
  presets?: ManagedPreset[];
  defaultPresetId?: string;
}): PresetStore {
  const now = '2026-01-01T00:00:00.000Z';
  const presets: ManagedPreset[] = overrides?.presets ?? [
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
    {
      id: 'mcr_standard',
      name: BUILTIN_PRESETS[3].name,
      description: BUILTIN_PRESETS[3].description,
      isBuiltin: true,
      enabled: true,
      order: 3,
      config: MCR_STANDARD_PRESET,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'mcr_casual',
      name: BUILTIN_PRESETS[4].name,
      description: BUILTIN_PRESETS[4].description,
      isBuiltin: true,
      enabled: true,
      order: 4,
      config: MCR_CASUAL_PRESET,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'custom_disabled',
      name: 'Disabled Custom',
      description: 'Disabled',
      isBuiltin: false,
      enabled: false,
      order: 5,
      config: { ...HENAN_PLAIN_PRESET, presetId: 'custom' },
      createdAt: now,
      updatedAt: now,
    },
  ];
  const defaultPresetId = overrides?.defaultPresetId ?? 'henan_hun';

  const listAll = async (): Promise<PresetListPayload> => ({
    presets,
    defaultPresetId,
  });

  return {
    init: async () => {},
    listPublic: async () => ({
      presets: presets.filter((p) => p.enabled),
      defaultPresetId,
    }),
    listAll,
    getById: async (id) => presets.find((p) => p.id === id) ?? null,
    getDefaultPreset: async () =>
      presets.find((p) => p.id === defaultPresetId) ?? presets[0],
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

interface MockTransport extends RoomClientTransport {
  readonly messages: ServerWsMessage[];
  readonly closedWith: Array<{ code: number; reason: string }>;
  latestGameState(): Extract<ServerWsMessage, { type: 'game.state' }>['payload'] | null;
  latestRoomState(): Extract<ServerWsMessage, { type: 'room.state' }>['payload']['roomState'] | null;
  latestReplay(): Extract<ServerWsMessage, { type: 'game.replay' }>['payload']['replay'] | null;
  clear(): void;
}

function createMockTransport(): MockTransport {
  const messages: ServerWsMessage[] = [];
  const closedWith: Array<{ code: number; reason: string }> = [];

  return {
    messages,
    closedWith,
    send(msg) {
      messages.push(msg);
    },
    close(code, reason) {
      closedWith.push({ code, reason });
    },
    latestGameState() {
      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (m.type === 'game.state') return m.payload;
      }
      return null;
    },
    latestRoomState() {
      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (m.type === 'room.state') return m.payload.roomState;
      }
      return null;
    },
    latestReplay() {
      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (m.type === 'game.replay') return m.payload.replay;
      }
      return null;
    },
    clear() {
      messages.length = 0;
    },
  };
}

function pickSimpleLegalAction(view: PlayerView): Action {
  const actions = view.legalActions;
  if (actions.length === 0) {
    throw new Error(`No legal actions for seat ${view.viewerSeat}`);
  }
  const hu = actions.find((a) => a.type === 'hu');
  if (hu) return hu;
  const xiapao = actions.find((a) => a.type === 'select_xiapao');
  if (xiapao) return xiapao;
  const pass = actions.find((a) => a.type === 'pass');
  if (pass) return pass;
  const discard = actions.find((a) => a.type === 'discard');
  if (discard) return discard;
  return actions[0];
}

function assertViewRedacted(view: PlayerView): void {
  expect(view.godMode).toBe(false);
  for (let s = 0; s < 4; s++) {
    const p = view.players[s];
    if (s === view.viewerSeat) {
      expect(p.hand).not.toBeNull();
    } else {
      expect(p.hand).toBeNull();
      for (const meld of p.melds) {
        if (meld.isConcealed) {
          expect(meld.tiles).toBeNull();
        }
      }
    }
  }
}

describe('RoomManager & RoomInstance', () => {
  it('creates rooms with 6-char codes, handles collision retry, and validates presets/nicknames', async () => {
    const codes = ['123456', '123456', '654321'];
    let idx = 0;
    const manager = new RoomManager({
      presetStore: createMockPresetStore(),
      aiDelayMs: 0,
      codeGenerator: () => codes[idx++] ?? '999999',
    });

    const t1 = createMockTransport();
    const { room: r1, joined: j1 } = await manager.createRoom({
      playerToken: 'tok-1',
      nickname: '  张三  ',
      transport: t1,
    });
    expect(r1.roomCode).toBe('123456');
    expect(ROOM_CODE_PATTERN.test(r1.roomCode)).toBe(true);
    expect(j1.mySeat).toBe(0);
    expect(j1.roomState.seats[0].name).toBe('张三');
    expect(j1.roomState.selectedPresetId).toBe('henan_hun');
    expect(j1.roomState.godModeAllowed).toBe(true);

    // Collision on '123456' retries and picks '654321'
    const t2 = createMockTransport();
    const { room: r2 } = await manager.createRoom({
      playerToken: 'tok-2',
      nickname: '李四',
      presetId: 'henan_plain',
      transport: t2,
    });
    expect(r2.roomCode).toBe('654321');
    expect(r2.getRoomStateView().selectedPresetId).toBe('henan_plain');
    expect(manager.getRoomCount()).toBe(2);

    // Disabled preset rejected
    await expect(
      manager.createRoom({
        playerToken: 'tok-3',
        nickname: '王五',
        presetId: 'custom_disabled',
        transport: createMockTransport(),
      }),
    ).rejects.toMatchObject({ code: 'PRESET_DISABLED' });

    // Unknown preset rejected
    await expect(
      manager.createRoom({
        playerToken: 'tok-3',
        nickname: '王五',
        presetId: 'does_not_exist',
        transport: createMockTransport(),
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // Invalid nickname rejected
    await expect(
      manager.createRoom({
        playerToken: 'tok-3',
        nickname: '   ',
        transport: createMockTransport(),
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    manager.disposeAll();
  });

  it('supports join, host controls, host transfer on leave, and empty room cleanup', async () => {
    const manager = new RoomManager({
      presetStore: createMockPresetStore(),
      aiDelayMs: 0,
    });

    const t0 = createMockTransport();
    const t1 = createMockTransport();
    const { room } = await manager.createRoom({
      playerToken: 'tok-0',
      nickname: '房主A',
      transport: t0,
    });

    const { joined: j1 } = manager.joinRoom({
      roomCode: `  ${room.roomCode.toLowerCase()}  `,
      playerToken: 'tok-1',
      nickname: '玩家B',
      transport: t1,
    });
    expect(j1.mySeat).toBe(1);
    expect(j1.roomState.humanCount).toBe(2);
    expect(j1.roomState.godModeAllowed).toBe(false);
    expect(t0.latestRoomState()?.seats[1].name).toBe('玩家B');

    // Non-host cannot add bot or update config
    expect(() => room.addBot(1)).toThrow(RoomProtocolError);
    expect(() => room.updateConfig(1, HENAN_NOWIND_PRESET, 'henan_nowind')).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' }),
    );

    // Invalid rule config (!enableHun && enableFourHunWin) rejected
    expect(() =>
      room.updateConfig(0, { ...HENAN_PLAIN_PRESET, enableHun: false, enableFourHunWin: true }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RULE_CONFIG' }));

    // Host updates config & manages bots
    room.updateConfig(0, HENAN_NOWIND_PRESET, 'henan_nowind');
    expect(room.getRoomStateView().config.enableXiaPao).toBe(false);

    room.addBot(0, 2);
    expect(() => room.addBot(0, 2)).toThrow(expect.objectContaining({ code: 'SEAT_OCCUPIED' }));
    expect(() => room.removeBot(0, 1)).toThrow(expect.objectContaining({ code: 'SEAT_NOT_BOT' }));

    room.fillBots(0);
    expect(room.getRoomStateView().canStart).toBe(true);
    room.removeBot(0, 3);
    expect(room.getRoomStateView().canStart).toBe(false);

    // Host leaves -> host transfers to seat 1
    room.leave(0);
    expect(room.getHostSeat()).toBe(1);
    expect(room.getRoomStateView().seats[0].kind).toBe('empty');
    expect(room.getRoomStateView().seats[1].isHost).toBe(true);
    expect(room.getRoomStateView().godModeAllowed).toBe(true);

    // Last human leaves -> room destroyed and removed from RoomManager
    room.leave(1);
    expect(room.isDestroyed()).toBe(true);
    expect(manager.getRoomCount()).toBe(0);
    expect(manager.getRoom(room.roomCode)).toBeUndefined();
  });

  it('plays a complete single-human + 3-bot round with replay, nextRound, rematch, and godMode', async () => {
    const manager = new RoomManager({
      presetStore: createMockPresetStore(),
      aiDelayMs: 0,
    });

    const t0 = createMockTransport();
    const { room } = await manager.createRoom({
      playerToken: 'solo-token',
      nickname: '单人玩家',
      presetId: 'henan_nowind', // no xiapao, free mode
      transport: t0,
      seed: 42,
    });

    // Update to fixed 4 rounds to test nextRound & rematch
    room.updateConfig(0, { ...HENAN_NOWIND_PRESET, matchMode: 'fixed', totalRounds: 4 }, null);
    room.fillBots(0);
    room.startMatch(0, 42);

    // Single human room allows godMode
    room.setGodMode(0, true);
    expect(t0.latestGameState()?.view.godMode).toBe(true);
    expect(t0.latestGameState()?.view.players[1].hand).not.toBeNull();
    room.setGodMode(0, false);
    expect(t0.latestGameState()?.view.godMode).toBe(false);

    // Play round 1 to completion
    let safety = 0;
    while (room.getPhase() === 'playing' && safety < 500) {
      safety += 1;
      const gs = t0.latestGameState();
      expect(gs).not.toBeNull();
      assertViewRedacted(gs!.view);
      const action = pickSimpleLegalAction(gs!.view);
      room.submitAction(0, action);
    }

    expect(room.getPhase()).toBe('round_over');
    expect(t0.latestReplay()).not.toBeNull();
    expect(t0.latestGameState()?.matchSummary.roundsPlayed).toBe(1);

    // Cannot submit action during round_over
    expect(() => room.submitAction(0, { type: 'pass', seat: 0 })).toThrow(
      expect.objectContaining({ code: 'INVALID_ACTION' }),
    );

    // Advance to round 2
    room.nextRound(0, 100);
    expect(room.getPhase()).toBe('playing');
    expect(t0.latestGameState()?.view.roundIndex).toBe(2);

    // Play round 2 to completion and return to waiting
    safety = 0;
    while (room.getPhase() === 'playing' && safety < 500) {
      safety += 1;
      const action = pickSimpleLegalAction(t0.latestGameState()!.view);
      room.submitAction(0, action);
    }
    expect(room.getPhase()).toBe('round_over');

    room.restartMatch(0, 'back_to_waiting');
    expect(room.getPhase()).toBe('waiting');
    expect(room.getRoomStateView().canStart).toBe(true);

    manager.disposeAll();
  });

  it('enforces multi-human anti-cheat, offline takeover (host + fallback), and reconnect recovery', async () => {
    const manager = new RoomManager({
      presetStore: createMockPresetStore(),
      aiDelayMs: 0,
    });

    const t0 = createMockTransport();
    const t1 = createMockTransport();
    const { room } = await manager.createRoom({
      playerToken: 'host-tok',
      nickname: '房主',
      presetId: 'henan_hun',
      transport: t0,
      seed: 12345,
    });
    manager.joinRoom({
      roomCode: room.roomCode,
      playerToken: 'guest-tok',
      nickname: '牌友',
      transport: t1,
    });
    room.fillBots(0);
    room.startMatch(0, 12345);

    // Multi-human strictly forbids godMode
    expect(() => room.setGodMode(0, true)).toThrow(
      expect.objectContaining({ code: 'GOD_MODE_FORBIDDEN' }),
    );
    expect(() => room.setGodMode(1, true)).toThrow(
      expect.objectContaining({ code: 'GOD_MODE_FORBIDDEN' }),
    );

    // Cross-seat forged action rejected
    expect(() => room.submitAction(0, { type: 'select_xiapao', seat: 1, pao: 1 })).toThrow(
      expect.objectContaining({ code: 'INVALID_ACTION' }),
    );

    // Host submits xiapao; game still waits for seat 1 (guest)
    room.submitAction(0, { type: 'select_xiapao', seat: 0, pao: 2 });
    expect(t1.latestGameState()?.view.phase).toBe('xiapao');

    // Guest disconnects -> room stays alive, guest marked offline
    room.handleDisconnect(1, t1);
    expect(room.isDestroyed()).toBe(false);
    expect(room.getRoomStateView().seats[1].isOnline).toBe(false);
    expect(room.getRoomStateView().takeoverAuthoritySeat).toBe(0);

    // Cannot takeover online seat
    expect(() => room.takeoverSeat(0, 0)).toThrow(
      expect.objectContaining({ code: 'SEAT_NOT_OFFLINE' }),
    );

    // Host triggers bot takeover for offline seat 1 -> AI finishes xiapao & deals immediately!
    room.takeoverSeat(0, 1);
    expect(room.getRoomStateView().seats[1].isBotTakeover).toBe(true);
    expect(t0.latestGameState()?.view.phase).not.toBe('xiapao');
    assertViewRedacted(t0.latestGameState()!.view);

    // Guest reconnects with new transport -> automatically cancels bot takeover
    const t1New = createMockTransport();
    const reconnected = manager.reconnectRoom({
      roomCode: room.roomCode,
      playerToken: 'guest-tok',
      transport: t1New,
    });
    expect(reconnected.joined.reconnected).toBe(true);
    expect(reconnected.joined.mySeat).toBe(1);
    expect(reconnected.joined.roomState.seats[1].isOnline).toBe(true);
    expect(reconnected.joined.roomState.seats[1].isBotTakeover).toBe(false);
    expect(reconnected.joined.gameState).not.toBeNull();
    assertViewRedacted(reconnected.joined.gameState!.view);

    // Replacing active connection closes old transport with code 4001
    const t1Replaced = createMockTransport();
    manager.reconnectRoom({
      roomCode: room.roomCode,
      playerToken: 'guest-tok',
      transport: t1Replaced,
    });
    expect(t1New.closedWith).toEqual([
      {
        code: WS_CLOSE_CODES.REPLACED_BY_NEW_CONNECTION,
        reason: WS_CLOSE_REASONS.REPLACED_BY_NEW_CONNECTION,
      },
    ]);

    // Host disconnects -> seat 1 becomes fallback takeoverAuthoritySeat and can takeover host!
    room.handleDisconnect(0, t0);
    expect(room.getRoomStateView().takeoverAuthoritySeat).toBe(1);
    room.takeoverSeat(1, 0);
    expect(room.getRoomStateView().seats[0].isBotTakeover).toBe(true);

    // Play rest of round with seat 1 human & seat 0 bot-taken-over
    let safety = 0;
    while (room.getPhase() === 'playing' && safety < 500) {
      safety += 1;
      const gs = t1Replaced.latestGameState() ?? reconnected.joined.gameState;
      expect(gs).not.toBeNull();
      assertViewRedacted(gs!.view);
      if (gs!.view.legalActions.length > 0) {
        room.submitAction(1, pickSimpleLegalAction(gs!.view));
      } else {
        break;
      }
    }
    expect(room.getPhase()).toBe('round_over');

    // Host reconnects after round_over -> regains host & cancels takeover
    const t0New = createMockTransport();
    const hostBack = manager.reconnectRoom({
      roomCode: room.roomCode,
      playerToken: 'host-tok',
      transport: t0New,
    });
    expect(hostBack.joined.roomState.hostSeat).toBe(0);
    expect(hostBack.joined.roomState.takeoverAuthoritySeat).toBe(0);
    expect(hostBack.joined.roomState.seats[0].isBotTakeover).toBe(false);
    expect(hostBack.joined.latestReplay).not.toBeNull();

    manager.disposeAll();
  });

  it('redacts AudioCueEvent strictly (no tile on draw, no tiles on kong, private turn_attention)', () => {
    const dummyEvents: GameEvent[] = [
      {
        seq: 1,
        type: 'tile_drawn',
        seat: 2,
        tile: 77,
        fromTail: false,
        remainingWallCount: 50,
      },
      {
        seq: 2,
        type: 'meld_formed',
        seat: 2,
        meld: {
          type: 'concealed_kong',
          tiles: [12, 13, 14, 15],
          isConcealed: true,
        },
      },
      {
        seq: 3,
        type: 'tile_discarded',
        seat: 2,
        tile: 33,
      },
    ];

    const baseView = {
      viewerSeat: 0 as SeatIndex,
      godMode: false,
      roundIndex: 1,
      config: HENAN_HUN_PRESET,
      phase: 'awaiting_claim' as const,
      dealerSeat: 0 as SeatIndex,
      prevalentWind: 'east' as const,
      turnSeat: 2 as SeatIndex,
      remainingWallCount: 50,
      hunIndicator: null,
      hunKind: null,
      players: [] as unknown as PlayerView['players'],
      lastDiscard: { seat: 2 as SeatIndex, tile: 33 },
      pendingAddedKong: null,
      legalActions: [{ type: 'pass' as const, seat: 0 as SeatIndex }],
      discardTenpaiHints: [],
      currentTenpaiWaits: [],
      settlement: null,
    } satisfies PlayerView;

    const cuesForEligible = projectAudioCues(dummyEvents, baseView, 0);
    expect(cuesForEligible).toEqual([
      { kind: 'tile_draw', seat: 2, fromTail: false },
      { kind: 'meld_kong', seat: 2, kongType: 'concealed_kong' },
      { kind: 'tile_discard', seat: 2, tile: 33 },
      { kind: 'turn_attention', reason: 'claim_available' },
    ]);
    // Verify no leaked tile/tiles fields
    expect('tile' in cuesForEligible[0]).toBe(false);
    expect('tiles' in cuesForEligible[1]).toBe(false);

    // Bystander with no legal actions MUST NOT receive turn_attention
    const bystanderView: PlayerView = {
      ...baseView,
      viewerSeat: 1,
      legalActions: [],
    };
    const cuesForBystander = projectAudioCues(dummyEvents, bystanderView, 1);
    expect(cuesForBystander.some((c) => c.kind === 'turn_attention')).toBe(false);
  });

  it('aggregates consecutive flower_replaced events per seat into redacted flower_replace cues without leaking tile IDs', () => {
    const flowerEvents: GameEvent[] = [
      { seq: 1, type: 'tiles_dealt', hands: [[], [], [], []], remainingWallCount: 91 },
      {
        seq: 2,
        type: 'flower_replaced',
        seat: 0,
        flowerTile: 136,
        replacementTile: 12,
        remainingWallCount: 90,
        isInitial: true,
      },
      {
        seq: 3,
        type: 'flower_replaced',
        seat: 0,
        flowerTile: 137,
        replacementTile: 45,
        remainingWallCount: 89,
        isInitial: true,
      },
      {
        seq: 4,
        type: 'flower_replaced',
        seat: 1,
        flowerTile: 138,
        replacementTile: 66,
        remainingWallCount: 88,
        isInitial: true,
      },
      {
        seq: 5,
        type: 'flower_replaced',
        seat: 3,
        flowerTile: 139,
        replacementTile: null,
        remainingWallCount: 0,
        isInitial: false,
      },
    ];

    const view = {
      viewerSeat: 2 as SeatIndex,
      godMode: false,
      roundIndex: 1,
      config: MCR_STANDARD_PRESET,
      phase: 'playing_turn' as const,
      dealerSeat: 0 as SeatIndex,
      prevalentWind: 'east' as const,
      turnSeat: 0 as SeatIndex,
      remainingWallCount: 88,
      hunIndicator: null,
      hunKind: null,
      players: [] as unknown as PlayerView['players'],
      lastDiscard: null,
      pendingAddedKong: null,
      legalActions: [],
      discardTenpaiHints: [],
      currentTenpaiWaits: [],
      settlement: null,
    } satisfies PlayerView;

    const cues = projectAudioCues(flowerEvents, view, 2);
    expect(cues).toEqual([
      { kind: 'round_deal' },
      { kind: 'flower_replace', seat: 0, count: 2 },
      { kind: 'flower_replace', seat: 1, count: 1 },
      { kind: 'flower_replace', seat: 3, count: 1 },
    ]);

    for (const cue of cues) {
      if (cue.kind === 'flower_replace') {
        expect('replacementTile' in cue).toBe(false);
        expect('flowerTile' in cue).toBe(false);
        expect('tile' in cue).toBe(false);
      }
    }
  });

  it('supports MCR rooms (McrRuleSet + McrAIPlayer), preset switching between Henan and MCR, and rejects invalid MCR configs', async () => {
    const manager = new RoomManager({
      presetStore: createMockPresetStore(),
      aiDelayMs: 0,
    });

    const t0 = createMockTransport();
    const { room } = await manager.createRoom({
      playerToken: 'mcr-host',
      nickname: '国标房主',
      presetId: 'mcr_casual',
      transport: t0,
      seed: 2026,
    });

    // Reject invalid MCR config and invalid minFan in waiting phase
    expect(() =>
      room.updateConfig(0, { ...MCR_STANDARD_PRESET, enableHun: true }, null),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RULE_CONFIG' }));
    expect(() =>
      room.updateConfig(0, { ...MCR_STANDARD_PRESET, minFan: -1 }, null),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RULE_CONFIG' }));

    // Fill 3 bots and play a full MCR round
    room.fillBots(0);
    room.startMatch(0, 2026);

    const firstState = t0.latestGameState();
    expect(firstState).not.toBeNull();
    expect(firstState!.view.config.ruleSetId).toBe('mcr');
    expect(firstState!.view.config.includeFlowers).toBe(true);
    expect(firstState!.view.config.allowChi).toBe(true);
    assertViewRedacted(firstState!.view);

    let safety = 0;
    while (room.getPhase() === 'playing' && safety < 500) {
      safety += 1;
      const gs = t0.latestGameState();
      expect(gs).not.toBeNull();
      assertViewRedacted(gs!.view);
      room.submitAction(0, pickSimpleLegalAction(gs!.view));
    }

    expect(room.getPhase()).toBe('round_over');
    expect(t0.latestReplay()?.config.ruleSetId).toBe('mcr');

    // Return to waiting, switch to Henan preset, and play a Henan round cleanly
    room.restartMatch(0, 'back_to_waiting');
    expect(room.getPhase()).toBe('waiting');
    room.updateConfig(0, HENAN_NOWIND_PRESET, 'henan_nowind');
    room.startMatch(0, 3030);
    expect(t0.latestGameState()?.view.config.ruleSetId).toBe('henan');

    safety = 0;
    while (room.getPhase() === 'playing' && safety < 500) {
      safety += 1;
      const gs = t0.latestGameState()!;
      room.submitAction(0, pickSimpleLegalAction(gs.view));
    }
    expect(room.getPhase()).toBe('round_over');
    expect(t0.latestReplay()?.config.ruleSetId).toBe('henan');

    manager.disposeAll();
  });

  it('cancels async AI timers cleanly when room is destroyed', async () => {
    vi.useFakeTimers();
    try {
      const manager = new RoomManager({
        presetStore: createMockPresetStore(),
        aiDelayMs: [100, 100],
      });

      const t0 = createMockTransport();
      const { room } = await manager.createRoom({
        playerToken: 'async-tok',
        nickname: '异步测试',
        presetId: 'henan_nowind',
        transport: t0,
        seed: 7,
      });
      room.fillBots(0);
      room.startMatch(0, 7);

      // Submit seat 0 discard so seat 1 AI schedules timer
      const gs = t0.latestGameState()!;
      room.submitAction(0, pickSimpleLegalAction(gs.view));
      expect(t0.latestGameState()?.isAiThinking).toBe(true);

      // Destroy room before timer fires; advancing timers should not throw or send messages
      t0.clear();
      room.destroy();
      await vi.advanceTimersByTimeAsync(500);
      expect(t0.messages.length).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
