import fs from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MCR_STANDARD_PRESET,
  type PlayerView,
  type ReplayRecord,
  type SeatIndex,
} from '../../src/core';
import type {
  AdminLoginResponse,
  ApiFailure,
  ApiSuccess,
  DuplicatePresetResponse,
  MatchSummary,
  PresetListPayload,
  ServerWsMessage,
  SetDefaultPresetResponse,
  UpdatePresetResponse,
} from '../../src/protocol';
import { createMcrHuEvaluator } from '../../src/algo';
import { McrRuleSet } from '../../src/rules';
import { ReplayPlayer } from '../../src/engine';
import {
  E2EWsClient,
  assertPacketAntiCheatInvariants,
  pickSimpleAction,
  startE2EServer,
  type E2EServerHandle,
} from './helpers';

interface HumanSeatClient {
  readonly seat: SeatIndex;
  readonly client: E2EWsClient;
  latestView: PlayerView | null;
  latestSummary: MatchSummary | null;
  replays: ReplayRecord[];
}

function assertMcrPacketZeroLeak(
  messages: readonly ServerWsMessage[],
  mySeat: SeatIndex,
  options: { readonly isMultiHuman: boolean },
): void {
  // Base PROTOCOL_V2 §4.2 checks (hands, concealed kongs, tile_draw, meld_kong, turn_attention, godMode, replay timing)
  assertPacketAntiCheatInvariants(messages, mySeat, options);

  // Additional MCR v3.0 check: flower_replace audioCue must NEVER carry replacementTile or tile/tiles
  for (const msg of messages) {
    if (msg.type !== 'game.state') continue;
    for (const cue of msg.payload.audioCues) {
      if (cue.kind === 'flower_replace') {
        expect('replacementTile' in cue).toBe(false);
        expect('tile' in cue).toBe(false);
        expect('tiles' in cue).toBe(false);
        expect(typeof cue.seat).toBe('number');
        expect(typeof cue.count).toBe('number');
        expect(cue.count).toBeGreaterThan(0);
      }
    }
  }
}

async function playMcrRoundToCompletion(humans: readonly HumanSeatClient[]): Promise<void> {
  const initialReplayCounts = humans.map((h) => h.replays.length);

  let wakeUp: (() => void) | null = null;
  const triggerWake = (): void => {
    if (wakeUp) {
      const fn = wakeUp;
      wakeUp = null;
      fn();
    }
  };

  const applyMsg = (h: HumanSeatClient, msg: ServerWsMessage): void => {
    if (msg.type === 'game.state') {
      h.latestView = msg.payload.view;
      h.latestSummary = msg.payload.matchSummary;
      triggerWake();
    } else if (msg.type === 'game.replay') {
      h.replays.push(msg.payload.replay);
      triggerWake();
    }
  };

  for (const h of humans) {
    for (const msg of h.client.drainQueued()) {
      applyMsg(h, msg);
    }
  }

  const unsubs = humans.map((h) => h.client.subscribe((msg) => applyMsg(h, msg)));

  const waitForAnyUpdate = (timeoutMs = 10_000): Promise<void> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (wakeUp === onWake) wakeUp = null;
        reject(new Error(`Timed out waiting for MCR multiplayer update after ${timeoutMs}ms`));
      }, timeoutMs);
      const onWake = (): void => {
        clearTimeout(timer);
        resolve();
      };
      wakeUp = onWake;
    });

  try {
    let guard = 0;
    while (guard < 900) {
      guard += 1;

      const allFinished = humans.every(
        (h, idx) => h.latestView?.phase === 'round_over' && h.replays.length > initialReplayCounts[idx],
      );
      if (allFinished) break;

      const allRoundOver = humans.every((h) => h.latestView?.phase === 'round_over');
      if (allRoundOver) {
        await waitForAnyUpdate(10_000);
        continue;
      }

      const actor = humans.find((h) => h.latestView && h.latestView.legalActions.length > 0);
      if (actor && actor.latestView) {
        const action = pickSimpleAction(actor.latestView);
        const nextUpdate = waitForAnyUpdate(10_000);
        actor.client.send({
          type: 'game.submit_action',
          payload: { action },
        });
        await nextUpdate;
        await new Promise((r) => setTimeout(r, 2));
      } else {
        await waitForAnyUpdate(10_000);
      }
    }

    for (let i = 0; i < humans.length; i++) {
      expect(humans[i].latestView?.phase).toBe('round_over');
      expect(humans[i].replays.length).toBe(initialReplayCounts[i] + 1);
    }
  } finally {
    for (const unsub of unsubs) {
      unsub();
    }
    for (const h of humans) {
      h.client.drainQueued();
    }
  }
}

