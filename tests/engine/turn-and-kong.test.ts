import { describe, expect, it } from 'vitest';
import { createRuleConfig, MahjongError, tileIdToKind, type GameState } from '../../src/core';
import { applyAction, getLegalActions, initRound, validateAction } from '../../src/engine';
import { buildControlledWall, createMockRuleSet } from './mock-ruleset';

describe('turn loop, hun restrictions, empty-wall kong, peng-after-kong, and rob kong', () => {
  it('runs discard -> draw loop and settles round_drawn when wall becomes empty', () => {
    const { ruleSet } = createMockRuleSet();
    const config = createRuleConfig('henan_nowind', { keepKongOnDraw: true });
    // Put a wall of 108 tiles; after dealing 53, 55 remain.
    const { state: initState } = initRound({ roundIndex: 1, seed: 7, config }, ruleSet);
    let state = initState;

    // Give seat 0 a kong beforehand to verify keepKongOnDraw=true preserves kong score on draw
    const kongRecord = ruleSet.scoreCalculator.createKongScoreRecord('concealed_kong', 0, 5);
    state = {
      ...state,
      kongRecords: [kongRecord],
    };

    // Play until wall is empty (discarding on playing_turn, passing on awaiting_claim)
    let safety = 0;
    while (state.phase !== 'round_over' && safety < 400) {
      safety++;
      if (state.phase === 'awaiting_claim' && state.pendingClaim) {
        for (const s of [0, 1, 2, 3] as const) {
          if (state.pendingClaim.eligibleActions[s] && !state.pendingClaim.submitted[s]) {
            state = applyAction(state, { type: 'pass', seat: s }, ruleSet).state;
            break;
          }
        }
        continue;
      }
      const seat = state.turnSeat;
      const tile = state.players[seat].hand[0];
      const res = applyAction(state, { type: 'discard', seat, tile }, ruleSet);
      state = res.state;
    }

    expect(state.phase).toBe('round_over');
    expect(state.wall).toHaveLength(0);
    expect(state.settlement).not.toBeNull();
    expect(state.settlement!.outcome).toBe('draw');
    expect(state.settlement!.kongKept).toBe(true);
    expect(state.settlement!.netDeltas).toEqual([6, -2, -2, -2]);
    expect(state.players.map((p) => p.score)).toEqual([6, -2, -2, -2]);
    expect(state.settlement!.netDeltas.reduce((a, b) => a + b, 0)).toBe(0);

    // keepKongOnDraw=false zeroes out kong records on draw
    const noKeepState: GameState = {
      ...initState,
      config: { ...config, keepKongOnDraw: false },
      wall: [],
      kongRecords: [kongRecord],
    };
    const drawRes = applyAction(
      noKeepState,
      { type: 'discard', seat: 0, tile: noKeepState.players[0].hand[0] },
      ruleSet,
    );
    expect(drawRes.events.some((e) => e.type === 'round_drawn')).toBe(true);
    expect(drawRes.state.settlement!.netDeltas).toEqual([0, 0, 0, 0]);
    expect(drawRes.state.players.map((p) => p.score)).toEqual([0, 0, 0, 0]);
  });

  it('forbids concealed_kong, added_kong, and exposed_kong when wall has 0 tiles', () => {
    const { ruleSet } = createMockRuleSet();
    const config = createRuleConfig('henan_plain', { enableXiaPao: false });
    const wall = buildControlledWall({
      dealerHand: [0, 1, 2, 3, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40], // 4 copies of kind 0 (0,1,2,3) + tile 4 (kind 1)
      seat1Hand: [5, 6, 7, 9, 13, 17, 21, 25, 29, 33, 37, 41, 44], // 3 copies of kind 1 (5,6,7)
    });
    const { state: baseState } = initRound(
      { roundIndex: 1, seed: 1, config, initialWall: wall },
      ruleSet,
    );

    // Add a peng meld of kind 10 (tiles 40..42) and give tile 43 in hand for added_kong test
    const emptyWallState: GameState = {
      ...baseState,
      wall: [],
      players: [
        {
          ...baseState.players[0],
          hand: [0, 1, 2, 3, 4, 43, 8, 12, 16, 20, 24],
          melds: [{ type: 'peng', tiles: [40, 41, 42], claimedTile: 40, fromSeat: 1, isConcealed: false }],
        },
        baseState.players[1],
        baseState.players[2],
        baseState.players[3],
      ],
    };

    const legal = getLegalActions(emptyWallState, 0, ruleSet);
    expect(legal.some((a) => a.type === 'concealed_kong')).toBe(false);
    expect(legal.some((a) => a.type === 'added_kong')).toBe(false);

    expect(() =>
      validateAction(emptyWallState, { type: 'concealed_kong', seat: 0, tiles: [0, 1, 2, 3] }, ruleSet),
    ).toThrowError(expect.objectContaining({ code: 'EMPTY_WALL_KONG_FORBIDDEN' }));

    expect(() =>
      validateAction(emptyWallState, { type: 'added_kong', seat: 0, tile: 43 }, ruleSet),
    ).toThrowError(expect.objectContaining({ code: 'EMPTY_WALL_KONG_FORBIDDEN' }));

    // Discard tile 4 -> seat 1 has [5, 6, 7] -> peng offered, exposed_kong NOT offered when wall=0
    const afterDiscard = applyAction(emptyWallState, { type: 'discard', seat: 0, tile: 4 }, ruleSet);
    expect(afterDiscard.state.phase).toBe('awaiting_claim');
    const seat1Legal = getLegalActions(afterDiscard.state, 1, ruleSet);
    expect(seat1Legal.some((a) => a.type === 'peng')).toBe(true);
    expect(seat1Legal.some((a) => a.type === 'exposed_kong')).toBe(false);

    expect(() =>
      validateAction(
        afterDiscard.state,
        { type: 'exposed_kong', seat: 1, targetTile: 4, useTiles: [5, 6, 7] },
        ruleSet,
      ),
    ).toThrowError(expect.objectContaining({ code: 'EMPTY_WALL_KONG_FORBIDDEN' }));
  });

  it('forbids discarding or melding hun tiles', () => {
    const { ruleSet } = createMockRuleSet();
    const config = createRuleConfig('henan_hun', { enableXiaPao: false });
    // Tail tile is 3 (kind 0 = 1wan) -> hunKind = 1 (2wan, tiles 4,5,6,7)
    const wall = buildControlledWall({
      dealerHand: [4, 5, 6, 7, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44],
      seat1Hand: [9, 10, 13, 17, 21, 25, 29, 33, 37, 41, 45, 48, 52],
      tailTiles: [3],
    });
    const { state } = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet);

    expect(state.hunKind).toBe(1);
    const legal = getLegalActions(state, 0, ruleSet);
    // Hun tiles (4,5,6,7) cannot be discarded or concealed_kong'd
    expect(legal.some((a) => a.type === 'discard' && tileIdToKind(a.tile) === 1)).toBe(false);
    expect(legal.some((a) => a.type === 'concealed_kong')).toBe(false);

    expect(() =>
      applyAction(state, { type: 'discard', seat: 0, tile: 4 }, ruleSet),
    ).toThrowError(expect.objectContaining({ code: 'ILLEGAL_DISCARD_HUN' }));

    expect(() =>
      applyAction(state, { type: 'concealed_kong', seat: 0, tiles: [4, 5, 6, 7] }, ruleSet),
    ).toThrowError(expect.objectContaining({ code: 'ILLEGAL_MELD_WITH_HUN' }));
  });

  it('allows concealed_kong and added_kong immediately after peng, draws from tail (isAfterKongDraw), and blocks hu right after peng', () => {
    const { ruleSet, controls } = createMockRuleSet({
      // Pretend seat 1 can hu anytime during self-draw check to test isAfterPeng block vs gang_kai
      huPredicate: (input) => ({
        canHu: input.isSelfDrawTurn && input.hand.length % 3 === 2,
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });
    const config = createRuleConfig('henan_plain', { enableXiaPao: false });

    // Seat 0 discards tile 8 (kind 2). Seat 1 has [9, 10] (kind 2) + [12, 13, 14, 15] (kind 3) for concealed_kong!
    const wall = buildControlledWall({
      dealerHand: [8, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 68],
      seat1Hand: [9, 10, 12, 13, 14, 15, 21, 25, 29, 33, 37, 41, 45],
      tailTiles: [72],
    });
    let state = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet).state;

    // Seat 0 discards tile 8
    state = applyAction(state, { type: 'discard', seat: 0, tile: 8 }, ruleSet).state;
    // Seat 1 pengs tile 8
    state = applyAction(
      state,
      { type: 'peng', seat: 1, targetTile: 8, useTiles: [9, 10] },
      ruleSet,
    ).state;

    expect(state.phase).toBe('playing_turn');
    expect(state.turnSeat).toBe(1);
    expect(state.turnContext.isAfterPeng).toBe(true);

    // Hu is NOT legal right after peng
    const legalAfterPeng = getLegalActions(state, 1, ruleSet);
    expect(legalAfterPeng.some((a) => a.type === 'hu')).toBe(false);
    expect(legalAfterPeng.some((a) => a.type === 'concealed_kong')).toBe(true);

    expect(() => applyAction(state, { type: 'hu', seat: 1 }, ruleSet)).toThrowError(MahjongError);

    // Concealed kong after peng -> draws tail tile 72 -> isAfterKongDraw=true -> can hu with isGangKai=true!
    const kongRes = applyAction(
      state,
      { type: 'concealed_kong', seat: 1, tiles: [12, 13, 14, 15] },
      ruleSet,
    );
    state = kongRes.state;
    expect(kongRes.events.some((e) => e.type === 'tile_drawn' && e.fromTail && e.tile === 72)).toBe(true);
    expect(state.turnContext.isAfterKongDraw).toBe(true);
    expect(state.turnContext.isAfterPeng).toBe(false);

    const legalAfterKong = getLegalActions(state, 1, ruleSet);
    expect(legalAfterKong.some((a) => a.type === 'hu')).toBe(true);

    const huRes = applyAction(state, { type: 'hu', seat: 1 }, ruleSet);
    expect(huRes.state.phase).toBe('round_over');
    expect(controls.recordedWinContexts[0].isGangKai).toBe(true);
    expect(controls.recordedWinContexts[0].isTianHu).toBe(false);
  });

  it('triggers awaiting_rob_kong on added_kong even in self_draw_only mode, and handles both robbed and unrobbed', () => {
    // Allow seat 2 to hu on tile 43 (kind 10)
    const { ruleSet, controls } = createMockRuleSet({
      huPredicate: (input) => ({
        canHu: tileIdToKind(input.winTile) === 10,
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });
    const config = createRuleConfig('henan_hun', {
      enableXiaPao: false,
      enableHun: false,
      winMode: 'self_draw_only',
      allowRobbingKong: true,
    });

    const wall = buildControlledWall({
      dealerHand: [43, 8, 12, 16, 20, 24, 28, 32, 36, 44, 48, 52, 56, 60],
      tailTiles: [80],
    });
    const base = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet).state;

    // Give seat 0 an existing peng of kind 10 (tiles 40,41,42) from seat 3
    const readyState: GameState = {
      ...base,
      players: [
        {
          ...base.players[0],
          hand: [43, 8, 12, 16, 20, 24, 28, 32, 36, 44, 48],
          melds: [{ type: 'peng', tiles: [40, 41, 42], claimedTile: 40, fromSeat: 3, isConcealed: false }],
        },
        base.players[1],
        base.players[2],
        base.players[3],
      ],
    };

    const declared = applyAction(readyState, { type: 'added_kong', seat: 0, tile: 43 }, ruleSet);
    expect(declared.state.phase).toBe('awaiting_rob_kong');
    expect(declared.events.map((e) => e.type)).toEqual(['added_kong_declared']);
    expect(getLegalActions(declared.state, 2, ruleSet).map((a) => a.type)).toEqual(['hu', 'pass']);
    // Only seat 2 (and seat 1/3? Wait: mock huPredicate returns true for ANY seat when winTile kind===10)
    // So seats 1, 2, 3 all have hu/pass; seat 1 & 3 pass, seat 2 robs!
    let robState = applyAction(declared.state, { type: 'pass', seat: 1 }, ruleSet).state;
    robState = applyAction(robState, { type: 'pass', seat: 3 }, ruleSet).state;
    const robbedRes = applyAction(robState, { type: 'hu', seat: 2 }, ruleSet);

    expect(robbedRes.state.phase).toBe('round_over');
    expect(robbedRes.events.map((e) => e.type)).toEqual(['added_kong_resolved', 'round_won']);
    expect(robbedRes.events[0]).toMatchObject({ type: 'added_kong_resolved', seat: 0, tile: 43, robbed: true });
    // Added kong was robbed -> NO kong_scored event and empty kongRecords
    expect(robbedRes.state.kongRecords).toHaveLength(0);
    expect(robbedRes.state.settlement!.winType).toBe('robbing_kong');
    expect(robbedRes.state.settlement!.loserSeat).toBe(0);
    expect(controls.recordedWinContexts.at(-1)!.isRobbingKong).toBe(true);

    // Now test all pass -> added_kong succeeds, originalPengFromSeat preserved, kong_scored emitted, tail drawn
    let unrobbedState = applyAction(declared.state, { type: 'pass', seat: 1 }, ruleSet).state;
    unrobbedState = applyAction(unrobbedState, { type: 'pass', seat: 2 }, ruleSet).state;
    const unrobbedRes = applyAction(unrobbedState, { type: 'pass', seat: 3 }, ruleSet);

    expect(unrobbedRes.events.map((e) => e.type)).toEqual([
      'action_passed',
      'added_kong_resolved',
      'meld_formed',
      'kong_scored',
      'tile_drawn',
    ]);
    expect(unrobbedRes.events[1]).toMatchObject({ type: 'added_kong_resolved', robbed: false });
    expect(unrobbedRes.events[4]).toMatchObject({ type: 'tile_drawn', seat: 0, tile: 80, fromTail: true });
    expect(unrobbedRes.state.phase).toBe('playing_turn');
    expect(unrobbedRes.state.turnSeat).toBe(0);
    expect(unrobbedRes.state.turnContext.isAfterKongDraw).toBe(true);
    expect(unrobbedRes.state.players[0].melds[0]).toMatchObject({
      type: 'added_kong',
      originalPengFromSeat: 3,
      tiles: [40, 41, 42, 43],
    });
    expect(unrobbedRes.state.kongRecords).toHaveLength(1);
  });

  it('sets isTianHu=true on dealer first turn and clears it after dealer concealed_kong', () => {
    const { ruleSet, controls } = createMockRuleSet({
      huPredicate: () => ({ canHu: true, matchedPatterns: ['standard_3n2'], hunCount: 0 }),
    });
    const config = createRuleConfig('henan_plain', { enableXiaPao: false });
    const wall = buildControlledWall({
      dealerHand: [0, 1, 2, 3, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40],
      tailTiles: [100],
    });
    const state = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet).state;

    // Immediate hu -> TianHu
    const tianHuRes = applyAction(state, { type: 'hu', seat: 0 }, ruleSet);
    expect(tianHuRes.state.phase).toBe('round_over');
    expect(controls.recordedWinContexts[0].isTianHu).toBe(true);

    // Concealed kong on first turn -> hu after -> GangKai, NOT TianHu
    const kongRes = applyAction(
      state,
      { type: 'concealed_kong', seat: 0, tiles: [0, 1, 2, 3] },
      ruleSet,
    );
    expect(kongRes.state.turnContext.isFirstTurnForDealer).toBe(false);
    const gangKaiRes = applyAction(kongRes.state, { type: 'hu', seat: 0 }, ruleSet);
    expect(gangKaiRes.state.phase).toBe('round_over');
    expect(controls.recordedWinContexts[1].isTianHu).toBe(false);
    expect(controls.recordedWinContexts[1].isGangKai).toBe(true);
  });

  it('allows exposed_kong from discard -> tail draw -> gang_kai, and blocks hu when meetsMinWinThreshold=false', () => {
    const { ruleSet, controls } = createMockRuleSet({
      huPredicate: (input) => ({
        canHu: input.isSelfDrawTurn && input.hand.includes(88),
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });
    const config = createRuleConfig('henan_plain', { enableXiaPao: false });
    const wall = buildControlledWall({
      dealerHand: [4, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 68],
      seat1Hand: [5, 6, 7, 21, 25, 29, 33, 37, 41, 45, 49, 53, 57],
      tailTiles: [88],
    });
    let state = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet).state;

    state = applyAction(state, { type: 'discard', seat: 0, tile: 4 }, ruleSet).state;
    const exposedKongAction = getLegalActions(state, 1, ruleSet).find(
      (a) => a.type === 'exposed_kong',
    )!;
    expect(exposedKongAction).toBeDefined();

    const kongRes = applyAction(state, exposedKongAction, ruleSet);
    state = kongRes.state;
    expect(kongRes.events.some((e) => e.type === 'tile_drawn' && e.fromTail && e.tile === 88)).toBe(
      true,
    );
    expect(state.turnContext.isAfterKongDraw).toBe(true);
    expect(getLegalActions(state, 1, ruleSet).some((a) => a.type === 'hu')).toBe(true);

    // Threshold check: if meetsMinWinThreshold returns false, hu is blocked
    controls.minThresholdFn = () => false;
    expect(getLegalActions(state, 1, ruleSet).some((a) => a.type === 'hu')).toBe(false);

    // Restore threshold and win with gang_kai
    controls.minThresholdFn = () => true;
    const winRes = applyAction(state, { type: 'hu', seat: 1 }, ruleSet);
    expect(winRes.state.phase).toBe('round_over');
    expect(controls.recordedWinContexts[0].isGangKai).toBe(true);
    expect(state.kongRecords).toHaveLength(1);
    expect(winRes.state.settlement!.kongRecords).toHaveLength(1);
  });
});
