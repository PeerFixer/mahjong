import { describe, expect, it } from 'vitest';
import { createRuleConfig, MahjongError, type GameEvent, type GameState } from '../../src/core';
import {
  applyAction,
  buildReplayRecord,
  extractKeyFrames,
  initRound,
  projectPlayerView,
  ReplayPlayer,
} from '../../src/engine';
import { buildControlledWall, createMockRuleSet } from './mock-ruleset';

describe('view-projector and ReplayPlayer', () => {
  it('masks opponent hands & concealed kongs when godMode=false and never leaks opponent concealed kongs into visiblePool', () => {
    const { ruleSet, controls } = createMockRuleSet({
      tenpaiWaitsFn: () => [5], // waiting on kind 5 (tiles 20,21,22,23)
      discardTenpaiFn: (hand14) => [
        {
          discardTile: hand14[0],
          waits: [{ tileKind: 5, remainingCount: 4 }],
          totalRemaining: 4,
        },
      ],
    });
    const config = createRuleConfig('henan_plain', { enableXiaPao: false });
    const wall = buildControlledWall({
      dealerHand: [0, 1, 2, 3, 4, 8, 12, 16, 24, 28, 32, 36, 40, 44],
    });
    const base = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet).state;

    // Give seat 0 a concealed kong [0,1,2,3] (11 tiles in hand -> wait: 14 - 3*1 = 11 tiles!)
    // Give seat 1 a concealed kong of kind 5 [20,21,22,23]!
    // Give seat 2 a public peng of kind 6 [24,25,26]
    const state: GameState = {
      ...base,
      players: [
        {
          ...base.players[0],
          hand: [4, 8, 12, 16, 28, 32, 36, 40, 44, 48, 52], // 11 tiles (14 - 3*1)
          melds: [{ type: 'concealed_kong', tiles: [0, 1, 2, 3], isConcealed: true }],
        },
        {
          ...base.players[1],
          hand: [9, 13, 17, 29, 33, 37, 41, 45, 49, 53], // 10 tiles (13 - 3*1)
          melds: [{ type: 'concealed_kong', tiles: [20, 21, 22, 23], isConcealed: true }],
        },
        {
          ...base.players[2],
          hand: [10, 14, 18, 30, 34, 38, 42, 46, 50, 54],
          melds: [{ type: 'peng', tiles: [24, 25, 26], claimedTile: 24, fromSeat: 3, isConcealed: false }],
        },
        base.players[3],
      ],
    };

    // godMode = false for viewer 0
    const view0 = projectPlayerView(state, 0, { ruleSet, godMode: false });
    expect(view0.players[0].hand).toHaveLength(11);
    expect(view0.players[0].melds[0].tiles).toEqual([0, 1, 2, 3]); // own concealed kong visible
    expect(view0.players[1].hand).toBeNull();
    expect(view0.players[1].handCount).toBe(10);
    expect(view0.players[1].melds[0].tiles).toBeNull(); // opponent concealed kong masked!
    expect(view0.players[1].melds[0].tileCount).toBe(4);
    expect(view0.players[2].melds[0].tiles).toEqual([24, 25, 26]); // opponent public peng visible
    expect(view0.discardTenpaiHints).toHaveLength(1);

    // godMode = true for viewer 0
    const godView0 = projectPlayerView(state, 0, { ruleSet, godMode: true });
    expect(godView0.players[1].hand).not.toBeNull();
    expect(godView0.players[1].melds[0].tiles).toEqual([20, 21, 22, 23]);

    // Check visiblePool passed to analyzeDiscardTenpai: MUST NOT include seat 1's concealed kong even in godMode!
    for (const pool of controls.recordedVisiblePools) {
      expect(pool.otherPublicMelds.every((m) => !m.isConcealed)).toBe(true);
      expect(pool.otherPublicMelds).toHaveLength(1);
      expect(pool.otherPublicMelds[0].type).toBe('peng');
    }

    // Check currentTenpaiWaits when seat 1 has 10 tiles (13 - 3*1 melds) and waits on kind 5:
    // Seat 1 owns concealed kong [20,21,22,23], so for seat 1's own view remainingCount = 0.
    // For seat 0 with 10 tiles waiting on kind 5, seat 1's concealed kong must NOT be deducted -> remainingCount = 4!
    const state10TilesSeat0: GameState = {
      ...state,
      turnSeat: 1,
      players: [
        {
          ...state.players[0],
          hand: state.players[0].hand.slice(0, 10),
        },
        state.players[1],
        state.players[2],
        state.players[3],
      ],
    };
    const tenpaiView0 = projectPlayerView(state10TilesSeat0, 0, { ruleSet, godMode: true });
    expect(tenpaiView0.discardTenpaiHints).toEqual([]); // not seat 0's turn
    expect(tenpaiView0.currentTenpaiWaits).toEqual([{ tileKind: 5, remainingCount: 4 }]);
  });

  it('replays a complete round deterministically with stepForward, stepBackward, jumpToStep, and jumpToKeyFrame', () => {
    const { ruleSet } = createMockRuleSet({
      huPredicate: (input) => ({
        canHu: input.isSelfDrawTurn && input.hand.includes(80),
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });
    const config = createRuleConfig('henan_hun', { enableXiaPao: true });

    const wall = buildControlledWall({
      dealerHand: [0, 1, 2, 3, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44],
      seat1Hand: [9, 10, 13, 17, 21, 25, 29, 33, 37, 41, 45, 49, 53],
      tailTiles: [80, 120], // 120 is hun indicator, 80 is first tail draw!
    });

    const init = initRound(
      {
        roundIndex: 1,
        seed: 2025,
        config,
        dealerSeat: 0,
        prevalentWind: 'east',
        initialScores: [0, 0, 0, 0],
        initialWall: wall,
      },
      ruleSet,
    );

    const allEvents: GameEvent[] = [...init.events];
    let state = init.state;
    const stepApply = (action: Parameters<typeof applyAction>[1]) => {
      const res = applyAction(state, action, ruleSet);
      state = res.state;
      allEvents.push(...res.events);
    };
    const passAllClaimsIfAny = () => {
      while (state.phase === 'awaiting_claim' && state.pendingClaim) {
        for (const s of [0, 1, 2, 3] as const) {
          if (state.pendingClaim.eligibleActions[s] && !state.pendingClaim.submitted[s]) {
            stepApply({ type: 'pass', seat: s });
            break;
          }
        }
      }
    };

    // 1. XiaPao
    stepApply({ type: 'select_xiapao', seat: 0, pao: 1 });
    stepApply({ type: 'select_xiapao', seat: 1, pao: 2 });
    stepApply({ type: 'select_xiapao', seat: 2, pao: 0 });
    stepApply({ type: 'select_xiapao', seat: 3, pao: 3 });

    // 2. Seat 0 discards tile 8 -> seat 1 pengs [9, 10]
    stepApply({ type: 'discard', seat: 0, tile: 8 });
    stepApply({ type: 'peng', seat: 1, targetTile: 8, useTiles: [9, 10] });

    // 3. Seat 1 discards tile 13 -> pass any accidental claims -> seat 2 & 3 draw/discard
    stepApply({ type: 'discard', seat: 1, tile: 13 });
    passAllClaimsIfAny();
    const seat2Tile = state.players[2].hand.find((t) => ruleSet.canDiscardTile(state, 2, t))!;
    stepApply({ type: 'discard', seat: 2, tile: seat2Tile });
    passAllClaimsIfAny();
    const seat3Tile = state.players[3].hand.find((t) => ruleSet.canDiscardTile(state, 3, t))!;
    stepApply({ type: 'discard', seat: 3, tile: seat3Tile });
    passAllClaimsIfAny();

    // 4. Seat 0 concealed kong [0,1,2,3] -> draws tail tile 80 -> hu!
    stepApply({ type: 'concealed_kong', seat: 0, tiles: [0, 1, 2, 3] });
    stepApply({ type: 'hu', seat: 0 });

    expect(state.phase).toBe('round_over');
    expect(state.settlement).not.toBeNull();

    const record = buildReplayRecord({
      roundId: 'round-1',
      roundIndex: 1,
      seed: 2025,
      config,
      dealerSeat: 0,
      prevalentWind: 'east',
      seatWinds: state.seatWinds,
      players: [
        { seat: 0, name: 'Human', isAI: false, initialScore: 0 },
        { seat: 1, name: 'Bot1', isAI: true, initialScore: 0 },
        { seat: 2, name: 'Bot2', isAI: true, initialScore: 0 },
        { seat: 3, name: 'Bot3', isAI: true, initialScore: 0 },
      ],
      initialWall: init.initialWall,
      events: allEvents,
      settlement: state.settlement!,
    });

    const keyFrames = extractKeyFrames(allEvents);
    expect(keyFrames.map((k) => k.kind)).toEqual(['peng', 'kong', 'hu']);

    const player = new ReplayPlayer(record, ruleSet);
    expect(player.totalSteps).toBe(allEvents.length);
    expect(player.currentStep).toBe(0);

    // Step backward at 0 clamps to 0
    expect(player.stepBackward()).toBe(0);

    // Jump to peng keyframe -> shows peng meld formed on seat 1
    const pengStep = player.jumpToKeyFrame(0);
    expect(pengStep).toBe(keyFrames[0].eventIndex + 1);
    const viewAtPeng = player.getView(0, false);
    expect(viewAtPeng.players[1].melds).toHaveLength(1);
    expect(viewAtPeng.players[1].melds[0].type).toBe('peng');
    expect(viewAtPeng.players[1].hand).toBeNull(); // godMode=false respected in replay!

    // Jump to hu keyframe (end) -> godMode=true default
    player.jumpToKeyFrame(2);
    expect(player.currentStep).toBe(player.totalSteps);
    expect(player.stepForward()).toBe(player.totalSteps); // clamps at totalSteps

    const finalReplayView = player.getView(0);
    expect(finalReplayView.godMode).toBe(true);
    expect(finalReplayView.phase).toBe('round_over');
    expect(finalReplayView.settlement).toEqual(state.settlement);
    expect(finalReplayView.players.map((p) => p.score)).toEqual(
      state.players.map((p) => p.score),
    );
    expect(finalReplayView.players.map((p) => p.hand)).toEqual(
      state.players.map((p) => p.hand),
    );
    expect(finalReplayView.remainingWallCount).toBe(state.wall.length);

    // Step backward and jumpToStep(0) works cleanly
    player.stepBackward();
    expect(player.currentStep).toBe(player.totalSteps - 1);
    expect(player.getView(0).phase).toBe('playing_turn');

    player.jumpToStep(0);
    expect(player.currentStep).toBe(0);
    expect(player.getView(0).remainingWallCount).toBe(136);

    // Out-of-range throws REPLAY_OUT_OF_RANGE
    expect(() => player.jumpToStep(-1)).toThrowError(MahjongError);
    expect(() => player.jumpToStep(player.totalSteps + 1)).toThrowError(
      expect.objectContaining({ code: 'REPLAY_OUT_OF_RANGE' }),
    );
    expect(() => player.jumpToKeyFrame(-1)).toThrowError(
      expect.objectContaining({ code: 'REPLAY_OUT_OF_RANGE' }),
    );
    expect(() => player.jumpToKeyFrame(99)).toThrowError(
      expect.objectContaining({ code: 'REPLAY_OUT_OF_RANGE' }),
    );
  });

  it('transitions replay phase to playing_turn on unrobbed added_kong_resolved', () => {
    const { ruleSet } = createMockRuleSet({
      huPredicate: (input) => ({
        canHu: !input.isSelfDrawTurn && input.hand.includes(99) && input.winTile === 43,
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });
    const config = createRuleConfig('henan_plain', {
      enableXiaPao: false,
      allowRobbingKong: true,
    });
    const wall = buildControlledWall({
      dealerHand: [40, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120],
      seat1Hand: [41, 42, 73, 77, 81, 85, 89, 93, 97, 101, 105, 109, 113],
      seat2Hand: [99, 74, 78, 82, 86, 90, 94, 98, 102, 106, 110, 114, 118],
      nextDraws: [43, 124],
      tailTiles: [128],
    });
    const init = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet);
    let state = init.state;
    const events: GameEvent[] = [...init.events];
    const pushApply = (action: Parameters<typeof applyAction>[1]) => {
      const res = applyAction(state, action, ruleSet);
      state = res.state;
      events.push(...res.events);
    };

    // Seat 0 discards 40 -> seat 1 pengs [41, 42] -> seat 1 discards 73 -> seat 2 & 3 discard -> seat 0 discards 72 -> seat 1 draws 43 -> added_kong 43 -> seat 2 passes rob -> unrobbed!
    pushApply({ type: 'discard', seat: 0, tile: 40 });
    pushApply({ type: 'peng', seat: 1, targetTile: 40, useTiles: [41, 42] });
    pushApply({ type: 'discard', seat: 1, tile: 73 });
    pushApply({ type: 'discard', seat: 2, tile: 74 });
    pushApply({ type: 'discard', seat: 3, tile: state.players[3].hand[0] });
    pushApply({ type: 'discard', seat: 0, tile: 72 });
    // Now seat 1 draws 43? Wait: seat 1 drew from wall[0..] on seat 0's discard, which was nextDraws[0] = 43?
    // Wait: seat 2 drew on seat 1's discard (nextDraws[0] = 43)! Let's check who actually drew 43, or pass a controlled state!
    // Even simpler: build a ReplayRecord directly with added_kong_declared -> action_passed -> added_kong_resolved(robbed: false) -> meld_formed -> kong_scored -> tile_drawn -> round_drawn.
    const resolvedIdx = events.findIndex((e) => e.type === 'added_kong_resolved');
    expect(resolvedIdx).toBe(-1); // Not yet declared above; let's test ReplayPlayer directly with the exact event sequence:
    const syntheticEvents: GameEvent[] = [
      ...events,
      { seq: events.length + 1, type: 'added_kong_declared', seat: 1, tile: 43 },
      { seq: events.length + 2, type: 'action_passed', seat: 2, stage: 'rob_kong' },
      { seq: events.length + 3, type: 'added_kong_resolved', seat: 1, tile: 43, robbed: false },
    ];

    const record = buildReplayRecord({
      roundId: 'rob-check',
      roundIndex: 1,
      seed: 1,
      config,
      dealerSeat: 0,
      prevalentWind: 'east',
      seatWinds: state.seatWinds,
      players: [
        { seat: 0, name: 'P0', isAI: false, initialScore: 0 },
        { seat: 1, name: 'P1', isAI: true, initialScore: 0 },
        { seat: 2, name: 'P2', isAI: true, initialScore: 0 },
        { seat: 3, name: 'P3', isAI: true, initialScore: 0 },
      ],
      initialWall: init.initialWall,
      events: syntheticEvents,
      settlement: {
        outcome: 'draw',
        winners: [],
        xiapaoBySeat: [0, 0, 0, 0],
        kongRecords: [],
        kongKept: true,
        netDeltas: [0, 0, 0, 0],
        cumulativeScores: [0, 0, 0, 0],
        nextDealerSeat: 0,
        nextPrevalentWind: 'east',
      },
    });

    const replay = new ReplayPlayer(record, ruleSet);
    replay.jumpToStep(syntheticEvents.length - 1); // right after action_passed (before resolved)
    expect(replay.getView(0).phase).toBe('awaiting_rob_kong');

    replay.stepForward(); // right after added_kong_resolved { robbed: false }
    expect(replay.getView(0).phase).toBe('playing_turn');
    expect(replay.getView(0).pendingAddedKong).toBeNull();
  });
});