describe('E2E: MCR (国标麻将 v3.0) Admin Presets, Full-Stack Multiplayer, Anti-Cheat, Reconnect & Replay', () => {
  const handles: E2EServerHandle[] = [];
  const tempRootsToClean: string[] = [];
  const openClients: E2EWsClient[] = [];

  afterEach(async () => {
    for (const c of openClients) {
      c.close();
    }
    openClients.length = 0;
    while (handles.length > 0) {
      const h = handles.pop()!;
      await h.close();
    }
    while (tempRootsToClean.length > 0) {
      const dir = tempRootsToClean.pop()!;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('1) verifies 5 builtin readonly presets (3 Henan + 2 MCR), duplicates MCR preset, edits minFan, sets global default, and persists across restart', async () => {
    const server1 = await startE2EServer({ adminPassword: 'mcr-e2e-password' });
    handles.push(server1);
    tempRootsToClean.push(server1.rootTmpDir);

    // Public presets list contains all 5 builtin presets, default is still henan_hun
    const pubBefore = (await (
      await fetch(`${server1.baseUrl}/api/presets`)
    ).json()) as ApiSuccess<PresetListPayload>;
    expect(pubBefore.ok).toBe(true);
    expect(pubBefore.data.presets).toHaveLength(5);
    const ids = pubBefore.data.presets.map((p) => p.id);
    expect(ids).toEqual(
      expect.arrayContaining(['henan_hun', 'henan_plain', 'henan_nowind', 'mcr_standard', 'mcr_casual']),
    );
    expect(pubBefore.data.defaultPresetId).toBe('henan_hun');

    // Login as admin
    const loginRes = (await (
      await fetch(`${server1.baseUrl}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'mcr-e2e-password' }),
      })
    ).json()) as ApiSuccess<AdminLoginResponse>;
    const authHeaders = {
      Authorization: `Bearer ${loginRes.data.token}`,
      'Content-Type': 'application/json',
    };

    // Builtin MCR preset is readonly (edit & delete rejected)
    const editBuiltin = await fetch(`${server1.baseUrl}/api/admin/presets/mcr_standard`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ name: '篡改国标' }),
    });
    expect(editBuiltin.status).toBe(403);
    expect(((await editBuiltin.json()) as ApiFailure).error.code).toBe('BUILTIN_PRESET_READONLY');

    const delBuiltin = await fetch(`${server1.baseUrl}/api/admin/presets/mcr_casual`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(delBuiltin.status).toBe(403);

    // Duplicate builtin mcr_standard -> custom MCR preset
    const dupRes = await fetch(`${server1.baseUrl}/api/admin/presets/mcr_standard/duplicate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: '自定义国标6番局' }),
    });
    expect(dupRes.status).toBe(201);
    const duplicated = ((await dupRes.json()) as ApiSuccess<DuplicatePresetResponse>).data.preset;
    expect(duplicated.isBuiltin).toBe(false);
    expect(duplicated.config.ruleSetId).toBe('mcr');

    // Update duplicated preset's minFan to 6
    const updateRes = await fetch(`${server1.baseUrl}/api/admin/presets/${duplicated.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        config: {
          ...duplicated.config,
          minFan: 6,
          totalRounds: 8,
        },
      }),
    });
    expect(updateRes.status).toBe(200);
    const updated = ((await updateRes.json()) as ApiSuccess<UpdatePresetResponse>).data.preset;
    expect(updated.config.minFan).toBe(6);
    expect(updated.config.totalRounds).toBe(8);

    // Set custom MCR preset as global default
    const setDefaultRes = await fetch(
      `${server1.baseUrl}/api/admin/presets/${duplicated.id}/set-default`,
      { method: 'POST', headers: authHeaders },
    );
    expect(setDefaultRes.status).toBe(200);
    expect(
      ((await setDefaultRes.json()) as ApiSuccess<SetDefaultPresetResponse>).data.defaultPresetId,
    ).toBe(duplicated.id);

    // Restart server on the same dataDir and verify full persistence
    const persistedDataDir = server1.paths.dataDir;
    await server1.close({ keepDataDir: true });
    handles.pop();

    const server2 = await startE2EServer({
      dataDir: persistedDataDir,
      adminPassword: 'mcr-e2e-password',
    });
    handles.push(server2);

    const pubAfter = (await (
      await fetch(`${server2.baseUrl}/api/presets`)
    ).json()) as ApiSuccess<PresetListPayload>;
    expect(pubAfter.ok).toBe(true);
    expect(pubAfter.data.defaultPresetId).toBe(duplicated.id);
    const restored = pubAfter.data.presets.find((p) => p.id === duplicated.id);
    expect(restored).toBeDefined();
    expect(restored!.name).toBe('自定义国标6番局');
    expect(restored!.config.ruleSetId).toBe('mcr');
    expect(restored!.config.minFan).toBe(6);
    expect(restored!.config.totalRounds).toBe(8);
  });

  it(
    '2) switches room between Henan and MCR presets, completes a fixed 4-round MCR match with bots, and asserts zero hidden-info leaks on all packets',
    { timeout: 60_000 },
    async () => {
      const srv = await startE2EServer({ adminPassword: '', aiDelayMs: 0 });
      handles.push(srv);

      const p0 = await E2EWsClient.connect(srv.wsUrl);
      const p1 = await E2EWsClient.connect(srv.wsUrl);
      openClients.push(p0, p1);

      // Create room with Henan preset first
      p0.send({
        type: 'room.create',
        payload: { playerToken: 'mcr-host', nickname: '国标房主', presetId: 'henan_hun' },
      });
      const j0 = await p0.waitForType('room.joined');
      const roomCode = j0.payload.roomCode;
      expect(j0.payload.roomState.config.ruleSetId).toBe('henan');

      // Second human joins (multi-human -> godMode strictly forbidden)
      p1.send({
        type: 'room.join',
        payload: { roomCode, playerToken: 'mcr-guest', nickname: '国标牌友' },
      });
      await p1.waitForType('room.joined');
      await p0.waitForType('room.state');

      // Switch room preset from Henan -> MCR (mcr_casual so wins/81-fan settlements happen frequently in 4 rounds)
      p0.send({
        type: 'room.update_config',
        payload: {
          presetId: 'mcr_casual',
          config: { ...MCR_STANDARD_PRESET, presetId: 'mcr_casual', minFan: 0, totalRounds: 4 },
        },
      });
      const switched = await p0.waitForPredicate(
        (m) => m.type === 'room.state' && m.payload.roomState.config.ruleSetId === 'mcr',
      );
      expect(switched.type).toBe('room.state');
      if (switched.type === 'room.state') {
        expect(switched.payload.roomState.godModeAllowed).toBe(false);
        expect(switched.payload.roomState.config.includeFlowers).toBe(true);
      }

      // Fill remaining 2 seats with MCR bots & start match
      p0.send({ type: 'room.fill_bots', payload: {} });
      await p0.waitForPredicate(
        (m) => m.type === 'room.state' && m.payload.roomState.seats.every((s) => s.kind !== 'empty'),
      );

      p0.send({ type: 'room.start_match', payload: {} });
      const s0 = await p0.waitForType('game.state');
      const s1 = await p1.waitForType('game.state');
      expect(s0.payload.view.config.ruleSetId).toBe('mcr');
      expect(s0.payload.view.godMode).toBe(false);

      // Attempting godMode in multi-human MCR room must be rejected
      p0.send({ type: 'game.set_god_mode', requestId: 'mcr-god-deny', payload: { enabled: true } });
      const godErr = await p0.waitForType('error');
      expect(godErr.requestId).toBe('mcr-god-deny');
      expect(godErr.payload.code).toBe('GOD_MODE_FORBIDDEN');

      const humans: HumanSeatClient[] = [
        { seat: 0, client: p0, latestView: s0.payload.view, latestSummary: s0.payload.matchSummary, replays: [] },
        { seat: 1, client: p1, latestView: s1.payload.view, latestSummary: s1.payload.matchSummary, replays: [] },
      ];

      let totalFlowerCountObserved = 0;

      // Play all 4 rounds of the fixed East-wind MCR match
      for (let round = 1; round <= 4; round++) {
        await playMcrRoundToCompletion(humans);

        const view0 = humans[0].latestView!;
        expect(view0.roundIndex).toBe(round);
        expect(view0.dealerSeat).toBe(((round - 1) % 4) as SeatIndex);
        expect(view0.prevalentWind).toBe('east');

        // Zero-sum check every round
        const deltas = view0.settlement!.netDeltas;
        expect(deltas[0] + deltas[1] + deltas[2] + deltas[3]).toBe(0);
        const scores = humans[0].latestSummary!.scores;
        expect(scores[0] + scores[1] + scores[2] + scores[3]).toBe(0);

        totalFlowerCountObserved += view0.players.reduce((acc, p) => acc + p.flowers.length, 0);

        if (round < 4) {
          p0.send({ type: 'room.next_round', payload: {} });
          const n0 = await p0.waitForPredicate(
            (m) => m.type === 'game.state' && m.payload.view.roundIndex === round + 1,
          );
          const n1 = await p1.waitForPredicate(
            (m) => m.type === 'game.state' && m.payload.view.roundIndex === round + 1,
          );
          if (n0.type === 'game.state') {
            humans[0].latestView = n0.payload.view;
            humans[0].latestSummary = n0.payload.matchSummary;
          }
          if (n1.type === 'game.state') {
            humans[1].latestView = n1.payload.view;
            humans[1].latestSummary = n1.payload.matchSummary;
          }
        }
      }

      expect(humans[0].latestSummary!.roundsPlayed).toBe(4);
      expect(humans[0].latestSummary!.isMatchComplete).toBe(true);
      expect(totalFlowerCountObserved).toBeGreaterThan(0);

      // Assert zero hidden-info leaks on ALL recorded packets for BOTH human seats
      assertMcrPacketZeroLeak(p0.recordedMessages, 0, { isMultiHuman: true });
      assertMcrPacketZeroLeak(p1.recordedMessages, 1, { isMultiHuman: true });
    },
  );

  it(
    '3) reconnects an offline human mid-round in an MCR match and verifies post-round ReplayRecord consistency',
    { timeout: 45_000 },
    async () => {
      const srv = await startE2EServer({ adminPassword: '', aiDelayMs: 0 });
      handles.push(srv);

      const host = await E2EWsClient.connect(srv.wsUrl);
      const guest = await E2EWsClient.connect(srv.wsUrl);
      openClients.push(host, guest);

      host.send({
        type: 'room.create',
        payload: { playerToken: 'mcr-rc-host', nickname: '东家房主', presetId: 'mcr_standard' },
      });
      const roomCode = (await host.waitForType('room.joined')).payload.roomCode;

      guest.send({
        type: 'room.join',
        payload: { roomCode, playerToken: 'mcr-rc-guest', nickname: '南家断线' },
      });
      await guest.waitForType('room.joined');

      host.send({ type: 'room.fill_bots', payload: {} });
      await host.waitForPredicate(
        (m) => m.type === 'room.state' && m.payload.roomState.seats.every((s) => s.kind !== 'empty'),
      );

      host.send({ type: 'room.start_match', payload: {} });
      const hostStart = await host.waitForType('game.state');
      const guestStart = await guest.waitForType('game.state');
      expect(guestStart.payload.view.config.ruleSetId).toBe('mcr');

      // Disconnect guest mid-round
      guest.close();
      await host.waitForPredicate(
        (m) => m.type === 'room.state' && m.payload.roomState.seats[1].isOnline === false,
      );

      // Reconnect guest with same playerToken
      const guestReconnected = await E2EWsClient.connect(srv.wsUrl);
      openClients.push(guestReconnected);
      guestReconnected.send({
        type: 'room.reconnect',
        requestId: 'mcr-rc-1',
        payload: { roomCode, playerToken: 'mcr-rc-guest' },
      });
      const rejoined = await guestReconnected.waitForType('room.joined');
      expect(rejoined.requestId).toBe('mcr-rc-1');
      expect(rejoined.payload.reconnected).toBe(true);
      expect(rejoined.payload.mySeat).toBe(1);
      expect(rejoined.payload.gameState?.view.config.ruleSetId).toBe('mcr');
      expect(rejoined.payload.gameState?.view.godMode).toBe(false);

      // Complete the MCR round with reconnected guest
      const humans: HumanSeatClient[] = [
        {
          seat: 0,
          client: host,
          latestView: hostStart.payload.view,
          latestSummary: hostStart.payload.matchSummary,
          replays: [],
        },
        {
          seat: 1,
          client: guestReconnected,
          latestView: rejoined.payload.gameState!.view,
          latestSummary: rejoined.payload.gameState!.matchSummary,
          replays: [],
        },
      ];

      await playMcrRoundToCompletion(humans);

      // Verify post-round ReplayRecord replays identically to final settlement
      const record = humans[1].replays[0];
      expect(record).toBeDefined();
      expect(record.config.ruleSetId).toBe('mcr');
      const ruleSet = new McrRuleSet({ huEvaluator: createMcrHuEvaluator() });
      const replay = new ReplayPlayer(record, ruleSet);
      while (replay.currentStep < replay.totalSteps) {
        replay.stepForward();
      }
      const endView = replay.getView(1, true);
      expect(endView.phase).toBe('round_over');
      expect(endView.settlement).toEqual(humans[1].latestView!.settlement);
      for (let s = 0; s < 4; s++) {
        expect(endView.players[s].flowers).toEqual(humans[1].latestView!.players[s].flowers);
        expect(endView.players[s].score).toBe(humans[1].latestView!.players[s].score);
      }

      // Packet anti-cheat invariants on both sockets
      assertMcrPacketZeroLeak(host.recordedMessages, 0, { isMultiHuman: true });
      assertMcrPacketZeroLeak(guestReconnected.recordedMessages, 1, { isMultiHuman: true });
    },
  );
});
