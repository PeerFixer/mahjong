import { afterEach, describe, expect, it } from 'vitest';
import { HENAN_HUN_PRESET, type PlayerView, type SeatIndex } from '../../src/core';
import type { MatchSummary } from '../../src/protocol';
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
  replayCount: number;
}

/**
 * Drives a live multiplayer round over real WebSockets until all human clients
 * receive `round_over` and `game.replay`.
 */
async function playRoundToCompletion(humans: readonly HumanSeatClient[]): Promise<void> {
  const initialReplayCounts = humans.map((h) => h.replayCount);

  let wakeUp: (() => void) | null = null;
  const triggerWake = (): void => {
    if (wakeUp) {
      const fn = wakeUp;
      wakeUp = null;
      fn();
    }
  };

  const applyMsg = (h: HumanSeatClient, msg: import('../../src/protocol').ServerWsMessage): void => {
    if (msg.type === 'game.state') {
      h.latestView = msg.payload.view;
      h.latestSummary = msg.payload.matchSummary;
      triggerWake();
    } else if (msg.type === 'game.replay') {
      h.replayCount += 1;
      triggerWake();
    }
  };

  // Drain any already-queued messages before subscribing
  for (const h of humans) {
    for (const msg of h.client.drainQueued()) {
      applyMsg(h, msg);
    }
  }

  const unsubs = humans.map((h) => h.client.subscribe((msg) => applyMsg(h, msg)));

  const waitForAnyUpdate = (timeoutMs = 5000): Promise<void> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (wakeUp === onWake) wakeUp = null;
        reject(new Error(`Timed out waiting for multiplayer game update after ${timeoutMs}ms`));
      }, timeoutMs);
      const onWake = (): void => {
        clearTimeout(timer);
        resolve();
      };
      wakeUp = onWake;
    });

  try {
    let guard = 0;
    while (guard < 800) {
      guard += 1;

      const allFinished = humans.every(
        (h, idx) => h.latestView?.phase === 'round_over' && h.replayCount > initialReplayCounts[idx],
      );
      if (allFinished) {
        break;
      }

      const allRoundOver = humans.every((h) => h.latestView?.phase === 'round_over');
      if (allRoundOver) {
        await waitForAnyUpdate(5000);
        continue;
      }

      // Find any human with legal actions and submit one action
      const actor = humans.find((h) => h.latestView && h.latestView.legalActions.length > 0);
      if (actor && actor.latestView) {
        const action = pickSimpleAction(actor.latestView);
        const nextUpdate = waitForAnyUpdate(5000);
        actor.client.send({
          type: 'game.submit_action',
          payload: { action },
        });
        await nextUpdate;
        // Let sibling sockets receive their corresponding broadcast packet
        await new Promise((r) => setTimeout(r, 2));
      } else {
        await waitForAnyUpdate(5000);
      }
    }

    for (let i = 0; i < humans.length; i++) {
      expect(humans[i].latestView?.phase).toBe('round_over');
      expect(humans[i].replayCount).toBe(initialReplayCounts[i] + 1);
    }
  } finally {
    for (const unsub of unsubs) {
      unsub();
    }
    // Clear any queued messages already processed by subscribers
    for (const h of humans) {
      h.client.drainQueued();
    }
  }
}

