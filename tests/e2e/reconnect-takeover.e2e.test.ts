import { afterEach, describe, expect, it } from 'vitest';
import { WS_CLOSE_CODES, WS_CLOSE_REASONS } from '../../src/protocol';
import {
  E2EWsClient,
  pickSimpleAction,
  startE2EServer,
  type E2EServerHandle,
} from './helpers';

describe('E2E: Disconnect/Reconnect, Bot Takeover, Host Succession & Room Reclamation', () => {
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

  it('e1) seamlessly reconnects an in-game player by playerToken, blocks stranger joins, and replaces stale sockets with 4001', async () => {
    const srv = await startE2EServer({ adminPassword: '', aiDelayMs: 0 });
    handles.push(srv);

    const host = await E2EWsClient.connect(srv.wsUrl);
    const guest = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(host, guest);

    host.send({
      type: 'room.create',
      payload: { playerToken: 'rc-host', nickname: '房主', presetId: 'henan_hun' },
    });
    const roomCode = (await host.waitForType('room.joined')).payload.roomCode;

    guest.send({
      type: 'room.join',
      payload: { roomCode, playerToken: 'rc-guest', nickname: '断线玩家' },
    });
    await guest.waitForType('room.joined');

    host.send({ type: 'room.fill_bots', payload: {} });
    await host.waitForType('room.state');
    host.send({ type: 'room.start_match', payload: {} });
    await host.waitForType('game.state');
    const guestInitialGame = await guest.waitForType('game.state');
    expect(guestInitialGame.payload.view.phase).toBe('xiapao');

    // Stranger attempting to join an already-started room is rejected
    const stranger = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(stranger);
    stranger.send({
      type: 'room.join',
      requestId: 'stranger-join',
      payload: { roomCode, playerToken: 'rc-stranger', nickname: '路人' },
    });
    const strangerErr = await stranger.waitForType('error');
    expect(strangerErr.requestId).toBe('stranger-join');
    expect(strangerErr.payload.code).toBe('ROOM_ALREADY_STARTED');

    // Guest disconnects unexpectedly
    guest.close();
    const hostSeesOffline = await host.waitForPredicate(
      (m) => m.type === 'room.state' && m.payload.roomState.seats[1].isOnline === false,
    );
    expect(hostSeesOffline.type).toBe('room.state');

    // Guest reconnects using the same playerToken
    const guestReconnect = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(guestReconnect);
    guestReconnect.send({
      type: 'room.reconnect',
      requestId: 'rc-1',
      payload: { roomCode, playerToken: 'rc-guest' },
    });
    const rejoined = await guestReconnect.waitForType('room.joined');
    expect(rejoined.requestId).toBe('rc-1');
    expect(rejoined.payload.mySeat).toBe(1);
    expect(rejoined.payload.reconnected).toBe(true);
    expect(rejoined.payload.roomState.seats[1].isOnline).toBe(true);
    expect(rejoined.payload.gameState?.view.phase).toBe('xiapao');

    // Reconnecting again from a second tab replaces guestReconnect with close code 4001
    const guestTab2 = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(guestTab2);
    guestTab2.send({
      type: 'room.reconnect',
      payload: { roomCode, playerToken: 'rc-guest' },
    });
    await guestTab2.waitForType('room.joined');
    const closeInfo = await guestReconnect.closePromise;
    expect(closeInfo.code).toBe(WS_CLOSE_CODES.REPLACED_BY_NEW_CONNECTION);
    expect(closeInfo.reason).toBe(WS_CLOSE_REASONS.REPLACED_BY_NEW_CONNECTION);
  });

  it('e2) allows host to trigger bot takeover for an offline seat, advances game, and restores human control on reconnect', async () => {
    const srv = await startE2EServer({ adminPassword: '', aiDelayMs: 0 });
    handles.push(srv);

    const host = await E2EWsClient.connect(srv.wsUrl);
    const guest = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(host, guest);

    host.send({
      type: 'room.create',
      payload: { playerToken: 'tk-host', nickname: '房主', presetId: 'henan_hun' },
    });
    const roomCode = (await host.waitForType('room.joined')).payload.roomCode;

    guest.send({
      type: 'room.join',
      payload: { roomCode, playerToken: 'tk-guest', nickname: '掉线好友' },
    });
    await guest.waitForType('room.joined');

    host.send({ type: 'room.fill_bots', payload: {} });
    await host.waitForType('room.state');
    host.send({ type: 'room.start_match', payload: {} });
    await host.waitForType('game.state');
    await guest.waitForType('game.state');

    // Host picks xiapao; game is now blocked waiting for Seat 1 (guest)
    host.send({
      type: 'game.submit_action',
      payload: { action: { type: 'select_xiapao', seat: 0, pao: 1 } },
    });
    const afterHostPao = await host.waitForType('game.state');
    expect(afterHostPao.payload.view.phase).toBe('xiapao');

    // Guest disconnects
    guest.close();
    await host.waitForPredicate(
      (m) => m.type === 'room.state' && m.payload.roomState.seats[1].isOnline === false,
    );

    // Host clicks "bot takeover" for Seat 1 -> AI finishes xiapao and deals cards
    host.send({ type: 'room.takeover_seat', payload: { seat: 1 } });
    const takeoverRoom = await host.waitForPredicate(
      (m) => m.type === 'room.state' && m.payload.roomState.seats[1].isBotTakeover === true,
    );
    expect(takeoverRoom.type).toBe('room.state');

    const progressedGame = await host.waitForType('game.state');
    expect(progressedGame.payload.view.phase).not.toBe('xiapao');

    // Original guest reconnects -> automatically cancels bot takeover & restores human control
    const guestBack = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(guestBack);
    guestBack.send({
      type: 'room.reconnect',
      payload: { roomCode, playerToken: 'tk-guest' },
    });
    const backJoined = await guestBack.waitForType('room.joined');
    expect(backJoined.payload.reconnected).toBe(true);
    expect(backJoined.payload.roomState.seats[1].isOnline).toBe(true);
    expect(backJoined.payload.roomState.seats[1].isBotTakeover).toBe(false);

    // Host also receives room.state showing Seat 1 is back online without takeover
    await host.waitForPredicate(
      (m) =>
        m.type === 'room.state' &&
        m.payload.roomState.seats[1].isOnline === true &&
        m.payload.roomState.seats[1].isBotTakeover === false,
    );
  });

  it('e3) grants fallback takeover authority to next online human when host goes offline, and restores host authority on reconnect', async () => {
    const srv = await startE2EServer({ adminPassword: '', aiDelayMs: 0 });
    handles.push(srv);

    const p0 = await E2EWsClient.connect(srv.wsUrl);
    const p1 = await E2EWsClient.connect(srv.wsUrl);
    const p2 = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(p0, p1, p2);

    p0.send({
      type: 'room.create',
      payload: { playerToken: 'fb-p0', nickname: '房主东', presetId: 'henan_hun' },
    });
    const roomCode = (await p0.waitForType('room.joined')).payload.roomCode;

    p1.send({
      type: 'room.join',
      payload: { roomCode, playerToken: 'fb-p1', nickname: '顺位一南' },
    });
    await p1.waitForType('room.joined');

    p2.send({
      type: 'room.join',
      payload: { roomCode, playerToken: 'fb-p2', nickname: '顺位二西' },
    });
    await p2.waitForType('room.joined');

    p0.send({ type: 'room.fill_bots', payload: {} });
    await p0.waitForType('room.state');
    p0.send({ type: 'room.start_match', payload: {} });
    await p0.waitForType('game.state');
    await p1.waitForType('game.state');
    await p2.waitForType('game.state');

    // Seat 1 & Seat 2 finish xiapao; game is blocked waiting for Host (Seat 0)
    p1.send({
      type: 'game.submit_action',
      payload: { action: { type: 'select_xiapao', seat: 1, pao: 0 } },
    });
    await p1.waitForType('game.state');
    p2.send({
      type: 'game.submit_action',
      payload: { action: { type: 'select_xiapao', seat: 2, pao: 0 } },
    });
    await p2.waitForType('game.state');

    // Host (Seat 0) disconnects -> takeoverAuthoritySeat shifts to Seat 1
    p0.close();
    const authorityShifted = await p1.waitForPredicate(
      (m) =>
        m.type === 'room.state' &&
        m.payload.roomState.seats[0].isOnline === false &&
        m.payload.roomState.takeoverAuthoritySeat === 1,
    );
    expect(authorityShifted.type).toBe('room.state');

    // Seat 2 does NOT have takeover authority -> FORBIDDEN
    p2.send({ type: 'room.takeover_seat', requestId: 'p2-tk', payload: { seat: 0 } });
    const p2Err = await p2.waitForType('error');
    expect(p2Err.requestId).toBe('p2-tk');
    expect(p2Err.payload.code).toBe('FORBIDDEN');

    // Seat 1 triggers bot takeover for offline Host (Seat 0) -> game unblocks & advances
    p1.send({ type: 'room.takeover_seat', payload: { seat: 0 } });
    await p1.waitForPredicate(
      (m) => m.type === 'room.state' && m.payload.roomState.seats[0].isBotTakeover === true,
    );
    const unblocked = await p1.waitForType('game.state');
    expect(unblocked.payload.view.phase).not.toBe('xiapao');

    // Host reconnects -> regains hostSeat=0, takeoverAuthoritySeat=0, and isBotTakeover=false
    const p0Back = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(p0Back);
    p0Back.send({
      type: 'room.reconnect',
      payload: { roomCode, playerToken: 'fb-p0' },
    });
    const hostBack = await p0Back.waitForType('room.joined');
    expect(hostBack.payload.mySeat).toBe(0);
    expect(hostBack.payload.roomState.hostSeat).toBe(0);
    expect(hostBack.payload.roomState.takeoverAuthoritySeat).toBe(0);
    expect(hostBack.payload.roomState.seats[0].isBotTakeover).toBe(false);

    // If it's host's turn, host can submit a legal action directly
    if (hostBack.payload.gameState && hostBack.payload.gameState.view.legalActions.length > 0) {
      const action = pickSimpleAction(hostBack.payload.gameState.view);
      p0Back.send({ type: 'game.submit_action', payload: { action } });
      await p0Back.waitForType('game.state');
    }
  });

  it('e4) transfers host on leave in seat order and automatically reclaims the room when the last human leaves', async () => {
    const srv = await startE2EServer({ adminPassword: '', aiDelayMs: 0 });
    handles.push(srv);

    const p0 = await E2EWsClient.connect(srv.wsUrl);
    const p1 = await E2EWsClient.connect(srv.wsUrl);
    const p2 = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(p0, p1, p2);

    p0.send({
      type: 'room.create',
      payload: { playerToken: 'lv-p0', nickname: '初代房主', presetId: 'henan_hun' },
    });
    const roomCode = (await p0.waitForType('room.joined')).payload.roomCode;

    p1.send({
      type: 'room.join',
      payload: { roomCode, playerToken: 'lv-p1', nickname: '二号玩家' },
    });
    await p1.waitForType('room.joined');

    p2.send({
      type: 'room.join',
      payload: { roomCode, playerToken: 'lv-p2', nickname: '三号玩家' },
    });
    await p2.waitForType('room.joined');

    // Host (Seat 0) leaves -> Seat 1 becomes host
    p0.send({ type: 'room.leave', requestId: 'leave-0', payload: {} });
    const closed0 = await p0.waitForType('room.closed');
    expect(closed0.requestId).toBe('leave-0');
    expect(closed0.payload.reason).toBe('left');

    const p1HostState = await p1.waitForPredicate(
      (m) => m.type === 'room.state' && m.payload.roomState.hostSeat === 1,
    );
    expect(p1HostState.type).toBe('room.state');
    if (p1HostState.type === 'room.state') {
      expect(p1HostState.payload.roomState.seats[0].kind).toBe('empty');
      expect(p1HostState.payload.roomState.seats[1].isHost).toBe(true);
    }

    // Seat 1 leaves -> Seat 2 becomes host
    p1.send({ type: 'room.leave', payload: {} });
    await p1.waitForType('room.closed');
    const p2HostState = await p2.waitForPredicate(
      (m) => m.type === 'room.state' && m.payload.roomState.hostSeat === 2,
    );
    expect(p2HostState.type).toBe('room.state');

    // Seat 2 (last human) leaves -> room is destroyed & reclaimed
    p2.send({ type: 'room.leave', payload: {} });
    await p2.waitForType('room.closed');

    // Attempting to join the reclaimed room returns ROOM_NOT_FOUND
    const probe = await E2EWsClient.connect(srv.wsUrl);
    openClients.push(probe);
    probe.send({
      type: 'room.join',
      requestId: 'probe-reclaimed',
      payload: { roomCode, playerToken: 'lv-probe', nickname: '探针' },
    });
    const notFoundErr = await probe.waitForType('error');
    expect(notFoundErr.requestId).toBe('probe-reclaimed');
    expect(notFoundErr.payload.code).toBe('ROOM_NOT_FOUND');
  });
});
