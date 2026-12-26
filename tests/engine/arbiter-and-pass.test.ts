import { describe, expect, it } from 'vitest';
import { createRuleConfig, tileIdToKind } from '../../src/core';
import { applyAction, getLegalActions, initRound, validateAction } from '../../src/engine';
import { buildControlledWall, createMockRuleSet } from './mock-ruleset';

describe('arbiter priority, multi-win vs cut-off, chi, and pass restrictions', () => {
  it('resolves Hu > Peng/Kong > Chi and executes low-priority action immediately when high-priority passes', () => {
    // Discard tile 4 (kind 1 = 2wan) from seat 0:
    // - Seat 1 can chi (has 0 = 1wan, 8 = 3wan)
    // - Seat 2 can hu (huPredicate returns true for seat 2 on discard)
    // - Seat 3 can peng (has 5, 6)
    const { ruleSet } = createMockRuleSet({
      huPredicate: (input) => ({
        canHu: !input.isSelfDrawTurn && input.hand.includes(4) && input.hand.includes(99),
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });
    const config = createRuleConfig('henan_plain', {
      enableXiaPao: false,
      allowChi: true,
      winMode: 'allow_discard',
    });
    const wall = buildControlledWall({
      dealerHand: [4, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 68],
      seat1Hand: [0, 8, 21, 25, 29, 33, 37, 41, 45, 49, 53, 57, 61],
      seat2Hand: [99, 22, 26, 30, 34, 38, 42, 46, 50, 54, 58, 62, 66],
      seat3Hand: [5, 6, 23, 27, 31, 35, 39, 43, 47, 51, 55, 59, 63],
    });
    let state = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet).state;

    state = applyAction(state, { type: 'discard', seat: 0, tile: 4 }, ruleSet).state;
    expect(state.phase).toBe('awaiting_claim');
    expect(getLegalActions(state, 1, ruleSet).map((a) => a.type)).toEqual(['chi', 'pass']);
    expect(getLegalActions(state, 2, ruleSet).map((a) => a.type)).toEqual(['hu', 'pass']);
    expect(getLegalActions(state, 3, ruleSet).map((a) => a.type)).toEqual(['peng', 'pass']);

    // Seat 1 submits chi first -> must wait for seat 2 (hu) and seat 3 (peng)
    const chiAction = getLegalActions(state, 1, ruleSet).find((a) => a.type === 'chi')!;
    state = applyAction(state, chiAction, ruleSet).state;
    expect(state.phase).toBe('awaiting_claim');

    // Seat 3 submits peng -> must still wait for seat 2 (hu)
    const pengAction = getLegalActions(state, 3, ruleSet).find((a) => a.type === 'peng')!;
    state = applyAction(state, pengAction, ruleSet).state;
    expect(state.phase).toBe('awaiting_claim');

    // Seat 2 passes hu -> peng immediately resolves (beats chi), even before anyone else acts!
    const resolved = applyAction(state, { type: 'pass', seat: 2 }, ruleSet);
    expect(resolved.state.phase).toBe('playing_turn');
    expect(resolved.state.turnSeat).toBe(3);
    expect(resolved.state.players[3].melds).toHaveLength(1);
    expect(resolved.state.players[3].melds[0].type).toBe('peng');
    // Claimed tile 4 removed from seat 0 discards
    expect(resolved.state.players[0].discards).not.toContain(4);
  });

  it('handles allowMultiWin=true vs allowMultiWin=false (CCW priority)', () => {
    const { ruleSet } = createMockRuleSet({
      huPredicate: (input) => ({
        canHu: !input.isSelfDrawTurn && tileIdToKind(input.winTile) === 1,
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });

    const wall = buildControlledWall({
      dealerHand: [4, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 68],
    });

    // Case 1: allowMultiWin = true (all 3 opponents can hu on tile 4)
    const multiCfg = createRuleConfig('henan_plain', {
      enableXiaPao: false,
      allowMultiWin: true,
    });
    let sMulti = initRound({ roundIndex: 1, seed: 1, config: multiCfg, initialWall: wall }, ruleSet).state;
    sMulti = applyAction(sMulti, { type: 'discard', seat: 0, tile: 4 }, ruleSet).state;
    sMulti = applyAction(sMulti, { type: 'hu', seat: 3 }, ruleSet).state;
    expect(sMulti.phase).toBe('awaiting_claim'); // waits for seats 1 and 2
    sMulti = applyAction(sMulti, { type: 'hu', seat: 1 }, ruleSet).state;
    expect(sMulti.phase).toBe('awaiting_claim'); // waits for seat 2
    sMulti = applyAction(sMulti, { type: 'hu', seat: 2 }, ruleSet).state;
    expect(sMulti.phase).toBe('round_over');
    expect(sMulti.settlement!.winners.map((w) => w.seat)).toEqual([1, 2, 3]);
    expect(sMulti.settlement!.nextDealerSeat).toBe(1); // closest CCW from 0

    // Case 2: allowMultiWin = false -> seat 2 submits hu first (waits for closer seat 1);
    // once seat 1 submits hu, seat 1 wins immediately without waiting for seat 3!
    const singleCfg = createRuleConfig('henan_plain', {
      enableXiaPao: false,
      allowMultiWin: false,
    });
    let sSingle = initRound({ roundIndex: 1, seed: 1, config: singleCfg, initialWall: wall }, ruleSet).state;
    sSingle = applyAction(sSingle, { type: 'discard', seat: 0, tile: 4 }, ruleSet).state;
    sSingle = applyAction(sSingle, { type: 'hu', seat: 2 }, ruleSet).state;
    expect(sSingle.phase).toBe('awaiting_claim'); // seat 1 is closer CCW and can hu
    sSingle = applyAction(sSingle, { type: 'hu', seat: 1 }, ruleSet).state;
    expect(sSingle.phase).toBe('round_over');
    expect(sSingle.settlement!.winners.map((w) => w.seat)).toEqual([1]);
  });

  it('enforces pass restrictions (cannotHu & passedPengKinds) and resets on draw or discard', () => {
    const { ruleSet } = createMockRuleSet({
      huPredicate: (input) => ({
        // Only seat 2 (who holds tile 22) satisfies hu on kind 1 or kind 2
        canHu:
          input.hand.includes(22) &&
          (tileIdToKind(input.winTile) === 1 || tileIdToKind(input.winTile) === 2),
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });
    const config = createRuleConfig('henan_plain', {
      enableXiaPao: false,
      enablePassRestriction: true,
    });

    // Seat 0 has tile 4 (kind 1) and unique other tiles so no accidental pengs occur
    // Seat 1 has tile 7 (kind 1), tile 10 (kind 2), tile 14 (kind 3)
    // Seat 2 has [5, 6] (kind 1, can peng AND hu on kind 1!) and [12, 13] (kind 3, can peng kind 3!) and tile 22
    const wall = buildControlledWall({
      dealerHand: [4, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120],
      seat1Hand: [7, 10, 14, 73, 77, 81, 85, 89, 93, 97, 101, 105, 109],
      seat2Hand: [5, 6, 12, 13, 22, 74, 78, 82, 86, 90, 94, 98, 102],
      seat3Hand: [75, 79, 83, 87, 91, 95, 99, 103, 107, 111, 115, 119, 123],
      nextDraws: [124, 128, 132],
    });
    let state = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet).state;

    // 1. Seat 0 discards tile 4 (kind 1) -> seat 2 has ['hu', 'peng', 'pass']
    state = applyAction(state, { type: 'discard', seat: 0, tile: 4 }, ruleSet).state;
    expect(getLegalActions(state, 2, ruleSet).map((a) => a.type)).toEqual(['hu', 'peng', 'pass']);

    // Seat 2 passes -> sets cannotHu=true and passedPengKinds=[1]
    state = applyAction(state, { type: 'pass', seat: 2 }, ruleSet).state;
    expect(state.players[2].passState.cannotHu).toBe(true);
    expect(state.players[2].passState.passedPengKinds).toEqual([1]);
    // Seat 1 drew and is now playing_turn
    expect(state.turnSeat).toBe(1);

    // 2a. Seat 1 discards tile 7 (kind 1) -> BOTH hu and peng are blocked for seat 2!
    // No awaiting_claim opens; turn advances to seat 2 and seat 2 draws tile 128, which resets passState!
    const sAfter7 = applyAction(state, { type: 'discard', seat: 1, tile: 7 }, ruleSet).state;
    expect(sAfter7.phase).toBe('playing_turn');
    expect(sAfter7.turnSeat).toBe(2);
    expect(sAfter7.players[2].passState.cannotHu).toBe(false);
    expect(sAfter7.players[2].passState.passedPengKinds).toEqual([]);

    // 2b. Branch before seat 1 discards: Seat 1 discards tile 10 (kind 2) -> hu blocked by cannotHu,
    // turn advances to seat 2 and drawing resets passState
    const sAfter10 = applyAction(state, { type: 'discard', seat: 1, tile: 10 }, ruleSet).state;
    expect(sAfter10.phase).toBe('playing_turn');
    expect(sAfter10.turnSeat).toBe(2);
    expect(sAfter10.players[2].passState.cannotHu).toBe(false);

    // 3. Branch before seat 1 discards: Seat 1 discards tile 14 (kind 3) -> seat 2 can peng kind 3
    // (passedPengKinds only has 1) even while cannotHu=true!
    const after14 = applyAction(state, { type: 'discard', seat: 1, tile: 14 }, ruleSet).state;
    expect(after14.phase).toBe('awaiting_claim');
    expect(getLegalActions(after14, 2, ruleSet).map((a) => a.type)).toEqual(['peng', 'pass']);

    // Seat 2 pengs tile 14 -> still cannotHu=true until seat 2 discards!
    const afterPeng14 = applyAction(
      after14,
      { type: 'peng', seat: 2, targetTile: 14, useTiles: [12, 13] },
      ruleSet,
    ).state;
    expect(afterPeng14.players[2].passState.cannotHu).toBe(true);

    // Seat 2 discards tile 22 -> passState resets!
    const afterDiscard22 = applyAction(
      afterPeng14,
      { type: 'discard', seat: 2, tile: 22 },
      ruleSet,
    ).state;
    expect(afterDiscard22.players[2].passState.cannotHu).toBe(false);
    expect(afterDiscard22.players[2].passState.passedPengKinds).toEqual([]);

    // Self-draw hu is still allowed even if cannotHu=true
    const selfDrawWhileRestricted = {
      ...state,
      phase: 'playing_turn' as const,
      turnSeat: 2 as const,
      pendingClaim: null,
      turnContext: {
        ...state.turnContext,
        isAfterPeng: false,
        lastDrawnTile: 10,
      },
      players: [
        state.players[0],
        state.players[1],
        {
          ...state.players[2],
          hand: [...state.players[2].hand, 10], // 14 tiles with kind 2
        },
        state.players[3],
      ] as const,
    };
    expect(getLegalActions(selfDrawWhileRestricted, 2, ruleSet).some((a) => a.type === 'hu')).toBe(
      true,
    );

    // Verify PASS_RESTRICTED error when attempting hu while cannotHu=true on an awaiting_claim window
    const forcedClaim = {
      ...state,
      phase: 'awaiting_claim' as const,
      pendingClaim: {
        kind: 'discard_claim' as const,
        sourceSeat: 1 as const,
        targetTile: 7, // kind 1
        eligibleActions: {
          2: [{ type: 'pass' as const, seat: 2 as const }],
        },
        submitted: {},
      },
    };
    expect(() => validateAction(forcedClaim, { type: 'hu', seat: 2 }, ruleSet)).toThrowError(
      expect.objectContaining({ code: 'PASS_RESTRICTED' }),
    );
    expect(() =>
      validateAction(
        forcedClaim,
        { type: 'peng', seat: 2, targetTile: 7, useTiles: [5, 6] },
        ruleSet,
      ),
    ).toThrowError(expect.objectContaining({ code: 'PASS_RESTRICTED' }));
  });

  it('prevents deadlock after peng/chi leaving only non-discardable hun tiles (B1)', () => {
    const { ruleSet } = createMockRuleSet({
      huPredicate: (input) => ({
        canHu: !input.isSelfDrawTurn && input.hand.includes(99),
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });
    const config = createRuleConfig('henan_hun', {
      enableXiaPao: false,
      allowChi: true,
      winMode: 'allow_discard',
    });

    // Tail tile = 3 (kind 0 = 1wan) -> hunKind = 1 (2wan: TileIds 4, 5, 6, 7)
    // Seat 0 discards 16 (kind 4 = 5wan).
    // Seat 2 has 3 melds + [17, 18, 4, 5] (two 5wan + two hun).
    // If seat 2 penged 16 with [17, 18], remaining hand would be [4, 5] (all hun, zero discardable tiles)!
    const wall = buildControlledWall({
      dealerHand: [16, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 68, 72, 76],
      seat1Hand: [99, 29, 33, 37, 41, 45, 49, 53, 57, 61, 65, 69, 73],
      seat2Hand: [17, 18, 4, 5, 30, 34, 38, 42, 46, 50, 54, 58, 62],
      seat3Hand: [31, 35, 39, 43, 47, 51, 55, 59, 63, 67, 71, 75, 79],
      tailTiles: [3],
    });
    const base = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet).state;
    expect(base.hunKind).toBe(1);

    const melds3 = [
      { type: 'peng' as const, tiles: [80, 81, 82], claimedTile: 80, fromSeat: 0 as const, isConcealed: false },
      { type: 'peng' as const, tiles: [84, 85, 86], claimedTile: 84, fromSeat: 0 as const, isConcealed: false },
      { type: 'peng' as const, tiles: [88, 89, 90], claimedTile: 88, fromSeat: 0 as const, isConcealed: false },
    ];

    // Case A: Only seat 2 holds [17, 18, 4, 5] with 3 melds; seat 1 has no claims
    const stateNoOtherClaims = {
      ...base,
      players: [
        base.players[0],
        {
          ...base.players[1],
          hand: [100, 29, 33, 37, 41, 45, 49, 53, 57, 61, 65, 69, 73],
        },
        {
          ...base.players[2],
          hand: [17, 18, 4, 5],
          melds: melds3,
        },
        base.players[3],
      ] as const,
    };

    const afterDiscardNoWindow = applyAction(
      stateNoOtherClaims,
      { type: 'discard', seat: 0, tile: 16 },
      ruleSet,
    ).state;
    // Peng is NOT offered -> turn advances cleanly instead of entering a deadlocked state
    expect(afterDiscardNoWindow.phase).toBe('playing_turn');
    expect(afterDiscardNoWindow.turnSeat).toBe(1);

    // Case B: Claim window IS open (seat 1 can hu on 16, seat 2 has [17, 18, 4, 5])
    const stateWithClaimWindow = {
      ...stateNoOtherClaims,
      players: [
        stateNoOtherClaims.players[0],
        base.players[1],
        stateNoOtherClaims.players[2],
        base.players[3],
      ] as const,
    };

    const afterDiscardWindow = applyAction(
      stateWithClaimWindow,
      { type: 'discard', seat: 0, tile: 16 },
      ruleSet,
    ).state;
    expect(afterDiscardWindow.phase).toBe('awaiting_claim');
    expect(afterDiscardWindow.pendingClaim!.eligibleActions[2]).toBeUndefined();
    expect(getLegalActions(afterDiscardWindow, 2, ruleSet)).toEqual([]);

    // validateAction MUST reject peng when it leaves only hun tiles
    expect(() =>
      validateAction(
        afterDiscardWindow,
        { type: 'peng', seat: 2, targetTile: 16, useTiles: [17, 18] },
        ruleSet,
      ),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_ACTION' }));

    // Case C: Chi leaving only non-discardable hun tiles is also blocked in eligibleActions and validateAction
    const chiDeadlockState = {
      ...stateWithClaimWindow,
      players: [
        stateWithClaimWindow.players[0],
        {
          ...base.players[1],
          hand: [12, 20, 6, 7], // 3 melds + [4wan, 6wan, hun, hun]; chi on 5wan (16) leaves [6, 7] (all hun!)
          melds: melds3,
        },
        {
          ...base.players[2],
          hand: [99, 29, 33, 37],
          melds: melds3,
        },
        base.players[3],
      ] as const,
    };
    const afterChiCheck = applyAction(
      chiDeadlockState,
      { type: 'discard', seat: 0, tile: 16 },
      ruleSet,
    ).state;
    expect(afterChiCheck.phase).toBe('awaiting_claim');
    expect(afterChiCheck.pendingClaim!.eligibleActions[1]).toBeUndefined();
    expect(() =>
      validateAction(
        afterChiCheck,
        { type: 'chi', seat: 1, targetTile: 16, useTiles: [12, 20] },
        ruleSet,
      ),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_ACTION' }));
  });

  it('blocks self-draw hu immediately after chi before discarding (B2)', () => {
    const { ruleSet } = createMockRuleSet({
      huPredicate: (input) => ({
        canHu: input.isSelfDrawTurn && input.hand.length % 3 === 2,
        matchedPatterns: ['standard_3n2'],
        hunCount: 0,
      }),
    });
    const config = createRuleConfig('henan_plain', {
      enableXiaPao: false,
      allowChi: true,
    });
    // Seat 0 discards tile 4 (kind 1 = 2wan). Seat 1 has [0 (1wan), 8 (3wan), ...] to chi.
    const wall = buildControlledWall({
      dealerHand: [4, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120],
      seat1Hand: [0, 8, 73, 77, 81, 85, 89, 93, 97, 101, 105, 109, 113],
      seat2Hand: [74, 78, 82, 86, 90, 94, 98, 102, 106, 110, 114, 118, 122],
      seat3Hand: [75, 79, 83, 87, 91, 95, 99, 103, 107, 111, 115, 119, 123],
    });
    let state = initRound({ roundIndex: 1, seed: 1, config, initialWall: wall }, ruleSet).state;

    state = applyAction(state, { type: 'discard', seat: 0, tile: 4 }, ruleSet).state;
    const chiAction = getLegalActions(state, 1, ruleSet).find((a) => a.type === 'chi')!;
    expect(chiAction).toBeDefined();

    state = applyAction(state, chiAction, ruleSet).state;
    expect(state.phase).toBe('playing_turn');
    expect(state.turnSeat).toBe(1);
    expect(state.turnContext.isAfterPeng).toBe(true);

    // Self-draw hu MUST NOT be offered right after chi
    const legalAfterChi = getLegalActions(state, 1, ruleSet);
    expect(legalAfterChi.some((a) => a.type === 'hu')).toBe(false);
    expect(() => validateAction(state, { type: 'hu', seat: 1 }, ruleSet)).toThrowError(
      expect.objectContaining({ code: 'INVALID_ACTION' }),
    );
  });
});
