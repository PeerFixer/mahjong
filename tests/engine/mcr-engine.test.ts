import { describe, expect, it } from 'vitest';
import {
  createRuleConfig,
  getTileInfo,
  tileIdToKind,
  type GameEvent,
  type GameState,
} from '../../src/core';
import {
  applyAction,
  buildReplayRecord,
  extractKeyFrames,
  getLegalActions,
  initRound,
  projectPlayerView,
  ReplayPlayer,
} from '../../src/engine';
import { buildControlledWall, createMockRuleSet } from './mock-ruleset';

describe('v3.0 engine: auto flower replacement, chi, arbiter, WinContext flags, tenpai fan projection, and replay', () => {
  it('replaces initial flowers in E->S->W->N order starting from dealerSeat, including chained flowers', () => {
    const { ruleSet } = createMockRuleSet();
    const config = createRuleConfig('mcr_standard'); // includeFlowers: true, allowChi: true, enableHun: false

    // Use dealerSeat = 2 (East=2, South=3, West=0, North=1)
    // Flower TileIds are 136..143:
    // - Dealer (seat 2): has flowers 136 (first) and 137 (last tile in initial hand -> tests dealer lastDrawnTile update)
    // - South (seat 3): has flower 138
    // - West (seat 0): has no flowers
    // - North (seat 1): has flower 139
    // Wall tail (popped from end):
    //   1) Dealer replaces 136 -> pops 140 (another flower! chained!) -> pops 100
    //   2) Dealer replaces 137 -> pops 104
    //   3) South (seat 3) replaces 138 -> pops 141 (chained!) -> pops 108
    //   4) North (seat 1) replaces 139 -> pops 112
    // So tailTiles (from left to right, popped from right to left):
    //   [112, 108, 141, 104, 100, 140]
    const dealerHand = [136, 0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 137];
    const southHand = [138, 1, 5, 9, 13, 17, 21, 25, 29, 33, 37, 41, 45];
    const westHand = [2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50];
    const northHand = [139, 3, 7, 11, 15, 19, 23, 27, 31, 35, 39, 43, 47];

    // Note: dealAndStartPlaying deals in order offset=0..3 from dealerSeat!
    const wall = buildControlledWall({
      totalTiles: 144,
      dealerHand,
      seat1Hand: southHand,
      seat2Hand: westHand,
      seat3Hand: northHand,
      tailTiles: [112, 108, 141, 104, 100, 140],
    });

    const res = initRound(
      { roundIndex: 1, seed: 1, config, dealerSeat: 2, initialWall: wall },
      ruleSet,
    );

    expect(res.state.phase).toBe('playing_turn');
    expect(res.state.turnSeat).toBe(2);
    expect(res.state.turnContext.isAfterKongDraw).toBe(false);
    expect(res.state.turnContext.isFirstTurnForDealer).toBe(true);

    // Check flower_replaced events order: seat 2 (136->140, 140->100, 137->104), seat 3 (138->141, 141->108), seat 1 (139->112)
    const flowerEvents = res.events.filter((e) => e.type === 'flower_replaced');
    expect(flowerEvents).toHaveLength(6);
    expect(
      flowerEvents.map((e) => ({
        seat: e.seat,
        flower: e.flowerTile,
        rep: e.replacementTile,
        isInitial: e.isInitial,
      })),
    ).toEqual([
      { seat: 2, flower: 136, rep: 140, isInitial: true },
      { seat: 2, flower: 137, rep: 100, isInitial: true },
      { seat: 2, flower: 140, rep: 104, isInitial: true },
      { seat: 3, flower: 138, rep: 141, isInitial: true },
      { seat: 3, flower: 141, rep: 108, isInitial: true },
      { seat: 1, flower: 139, rep: 112, isInitial: true },
    ]);

    // Verify no player has any flower tile left in hand, and hands are sorted
    for (const p of res.state.players) {
      expect(p.hand.some((t) => getTileInfo(t).isFlower)).toBe(false);
      const sorted = p.hand.slice().sort((a, b) => a - b);
      expect(p.hand).toEqual(sorted);
    }

    expect(res.state.players[2].hand).toHaveLength(14);
    expect(res.state.players[2].flowers).toEqual([136, 137, 140]);
    expect(res.state.players[3].flowers).toEqual([138, 141]);
    expect(res.state.players[0].flowers).toEqual([]);
    expect(res.state.players[1].flowers).toEqual([139]);

    // Dealer's original last tile (137) was replaced, so lastDrawnTile is updated to final hand's last tile
    expect(res.state.turnContext.lastDrawnTile).toBe(res.state.players[2].hand[13]);
    // 144 - 53 dealt - 6 replacements = 85
    expect(res.state.wall).toHaveLength(85);
  });

  it('triggers round_drawn immediately when wall is empty during initial flower replacement', () => {
    const { ruleSet } = createMockRuleSet();
    const config = createRuleConfig('mcr_standard');

    // Construct a minimal custom 53-tile wall (0 tiles remaining after dealing 53), with a flower in seat 0's hand
    const dealerHand = [136, 0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48];
    const seat1Hand = [1, 5, 9, 13, 17, 21, 25, 29, 33, 37, 41, 45, 49];
    const seat2Hand = [2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50];
    const seat3Hand = [3, 7, 11, 15, 19, 23, 27, 31, 35, 39, 43, 47, 51];
    const exact53Wall = [...dealerHand, ...seat1Hand, ...seat2Hand, ...seat3Hand];

    const res = initRound(
      { roundIndex: 1, seed: 1, config, dealerSeat: 0, initialWall: exact53Wall },
      ruleSet,
    );

    expect(res.state.phase).toBe('round_over');
    expect(res.state.settlement?.outcome).toBe('draw');
    expect(res.state.players[0].flowers).toEqual([136]);
    expect(res.state.players[0].hand).toHaveLength(13);
    expect(res.events.map((e) => e.type)).toEqual([
      'round_started',
      'tiles_dealt',
      'flower_replaced',
      'round_drawn',
    ]);
    const flowerEvt = res.events[2];
    expect(flowerEvt).toMatchObject({
      type: 'flower_replaced',
      seat: 0,
      flowerTile: 136,
      replacementTile: null,
      remainingWallCount: 0,
      isInitial: true,
    });
  });

  it('auto-replaces flowers on normal draw and triggers round_drawn when wall hits 0 on replacement', () => {
    const { ruleSet } = createMockRuleSet();
    const config = createRuleConfig('mcr_standard');

    const dealerHand = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 108];
    const seat1Hand = [1, 5, 9, 13, 17, 21, 25, 29, 33, 37, 41, 45, 49];
    const seat2Hand = [2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50];
    const seat3Hand = [3, 7, 11, 15, 19, 23, 27, 31, 35, 39, 43, 47, 51];
    // Remaining wall has ONLY 2 tiles: [136, 137] (both flowers!)
    // Seat 0 discards honor tile 108 (no claim) -> seat 1 draws 136 (wall=[137]), replaces 136 with tail 137 (wall=[]),
    // tries to replace 137 -> wall is 0 -> flower_replaced(null) + round_drawn!
    const shortWall = [...dealerHand, ...seat1Hand, ...seat2Hand, ...seat3Hand, 136, 137];

    const init = initRound(
      { roundIndex: 1, seed: 1, config, dealerSeat: 0, initialWall: shortWall },
      ruleSet,
    );
    expect(init.state.phase).toBe('playing_turn');

    const res = applyAction(init.state, { type: 'discard', seat: 0, tile: 108 }, ruleSet);
    expect(res.state.phase).toBe('round_over');
    expect(res.state.settlement?.outcome).toBe('draw');
    expect(res.state.players[1].flowers).toEqual([136, 137]);
    expect(res.events.map((e) => e.type)).toEqual([
      'tile_discarded',
      'tile_drawn',
      'flower_replaced',
      'flower_replaced',
      'round_drawn',
    ]);
    expect(res.events[2]).toMatchObject({
      type: 'flower_replaced',
      seat: 1,
      flowerTile: 136,
      replacementTile: 137,
      remainingWallCount: 0,
      isInitial: false,
    });
    expect(res.events[3]).toMatchObject({
      type: 'flower_replaced',
      seat: 1,
      flowerTile: 137,
      replacementTile: null,
      remainingWallCount: 0,
      isInitial: false,
    });
  });

  it('resets isAfterKongDraw=false when kong tail draw hits a flower (not gang_kai) and sets isLastWallTile=true if replacement was last wall tile', () => {
    const { ruleSet, controls } = createMockRuleSet({
      huPredicate: (input) => ({
        canHu: input.isSelfDrawTurn && input.hand.includes(120),
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });
    const config = createRuleConfig('mcr_standard');

    const dealerHand = [0, 1, 2, 3, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48];
    const seat1Hand = [4, 8, 13, 17, 21, 25, 29, 33, 37, 41, 45, 49, 53];
    const seat2Hand = [5, 9, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50, 54];
    const seat3Hand = [6, 10, 15, 19, 23, 27, 31, 35, 39, 43, 47, 51, 55];
    // Wall has 2 tiles: [120, 136]. Tail draw pops 136 (flower!), then replacement pops 120 (wall now empty!).
    const wall = [...dealerHand, ...seat1Hand, ...seat2Hand, ...seat3Hand, 120, 136];

    const init = initRound(
      { roundIndex: 1, seed: 1, config, dealerSeat: 0, initialWall: wall },
      ruleSet,
    );

    const kongRes = applyAction(
      init.state,
      { type: 'concealed_kong', seat: 0, tiles: [0, 1, 2, 3] },
      ruleSet,
    );
    expect(kongRes.state.phase).toBe('playing_turn');
    expect(kongRes.state.turnSeat).toBe(0);
    // Crucial MCR rule: flower replacement after kong resets isAfterKongDraw to false!
    expect(kongRes.state.turnContext.isAfterKongDraw).toBe(false);
    expect(kongRes.state.turnContext.lastDrawnTile).toBe(120);
    expect(kongRes.state.players[0].flowers).toEqual([136]);
    expect(kongRes.state.wall).toHaveLength(0);

    // Self-draw hu on 120 -> isGangKai=false, isLastWallTile=true (妙手回春)
    const huRes = applyAction(kongRes.state, { type: 'hu', seat: 0 }, ruleSet);
    expect(huRes.state.phase).toBe('round_over');
    expect(controls.recordedWinContexts[0].isGangKai).toBe(false);
    expect(controls.recordedWinContexts[0].isLastWallTile).toBe(true);
    expect(controls.recordedWinContexts[0].flowerCount).toBe(1);
  });

  it('generates up to 3 chi combinations ONLY for next player and does NOT restrict chi after pass', () => {
    const { ruleSet } = createMockRuleSet();
    const config = createRuleConfig('mcr_standard');

    // Seat 0 discards 4wan (kind 3 -> TileId 12).
    // Seat 1 (next player) holds 2wan (4), 3wan (8), 5wan (16), 6wan (20) -> 3 chi options: [4,8], [8,16], [16,20]!
    // Seat 2 (across) ALSO holds 2wan (5), 3wan (9) -> must NOT get chi!
    const wall = buildControlledWall({
      totalTiles: 144,
      dealerHand: [12, 13, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116],
      seat1Hand: [4, 8, 16, 20, 73, 77, 81, 85, 89, 93, 97, 101, 105],
      seat2Hand: [5, 9, 74, 78, 82, 86, 90, 94, 98, 102, 106, 110, 114],
      seat3Hand: [75, 79, 83, 87, 91, 95, 99, 103, 107, 111, 115, 119, 123],
      nextDraws: [56, 60, 64, 68],
      tailTiles: [124, 128, 132],
    });
    // Ensure no initial flowers in hands
    let state = initRound(
      { roundIndex: 1, seed: 1, config, dealerSeat: 0, initialWall: wall },
      ruleSet,
    ).state;

    // Seat 0 discards tile 12 (4wan)
    state = applyAction(state, { type: 'discard', seat: 0, tile: 12 }, ruleSet).state;
    expect(state.phase).toBe('awaiting_claim');

    const seat1Actions = getLegalActions(state, 1, ruleSet);
    const chiActions = seat1Actions.filter((a) => a.type === 'chi');
    expect(chiActions).toHaveLength(3);
    expect(chiActions.map((a) => a.useTiles)).toEqual([
      [4, 8],
      [8, 16],
      [16, 20],
    ]);
    // Seat 2 (not next player) must NOT be offered chi
    expect(getLegalActions(state, 2, ruleSet)).toEqual([]);

    // Seat 1 passes chi -> passState must NOT restrict chi
    state = applyAction(state, { type: 'pass', seat: 1 }, ruleSet).state;
    expect(state.phase).toBe('playing_turn');
    expect(state.turnSeat).toBe(1);

    // Cycle around back to seat 0 who discards another 4wan (tile 13)
    state = applyAction(state, { type: 'discard', seat: 1, tile: 56 }, ruleSet).state;
    state = applyAction(state, { type: 'discard', seat: 2, tile: 60 }, ruleSet).state;
    state = applyAction(state, { type: 'discard', seat: 3, tile: 64 }, ruleSet).state;
    state = applyAction(state, { type: 'discard', seat: 0, tile: 13 }, ruleSet).state;

    // Seat 1 can STILL chi 4wan!
    expect(state.phase).toBe('awaiting_claim');
    const chiAgain = getLegalActions(state, 1, ruleSet).filter((a) => a.type === 'chi');
    expect(chiAgain).toHaveLength(3);

    // Execute middle chi [8, 16] (345wan) and verify seat 1 can discard any hand tile (including 4wan if held)
    const afterChi = applyAction(state, chiAgain[1], ruleSet);
    expect(afterChi.state.phase).toBe('playing_turn');
    expect(afterChi.state.turnSeat).toBe(1);
    expect(afterChi.state.turnContext.isAfterPeng).toBe(true);
    expect(afterChi.state.players[1].melds[0]).toMatchObject({
      type: 'chi',
      tiles: [8, 13, 16],
      claimedTile: 13,
      fromSeat: 0,
      isConcealed: false,
    });
  });

  it('computes isLastWallTile and isLastAvailableCopy accurately without counting opponent concealed kongs', () => {
    const { ruleSet, controls } = createMockRuleSet({
      huPredicate: (input) => ({
        canHu: tileIdToKind(input.winTile) === 5,
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });
    const config = createRuleConfig('mcr_standard');
    const wall = buildControlledWall({
      totalTiles: 144,
      dealerHand: [20, 4, 8, 12, 16, 28, 32, 36, 40, 44, 48, 52, 56, 60],
      seat1Hand: [24, 29, 33, 37, 41, 45, 49, 53, 57, 61, 65, 69, 73],
      seat2Hand: [25, 30, 34, 38, 42, 46, 50, 54, 58, 62, 66, 70, 74],
      seat3Hand: [26, 31, 35, 39, 43, 47, 51, 55, 59, 63, 67, 71, 75],
    });
    const base = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet).state;

    // Case 1: 3 copies of kind 5 (tiles 21, 22, 23) are publicly visible in discards/melds, wall is empty.
    // Seat 0 discards tile 20 (the 4th copy) -> Seat 1 wins by discard_win -> isLastAvailableCopy=true, isLastWallTile=true!
    const public3State: GameState = {
      ...base,
      wall: [],
      players: [
        base.players[0],
        {
          ...base.players[1],
          discards: [21],
        },
        {
          ...base.players[2],
          discards: [22, 23],
        },
        base.players[3],
      ],
    };
    const afterDiscard = applyAction(public3State, { type: 'discard', seat: 0, tile: 20 }, ruleSet);
    const huRes = applyAction(afterDiscard.state, { type: 'hu', seat: 1 }, ruleSet);
    expect(huRes.state.phase).toBe('round_over');
    expect(controls.recordedWinContexts[0].isLastWallTile).toBe(true);
    expect(controls.recordedWinContexts[0].isLastAvailableCopy).toBe(true);

    // Case 2: Only 2 copies publicly visible, while seat 3 has a concealed kong of kind 10 (not kind 5)
    // and seat 2 has a concealed kong holding tiles of kind 5 -> concealed kong must NOT count toward isLastAvailableCopy!
    const concealedKongState: GameState = {
      ...base,
      wall: [100],
      players: [
        base.players[0],
        base.players[1],
        {
          ...base.players[2],
          melds: [{ type: 'concealed_kong', tiles: [21, 22, 23, 21], isConcealed: true }],
        },
        base.players[3],
      ],
    };
    const afterDiscard2 = applyAction(
      concealedKongState,
      { type: 'discard', seat: 0, tile: 20 },
      ruleSet,
    );
    const huRes2 = applyAction(afterDiscard2.state, { type: 'hu', seat: 1 }, ruleSet);
    expect(huRes2.state.phase).toBe('round_over');
    expect(controls.recordedWinContexts[1].isLastWallTile).toBe(false);
    expect(controls.recordedWinContexts[1].isLastAvailableCopy).toBe(false);
  });

  it('enriches and filters tenpai waits via estimateWaitFan with strict information isolation', () => {
    // Wait kind 5 (tiles 20..23): self_draw = 8 fan (meets), discard_win = 6 fan (does not meet)
    // Wait kind 6 (tiles 24..27): self_draw = 12 fan (meets), discard_win = 10 fan (meets)
    // Wait kind 7 (tiles 28..31): self_draw = 4 fan (below), discard_win = 4 fan (below)
    const { ruleSet, controls } = createMockRuleSet({
      tenpaiWaitsFn: () => [7, 5, 6],
      discardTenpaiFn: (hand14) => [
        {
          // Discarding hand14[0] waits on kind 7 ONLY (below minFan -> must be filtered out!)
          discardTile: hand14[0],
          waits: [{ tileKind: 7, remainingCount: 4 }],
          totalRemaining: 4,
        },
        {
          // Discarding hand14[1] waits on kind 7 (4 fan, below), kind 5 (8/6 fan, meets), kind 6 (12/10 fan, meets)
          discardTile: hand14[1],
          waits: [
            { tileKind: 7, remainingCount: 4 },
            { tileKind: 5, remainingCount: 3 },
            { tileKind: 6, remainingCount: 3 },
          ],
          totalRemaining: 10,
        },
      ],
      estimateWaitFanFn: (ctx) => {
        const kind = tileIdToKind(ctx.winTile);
        if (kind === 6) {
          const fan = ctx.winType === 'self_draw' ? 12 : 10;
          return { baseFan: fan, meetsMinFan: fan >= 8 };
        }
        if (kind === 5) {
          const fan = ctx.winType === 'self_draw' ? 8 : 6;
          return { baseFan: fan, meetsMinFan: fan >= 8 };
        }
        return { baseFan: 4, meetsMinFan: false };
      },
    });

    const config = createRuleConfig('mcr_standard');
    const wall = buildControlledWall({
      totalTiles: 144,
      dealerHand: [0, 4, 8, 12, 16, 32, 36, 40, 44, 48, 52, 56, 60, 64],
      seat1Hand: [1, 5, 9, 13, 17, 33, 37, 41, 45, 49, 53, 57, 61],
      seat2Hand: [2, 6, 10, 14, 18, 34, 38, 42, 46, 50, 54, 58, 62],
      seat3Hand: [3, 7, 11, 15, 19, 35, 39, 43, 47, 51, 55, 59, 63],
    });
    const base = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet).state;

    // Seat 1 has a concealed kong of kind 5 [20,21,22,23] -> MUST NOT affect seat 0's remainingCount or isLastAvailableCopy!
    // Seat 2 has 3 public discards of kind 6 [24,25,26] -> isLastAvailableCopy MUST be true for wait kind 6!
    const state14: GameState = {
      ...base,
      players: [
        {
          ...base.players[0],
          flowers: [136, 137],
        },
        {
          ...base.players[1],
          hand: [1, 5, 9, 13, 17, 33, 37, 41, 45, 49],
          melds: [{ type: 'concealed_kong', tiles: [20, 21, 22, 23], isConcealed: true }],
        },
        {
          ...base.players[2],
          discards: [24, 25, 26],
        },
        base.players[3],
      ],
    };

    const view14 = projectPlayerView(state14, 0, { ruleSet, godMode: false });

    // Only hand14[1] (tile 4) survives filtering; hand14[0] (tile 0) was filtered out because no wait met minFan
    expect(view14.discardTenpaiHints).toHaveLength(1);
    expect(view14.discardTenpaiHints[0].discardTile).toBe(4);

    // Waits sorted: meetsMinFan=true first, then remainingCount desc, then maxFan desc -> [6 (12 fan, rem 3), 5 (8 fan, rem 3), 7 (4 fan, meets=false)]
    expect(view14.discardTenpaiHints[0].waits).toEqual([
      {
        tileKind: 6,
        remainingCount: 3,
        meetsMinFan: true,
        selfDrawFan: 12,
        discardWinFan: 10,
        selfDrawMeetsMinFan: true,
        discardWinMeetsMinFan: true,
      },
      {
        tileKind: 5,
        remainingCount: 3,
        meetsMinFan: true,
        selfDrawFan: 8,
        discardWinFan: 6,
        selfDrawMeetsMinFan: true,
        discardWinMeetsMinFan: false,
      },
      {
        tileKind: 7,
        remainingCount: 4,
        meetsMinFan: false,
        selfDrawFan: 4,
        discardWinFan: 4,
        selfDrawMeetsMinFan: false,
        discardWinMeetsMinFan: false,
      },
    ]);

    // Verify WinContext passed to estimateWaitFan respected public info only:
    const ctxForKind6 = controls.recordedWaitFanContexts.find((c) => tileIdToKind(c.winTile) === 6)!;
    const ctxForKind5 = controls.recordedWaitFanContexts.find((c) => tileIdToKind(c.winTile) === 5)!;
    expect(ctxForKind6.isLastAvailableCopy).toBe(true);
    expect(ctxForKind6.flowerCount).toBe(2);
    expect(ctxForKind6.isGangKai).toBe(false);
    expect(ctxForKind6.isRobbingKong).toBe(false);
    expect(ctxForKind5.isLastAvailableCopy).toBe(false); // seat 1's concealed kong is NOT leaked!

    // Also test currentTenpaiWaits (13-tile hand)
    const state13: GameState = {
      ...state14,
      turnSeat: 1,
      players: [
        {
          ...state14.players[0],
          hand: state14.players[0].hand.slice(0, 13),
        },
        state14.players[1],
        state14.players[2],
        state14.players[3],
      ],
    };
    const view13 = projectPlayerView(state13, 0, { ruleSet, godMode: true });
    // Kind 5 remainingCount is 4 (seat 1's concealed kong NOT deducted even in godMode!),
    // Kind 6 remainingCount is 1 (3 in seat 2 discards),
    // Kind 7 remainingCount is 4 (meetsMinFan=false -> sorted last).
    expect(view13.currentTenpaiWaits.map((w) => [w.tileKind, w.remainingCount, w.meetsMinFan])).toEqual([
      [5, 4, true],
      [6, 1, true],
      [7, 4, false],
    ]);
  });

  it('replays chi keyframe and flower_replaced (both normal and null-wall draw) accurately', () => {
    const { ruleSet } = createMockRuleSet();
    const config = createRuleConfig('mcr_standard');

    // Seat 0 has flower 136 + tile 4 (2wan)
    // Seat 1 has [0 (1wan), 8 (3wan)] to chi tile 4
    // Wall remaining after 53 dealt: [137, 100] ->
    //   1) Initial flower replace for seat 0 pops tail 100 -> remaining wall = [137]
    //   2) Seat 0 discards tile 4 -> Seat 1 chis [0, 8] -> Seat 1 discards 53 ->
    //   3) Seat 2 draws 137 (wall=[]) -> flower_replaced(replacementTile: null) -> round_drawn!
    const dealerHand = [136, 4, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64];
    const seat1Hand = [0, 8, 21, 25, 29, 33, 37, 41, 45, 49, 108, 57, 61];
    const seat2Hand = [22, 26, 30, 34, 38, 42, 46, 50, 54, 58, 62, 66, 70];
    const seat3Hand = [23, 27, 31, 35, 39, 43, 47, 51, 55, 59, 63, 67, 71];
    const wall = [...dealerHand, ...seat1Hand, ...seat2Hand, ...seat3Hand, 137, 100];

    const init = initRound(
      { roundIndex: 1, seed: 1, config, dealerSeat: 0, initialWall: wall },
      ruleSet,
    );
    const allEvents: GameEvent[] = [...init.events];
    let state = init.state;

    const stepApply = (action: Parameters<typeof applyAction>[1]) => {
      const res = applyAction(state, action, ruleSet);
      state = res.state;
      allEvents.push(...res.events);
    };

    stepApply({ type: 'discard', seat: 0, tile: 4 });
    stepApply({ type: 'chi', seat: 1, targetTile: 4, useTiles: [0, 8] });
    stepApply({ type: 'discard', seat: 1, tile: 108 });

    expect(state.phase).toBe('round_over');
    expect(state.settlement?.outcome).toBe('draw');

    const keyFrames = extractKeyFrames(allEvents);
    expect(keyFrames.map((k) => k.kind)).toEqual(['chi', 'draw']);
    expect(keyFrames[0]).toMatchObject({ kind: 'chi', seat: 1, label: '座位1 吃' });

    const record = buildReplayRecord({
      roundId: 'mcr-replay-1',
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
      events: allEvents,
      settlement: state.settlement!,
    });

    const replay = new ReplayPlayer(record, ruleSet);
    // Jump to chi keyframe
    replay.jumpToKeyFrame(0);
    const viewAtChi = replay.getView(0, true);
    expect(viewAtChi.players[0].flowers).toEqual([136]);
    expect(viewAtChi.players[1].melds).toHaveLength(1);
    expect(viewAtChi.players[1].melds[0].type).toBe('chi');

    // Jump to end (draw after null flower replacement)
    replay.jumpToKeyFrame(1);
    const finalView = replay.getView(0, true);
    expect(finalView.phase).toBe('round_over');
    expect(finalView.remainingWallCount).toBe(0);
    expect(finalView.players[2].flowers).toEqual([137]);
    expect(finalView.players[2].hand).toHaveLength(13);
  });
});