describe('E2E: Multiplayer Rooms & Anti-Cheat Information Isolation', () => {
  const handles: E2EServerHandle[] = [];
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
  });

  it('d1) completes a 1-human + 3-bot single round, allows godMode toggle, and enforces hidden-info isolation when godMode is off', async () => {
    const srv = await startE2EServer({ adminPassword: '', aiDelayMs: 0 });
    handles.push(srv);

    const host = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(host);

    host.send({
      type: 'room.create',
      payload: { playerToken: 'solo-host', nickname: '单人玩家', presetId: 'henan_hun' },
    });
    const joined = await host.waitForType('room.joined');
    expect(joined.payload.mySeat).toBe(0);
    expect(joined.payload.roomState.godModeAllowed).toBe(true);

    host.send({ type: 'room.fill_bots', payload: {} });
    await host.waitForType('room.state');

    host.send({ type: 'room.start_match', payload: {} });
    const firstState = await host.waitForType('game.state');

    // In single-human room, toggling godMode ON reveals hands, and OFF hides them again
    host.send({ type: 'game.set_god_mode', payload: { enabled: true } });
    const godOn = await host.waitForType('game.state');
    expect(godOn.payload.view.godMode).toBe(true);

    host.send({ type: 'game.set_god_mode', payload: { enabled: false } });
    const godOff = await host.waitForType('game.state');
    expect(godOff.payload.view.godMode).toBe(false);

    const soloHuman: HumanSeatClient = {
      seat: 0,
      client: host,
      latestView: godOff.payload.view ?? firstState.payload.view,
      latestSummary: godOff.payload.matchSummary,
      replayCount: 0,
    };

    await playRoundToCompletion([soloHuman]);

    // Zero-sum score conservation
    const scores = soloHuman.latestSummary!.scores;
    expect(scores[0] + scores[1] + scores[2] + scores[3]).toBe(0);

    // Verify all recorded packets (when godMode === false) uphold anti-cheat invariants
    assertPacketAntiCheatInvariants(host.recordedMessages, 0, { isMultiHuman: false });
  });

  it('d2) completes a 2-human + 2-bot fixed 4-round match and verifies all 6 PROTOCOL_V2 anti-cheat invariants on captured packets', async () => {
    const srv = await startE2EServer({ adminPassword: '', aiDelayMs: 0 });
    handles.push(srv);

    const p0 = await E2EWsClient.connect(srv.wsUrl);
    const p1 = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(p0, p1);

    p0.send({
      type: 'room.create',
      payload: { playerToken: 'mix-p0', nickname: '房主东', presetId: 'henan_hun' },
    });
    const j0 = await p0.waitForType('room.joined');
    const roomCode = j0.payload.roomCode;

    // Host configures a fixed 4-round match
    p0.send({
      type: 'room.update_config',
      payload: {
        presetId: null,
        config: {
          ...HENAN_HUN_PRESET,
          matchMode: 'fixed',
          totalRounds: 4,
        },
      },
    });
    const cfgState = await p0.waitForType('room.state');
    expect(cfgState.payload.roomState.config.totalRounds).toBe(4);

    // Second human joins
    p1.send({
      type: 'room.join',
      payload: { roomCode, playerToken: 'mix-p1', nickname: '好友南' },
    });
    const j1 = await p1.waitForType('room.joined');
    expect(j1.payload.mySeat).toBe(1);
    expect(j1.payload.roomState.humanCount).toBe(2);
    expect(j1.payload.roomState.godModeAllowed).toBe(false);
    await p0.waitForPredicate(
      (m) => m.type === 'room.state' && m.payload.roomState.humanCount === 2,
    );

    // Fill remaining 2 seats with bots and start match
    p0.send({ type: 'room.fill_bots', payload: {} });
    await p0.waitForPredicate((m) => m.type === 'room.state' && m.payload.roomState.canStart);
    p0.send({ type: 'room.start_match', payload: {} });

    const s0 = await p0.waitForType('game.state');
    const s1 = await p1.waitForType('game.state');

    // Invariant 4: Multi-human godMode request must be rejected with GOD_MODE_FORBIDDEN
    p0.send({ type: 'game.set_god_mode', requestId: 'gm-p0', payload: { enabled: true } });
    const gmErr = await p0.waitForType('error');
    expect(gmErr.requestId).toBe('gm-p0');
    expect(gmErr.payload.code).toBe('GOD_MODE_FORBIDDEN');

    // Invariant 5: Cross-seat action forgery must be rejected with INVALID_ACTION
    p1.send({
      type: 'game.submit_action',
      requestId: 'forge-1',
      payload: { action: { type: 'select_xiapao', seat: 0, pao: 2 } },
    });
    const forgeErr = await p1.waitForType('error');
    expect(forgeErr.requestId).toBe('forge-1');
    expect(forgeErr.payload.code).toBe('INVALID_ACTION');

    const humans: HumanSeatClient[] = [
      { seat: 0, client: p0, latestView: s0.payload.view, latestSummary: s0.payload.matchSummary, replayCount: 0 },
      { seat: 1, client: p1, latestView: s1.payload.view, latestSummary: s1.payload.matchSummary, replayCount: 0 },
    ];

    // Play all 4 rounds of the fixed match to completion
    for (let round = 1; round <= 4; round++) {
      await playRoundToCompletion(humans);
      expect(humans[0].latestSummary?.roundsPlayed).toBe(round);
      expect(humans[0].latestSummary?.totalRounds).toBe(4);
      expect(humans[0].latestSummary?.isMatchComplete).toBe(round === 4);

      if (round < 4) {
        p0.send({ type: 'room.next_round', payload: {} });
        const nextS0 = await p0.waitForType('game.state');
        const nextS1 = await p1.waitForType('game.state');
        humans[0].latestView = nextS0.payload.view;
        humans[0].latestSummary = nextS0.payload.matchSummary;
        humans[1].latestView = nextS1.payload.view;
        humans[1].latestSummary = nextS1.payload.matchSummary;
      }
    }

    // Attempting next_round after fixed match completion is rejected
    p0.send({ type: 'room.next_round', requestId: 'over-next', payload: {} });
    const overErr = await p0.waitForType('error');
    expect(overErr.requestId).toBe('over-next');
    expect(overErr.payload.code).toBe('ROOM_NOT_READY');

    const finalScores = humans[0].latestSummary!.scores;
    expect(finalScores[0] + finalScores[1] + finalScores[2] + finalScores[3]).toBe(0);

    // Exhaustive packet-capture assertions for all 6 invariants on both clients
    assertPacketAntiCheatInvariants(p0.recordedMessages, 0, { isMultiHuman: true });
    assertPacketAntiCheatInvariants(p1.recordedMessages, 1, { isMultiHuman: true });
  }, 15_000);

  it('d3) completes a 4-human full round with strict packet-level anti-cheat isolation for all 4 seats', async () => {
    const srv = await startE2EServer({ adminPassword: '', aiDelayMs: 0 });
    handles.push(srv);

    const clients = await Promise.all([
      E2EWsClient.connect(srv.wsUrl),
      E2EWsClient.connect(srv.wsUrl),
      E2EWsClient.connect(srv.wsUrl),
      E2EWsClient.connect(srv.wsUrl),
    ]);
    openClients.push(...clients);

    clients[0].send({
      type: 'room.create',
      payload: { playerToken: 'four-0', nickname: '东家', presetId: 'henan_nowind' },
    });
    const j0 = await clients[0].waitForType('room.joined');
    const roomCode = j0.payload.roomCode;

    for (let i = 1; i < 4; i++) {
      clients[i].send({
        type: 'room.join',
        payload: { roomCode, playerToken: `four-${i}`, nickname: `玩家${i}` },
      });
      const ji = await clients[i].waitForType('room.joined');
      expect(ji.payload.mySeat).toBe(i);
      expect(ji.payload.roomState.godModeAllowed).toBe(false);
    }

    clients[0].send({ type: 'room.start_match', payload: {} });
    const humans: HumanSeatClient[] = [];
    for (let i = 0; i < 4; i++) {
      const gs = await clients[i].waitForType('game.state');
      humans.push({
        seat: i as SeatIndex,
        client: clients[i],
        latestView: gs.payload.view,
        latestSummary: gs.payload.matchSummary,
        replayCount: 0,
      });
    }

    await playRoundToCompletion(humans);

    // Zero-sum conservation across all 4 human seats
    const scores = humans[0].latestSummary!.scores;
    expect(scores[0] + scores[1] + scores[2] + scores[3]).toBe(0);

    // Packet-capture anti-cheat checks for all 4 human seats
    for (let i = 0; i < 4; i++) {
      assertPacketAntiCheatInvariants(clients[i].recordedMessages, i as SeatIndex, {
        isMultiHuman: true,
      });
    }
  });
});
