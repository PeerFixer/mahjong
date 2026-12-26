import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULE_CONFIG,
  MahjongError,
  createRuleConfig,
  tileIdToKind,
  tileKindToId,
  type Action,
  type Meld,
  type PlayerPublicView,
  type PlayerView,
  type RuleConfig,
  type SeatIndex,
  type TileId,
  type TileKind,
} from '../../src/core';
import type { HuEvaluator, ShantenResult } from '../../src/algo/types';
import {
  BasicAIPlayer,
  countVisibleTileKinds,
  evaluateDiscardCandidates,
  evaluateMeldDecision,
} from '../../src/ai';

function makeEmptyPlayerView(
  seat: SeatIndex,
  hand: readonly TileId[] | null = null,
  melds: PlayerPublicView['melds'] = [],
  discards: readonly TileId[] = [],
): PlayerPublicView {
  const winds = ['east', 'south', 'west', 'north'] as const;
  return {
    seat,
    wind: winds[seat],
    isDealer: seat === 0,
    handCount: hand ? hand.length : 13,
    hand,
    melds,
    discards,
    flowers: [],
    xiapao: 0,
    score: 0,
  };
}

function makePlayerView(overrides: Partial<PlayerView> & { ownHand?: readonly TileId[] | null }): PlayerView {
  const viewerSeat = overrides.viewerSeat ?? 0;
  const ownHand = overrides.ownHand !== undefined ? overrides.ownHand : [];
  const defaultPlayers: [PlayerPublicView, PlayerPublicView, PlayerPublicView, PlayerPublicView] = [
    makeEmptyPlayerView(0, viewerSeat === 0 ? ownHand : null),
    makeEmptyPlayerView(1, viewerSeat === 1 ? ownHand : null),
    makeEmptyPlayerView(2, viewerSeat === 2 ? ownHand : null),
    makeEmptyPlayerView(3, viewerSeat === 3 ? ownHand : null),
  ];

  return {
    viewerSeat,
    godMode: false,
    roundIndex: 1,
    config: DEFAULT_RULE_CONFIG,
    phase: 'playing_turn',
    dealerSeat: 0,
    prevalentWind: 'east',
    turnSeat: viewerSeat,
    remainingWallCount: 60,
    hunIndicator: null,
    hunKind: null,
    players: overrides.players ?? defaultPlayers,
    lastDiscard: null,
    pendingAddedKong: null,
    legalActions: [],
    discardTenpaiHints: [],
    currentTenpaiWaits: [],
    settlement: null,
    ...overrides,
  };
}

function createMockHuEvaluator(
  shantenFn: (
    hand: readonly TileId[],
    melds: readonly Meld[],
    hunKind: TileKind | null,
    enableHun: boolean,
  ) => ShantenResult,
): HuEvaluator {
  return {
    evaluateWin: () => ({ canHu: false, matchedPatterns: [], hunCount: 0 }),
    findTenpaiWaits: () => [],
    analyzeDiscardTenpai: () => [],
    computeShanten: shantenFn,
  };
}

describe('BasicAIPlayer', () => {
  describe('chooseXiaPao', () => {
    it('returns 0 when enableXiaPao is false', () => {
      const mockEval = createMockHuEvaluator(() => ({ shanten: 2, ukeireKinds: [] }));
      const ai = new BasicAIPlayer(mockEval, { seed: 42 });
      const config: RuleConfig = createRuleConfig('henan_hun', { enableXiaPao: false, maxXiaPao: 3 });
      const view = makePlayerView({ config, phase: 'xiapao' });

      expect(ai.chooseXiaPao(view)).toBe(0);
    });

    it('returns 0 when maxXiaPao is 0', () => {
      const mockEval = createMockHuEvaluator(() => ({ shanten: 2, ukeireKinds: [] }));
      const ai = new BasicAIPlayer(mockEval, { seed: 42 });
      const config: RuleConfig = createRuleConfig('henan_hun', { enableXiaPao: true, maxXiaPao: 0 });
      const view = makePlayerView({ config, phase: 'xiapao' });

      expect(ai.chooseXiaPao(view)).toBe(0);
    });

    it('stays strictly within 0..maxXiaPao and is deterministic with seed', () => {
      const mockEval = createMockHuEvaluator(() => ({ shanten: 2, ukeireKinds: [] }));
      const ai1 = new BasicAIPlayer(mockEval, { seed: 12345 });
      const ai2 = new BasicAIPlayer(mockEval, { seed: 12345 });

      const configMax2 = createRuleConfig('henan_hun', { enableXiaPao: true, maxXiaPao: 2 });
      const viewMax2 = makePlayerView({ config: configMax2, phase: 'xiapao' });

      for (let i = 0; i < 20; i++) {
        const p1 = ai1.chooseXiaPao(viewMax2);
        const p2 = ai2.chooseXiaPao(viewMax2);
        expect(p1).toBe(p2);
        expect(p1).toBeGreaterThanOrEqual(0);
        expect(p1).toBeLessThanOrEqual(2);
      }

      const configMax3 = createRuleConfig('henan_hun', { enableXiaPao: true, maxXiaPao: 3 });
      const viewMax3 = makePlayerView({ config: configMax3, phase: 'xiapao' });
      const seen = new Set<number>();
      for (let i = 0; i < 30; i++) {
        const p = ai1.chooseXiaPao(viewMax3);
        expect([0, 1, 2, 3]).toContain(p);
        seen.add(p);
      }
      expect(seen.size).toBeGreaterThan(1);
    });
  });

  describe('chooseAction invariants & win priority', () => {
    it('throws MahjongError("INVALID_ACTION") when legalActions is empty', () => {
      const mockEval = createMockHuEvaluator(() => ({ shanten: 1, ukeireKinds: [] }));
      const ai = new BasicAIPlayer(mockEval);
      const view = makePlayerView({ legalActions: [] });

      expect(() => ai.chooseAction(view)).toThrowError(MahjongError);
      try {
        ai.chooseAction(view);
      } catch (err) {
        expect(err).toBeInstanceOf(MahjongError);
        expect((err as MahjongError).code).toBe('INVALID_ACTION');
      }
    });

    it('returns the exact single legalAction when only one action is available', () => {
      const mockEval = createMockHuEvaluator(() => ({ shanten: 1, ukeireKinds: [] }));
      const ai = new BasicAIPlayer(mockEval);

      const passOnly: Action = { type: 'pass', seat: 1 };
      const passView = makePlayerView({
        viewerSeat: 1,
        phase: 'awaiting_claim',
        ownHand: null,
        legalActions: [passOnly],
      });
      expect(ai.chooseAction(passView)).toBe(passOnly);

      const discardOnly: Action = { type: 'discard', seat: 1, tile: tileKindToId(0, 0) };
      const discardView = makePlayerView({
        viewerSeat: 1,
        phase: 'playing_turn',
        ownHand: [tileKindToId(0, 0)],
        legalActions: [discardOnly],
      });
      expect(ai.chooseAction(discardView)).toBe(discardOnly);
    });

    it('always chooses "hu" when present in legalActions (self-draw and claim)', () => {
      const mockEval = createMockHuEvaluator(() => ({ shanten: 0, ukeireKinds: [1] }));
      const ai = new BasicAIPlayer(mockEval);

      const selfDrawHu: Action = { type: 'hu', seat: 0 };
      const selfDrawView = makePlayerView({
        phase: 'playing_turn',
        ownHand: [tileKindToId(0, 0), tileKindToId(1, 0)],
        legalActions: [
          { type: 'discard', seat: 0, tile: tileKindToId(0, 0) },
          { type: 'concealed_kong', seat: 0, tiles: [0, 1, 2, 3] },
          selfDrawHu,
        ],
      });
      expect(ai.chooseAction(selfDrawView)).toBe(selfDrawHu);

      const claimHu: Action = { type: 'hu', seat: 0 };
      const claimView = makePlayerView({
        phase: 'awaiting_claim',
        ownHand: [tileKindToId(0, 0), tileKindToId(0, 1)],
        lastDiscard: { seat: 1, tile: tileKindToId(0, 2) },
        legalActions: [
          {
            type: 'peng',
            seat: 0,
            targetTile: tileKindToId(0, 2),
            useTiles: [tileKindToId(0, 0), tileKindToId(0, 1)],
          },
          { type: 'pass', seat: 0 },
          claimHu,
        ],
      });
      expect(ai.chooseAction(claimView)).toBe(claimHu);

      const robKongHu: Action = { type: 'hu', seat: 0 };
      const robKongView = makePlayerView({
        phase: 'awaiting_rob_kong',
        legalActions: [{ type: 'pass', seat: 0 }, robKongHu],
      });
      expect(ai.chooseAction(robKongView)).toBe(robKongHu);
    });

    it('never picks a hun tile when hun is excluded from legalActions', () => {
      const hunKind = 27; // East wind
      const hunTile = tileKindToId(hunKind, 0);
      const nonHunTile1 = tileKindToId(4, 0); // 5 wan
      const nonHunTile2 = tileKindToId(8, 0); // 9 wan

      // Even if mock evaluator pretends discarding hun would be great, legalActions excludes it
      const mockEval = createMockHuEvaluator((hand) => {
        const hasHun = hand.some((t) => tileIdToKind(t) === hunKind);
        return {
          shanten: hasHun ? 3 : 0,
          ukeireKinds: [5],
        };
      });
      const ai = new BasicAIPlayer(mockEval);

      const legalDiscard1: Action = { type: 'discard', seat: 0, tile: nonHunTile1 };
      const legalDiscard2: Action = { type: 'discard', seat: 0, tile: nonHunTile2 };
      const view = makePlayerView({
        hunKind,
        ownHand: [hunTile, nonHunTile1, nonHunTile2],
        legalActions: [legalDiscard1, legalDiscard2],
      });

      const chosen = ai.chooseAction(view);
      expect(view.legalActions).toContain(chosen);
      expect(chosen.type).toBe('discard');
      if (chosen.type === 'discard') {
        expect(tileIdToKind(chosen.tile)).not.toBe(hunKind);
      }
    });
  });

  describe('discard evaluation heuristics', () => {
    it('prefers discard with strictly lower shanten', () => {
      const t1 = tileKindToId(0, 0); // 1m
      const t2 = tileKindToId(4, 0); // 5m
      const t3 = tileKindToId(27, 0); // East

      const mockEval = createMockHuEvaluator((hand) => {
        // Discarding t1 leaves [t2, t3] -> shanten 0; discarding others -> shanten 2
        const hasT1 = hand.includes(t1);
        return {
          shanten: hasT1 ? 2 : 0,
          ukeireKinds: hasT1 ? [1, 2, 3, 4] : [5],
        };
      });

      const ai = new BasicAIPlayer(mockEval);
      const discardT1: Action = { type: 'discard', seat: 0, tile: t1 };
      const discardT2: Action = { type: 'discard', seat: 0, tile: t2 };
      const discardT3: Action = { type: 'discard', seat: 0, tile: t3 };

      const view = makePlayerView({
        ownHand: [t1, t2, t3],
        legalActions: [discardT3, discardT2, discardT1],
      });

      expect(ai.chooseAction(view)).toBe(discardT1);
    });

    it('breaks shanten ties using higher visible ukeire remaining count', () => {
      const tA = tileKindToId(1, 0); // 2m
      const tB = tileKindToId(7, 0); // 8m
      const waitKindA = 10; // 2t (0 visible -> 4 remaining)
      const waitKindB = 20; // 3p (3 visible in discards -> 1 remaining)

      const mockEval = createMockHuEvaluator((hand) => {
        if (!hand.includes(tA)) {
          // Remaining after discarding tA waits on waitKindB (1 remaining)
          return { shanten: 0, ukeireKinds: [waitKindB] };
        }
        // Remaining after discarding tB waits on waitKindA (4 remaining)
        return { shanten: 0, ukeireKinds: [waitKindA] };
      });

      const discardA: Action = { type: 'discard', seat: 0, tile: tA };
      const discardB: Action = { type: 'discard', seat: 0, tile: tB };

      const players: [PlayerPublicView, PlayerPublicView, PlayerPublicView, PlayerPublicView] = [
        makeEmptyPlayerView(0, [tA, tB]),
        makeEmptyPlayerView(1, null, [], [
          tileKindToId(waitKindB, 0),
          tileKindToId(waitKindB, 1),
          tileKindToId(waitKindB, 2),
        ]),
        makeEmptyPlayerView(2, null),
        makeEmptyPlayerView(3, null),
      ];

      const view = makePlayerView({
        players,
        legalActions: [discardA, discardB],
      });

      const ai = new BasicAIPlayer(mockEval);
      expect(ai.chooseAction(view)).toBe(discardB);
    });

    it('prefers discarding isolated honor -> isolated terminal -> connected middle tile on shanten/ukeire ties', () => {
      const isolatedHonor = tileKindToId(31, 0); // Zhong
      const isolatedTerminal = tileKindToId(0, 0); // 1m (no 2m/3m)
      const connectedMiddle1 = tileKindToId(13, 0); // 5t
      const connectedMiddle2 = tileKindToId(14, 0); // 6t

      // All discards yield identical shanten and ukeire
      const mockEval = createMockHuEvaluator(() => ({
        shanten: 1,
        ukeireKinds: [12, 15],
      }));

      const hand = [isolatedHonor, isolatedTerminal, connectedMiddle1, connectedMiddle2];
      const view = makePlayerView({
        ownHand: hand,
        legalActions: hand.map((tile) => ({ type: 'discard', seat: 0, tile })),
      });

      const ranked = evaluateDiscardCandidates(view, mockEval);
      expect(ranked.map((r) => r.tile)).toEqual([
        isolatedHonor,
        isolatedTerminal,
        connectedMiddle1,
        connectedMiddle2,
      ]);

      const ai = new BasicAIPlayer(mockEval);
      const chosen = ai.chooseAction(view);
      expect(chosen).toEqual({ type: 'discard', seat: 0, tile: isolatedHonor });
    });

    it('respects anti-cheat information isolation when counting visible tiles', () => {
      const hiddenKind = 5; // 6m
      const publicKind = 6; // 7m
      const view = makePlayerView({
        viewerSeat: 0,
        players: [
          makeEmptyPlayerView(0, [tileKindToId(0, 0)], [
            {
              type: 'concealed_kong',
              tiles: [
                tileKindToId(publicKind, 0),
                tileKindToId(publicKind, 1),
                tileKindToId(publicKind, 2),
                tileKindToId(publicKind, 3),
              ],
              tileCount: 4,
              isConcealed: true,
            },
          ]),
          // Seat 1 has hidden hand (null) and concealed kong (tiles: null)
          makeEmptyPlayerView(1, null, [
            {
              type: 'concealed_kong',
              tiles: null,
              tileCount: 4,
              isConcealed: true,
            },
          ]),
          makeEmptyPlayerView(2, null, [], [tileKindToId(hiddenKind, 0)]),
          makeEmptyPlayerView(3, null),
        ],
      });

      const counts = countVisibleTileKinds(view);
      expect(counts[publicKind]).toBe(4);
      expect(counts[hiddenKind]).toBe(1);

      // Defense-in-depth: even if godMode=true populates other players' hands and concealed melds,
      // countVisibleTileKinds ignores them and only reads viewerSeat's hand/concealed melds + public info.
      const otherHandKind = 12;
      const otherConcealedKind = 13;
      const otherPublicPengKind = 14;
      const godView = makePlayerView({
        viewerSeat: 0,
        godMode: true,
        players: [
          makeEmptyPlayerView(0, [tileKindToId(0, 0)]),
          makeEmptyPlayerView(
            1,
            [tileKindToId(otherHandKind, 0), tileKindToId(otherHandKind, 1)],
            [
              {
                type: 'concealed_kong',
                tiles: [
                  tileKindToId(otherConcealedKind, 0),
                  tileKindToId(otherConcealedKind, 1),
                  tileKindToId(otherConcealedKind, 2),
                  tileKindToId(otherConcealedKind, 3),
                ],
                tileCount: 4,
                isConcealed: true,
              },
              {
                type: 'peng',
                tiles: [
                  tileKindToId(otherPublicPengKind, 0),
                  tileKindToId(otherPublicPengKind, 1),
                  tileKindToId(otherPublicPengKind, 2),
                ],
                tileCount: 3,
                isConcealed: false,
              },
            ],
          ),
          makeEmptyPlayerView(2, [tileKindToId(otherHandKind, 2)]),
          makeEmptyPlayerView(3, null),
        ],
      });

      const godCounts = countVisibleTileKinds(godView);
      expect(godCounts[0]).toBe(1);
      expect(godCounts[otherHandKind]).toBe(0);
      expect(godCounts[otherConcealedKind]).toBe(0);
      expect(godCounts[otherPublicPengKind]).toBe(3);
    });
  });

  describe('meld decisions (peng / kong / chi)', () => {
    it('chooses peng when shanten improves', () => {
      const p1 = tileKindToId(2, 0);
      const p2 = tileKindToId(2, 1);
      const target = tileKindToId(2, 2);
      const orphan = tileKindToId(29, 0); // West wind

      const mockEval = createMockHuEvaluator((hand, melds) => {
        if (melds.length === 0) {
          return { shanten: 1, ukeireKinds: [2] };
        }
        // After peng and discarding orphan, shanten improves to 0 waiting on 10
        const hasOrphan = hand.includes(orphan);
        return {
          shanten: hasOrphan ? 1 : 0,
          ukeireKinds: [10],
        };
      });

      const pengAction: Action = {
        type: 'peng',
        seat: 0,
        targetTile: target,
        useTiles: [p1, p2],
      };
      const passAction: Action = { type: 'pass', seat: 0 };

      const view = makePlayerView({
        phase: 'awaiting_claim',
        ownHand: [p1, p2, orphan, tileKindToId(10, 0)],
        lastDiscard: { seat: 1, tile: target },
        legalActions: [passAction, pengAction],
      });

      const ai = new BasicAIPlayer(mockEval);
      expect(ai.chooseAction(view)).toBe(pengAction);
    });

    it('chooses pass when peng worsens or fails to reduce shanten', () => {
      const p1 = tileKindToId(2, 0); // 3m
      const p2 = tileKindToId(2, 1); // 3m
      const target = tileKindToId(2, 2); // 3m

      const mockEval = createMockHuEvaluator((_hand, melds) => {
        if (melds.length === 0) {
          return { shanten: 0, ukeireKinds: [5] }; // Already tenpai!
        }
        return { shanten: 1, ukeireKinds: [5] }; // Peng breaks sequence -> shanten worsens!
      });

      const pengAction: Action = {
        type: 'peng',
        seat: 0,
        targetTile: target,
        useTiles: [p1, p2],
      };
      const passAction: Action = { type: 'pass', seat: 0 };

      const view = makePlayerView({
        phase: 'awaiting_claim',
        ownHand: [p1, p2, tileKindToId(0, 0), tileKindToId(1, 0)],
        lastDiscard: { seat: 1, tile: target },
        legalActions: [pengAction, passAction],
      });

      const ai = new BasicAIPlayer(mockEval);
      expect(ai.chooseAction(view)).toBe(passAction);
    });

    it('rejects peng that results in a dead tenpai wait (0 remaining copies)', () => {
      const p1 = tileKindToId(2, 0);
      const p2 = tileKindToId(2, 1);
      const target = tileKindToId(2, 2);
      const deadWaitKind = 15;

      const mockEval = createMockHuEvaluator((_hand, melds) => {
        if (melds.length === 0) {
          return { shanten: 1, ukeireKinds: [2, 3] };
        }
        return { shanten: 0, ukeireKinds: [deadWaitKind] };
      });

      const pengAction: Action = {
        type: 'peng',
        seat: 0,
        targetTile: target,
        useTiles: [p1, p2],
      };
      const passAction: Action = { type: 'pass', seat: 0 };

      const players: [PlayerPublicView, PlayerPublicView, PlayerPublicView, PlayerPublicView] = [
        makeEmptyPlayerView(0, [p1, p2, tileKindToId(14, 0), tileKindToId(29, 0)]),
        makeEmptyPlayerView(1, null, [], [
          tileKindToId(deadWaitKind, 0),
          tileKindToId(deadWaitKind, 1),
          tileKindToId(deadWaitKind, 2),
          tileKindToId(deadWaitKind, 3),
        ]),
        makeEmptyPlayerView(2, null),
        makeEmptyPlayerView(3, null),
      ];

      const view = makePlayerView({
        phase: 'awaiting_claim',
        players,
        lastDiscard: { seat: 1, tile: target },
        legalActions: [pengAction, passAction],
      });

      const ai = new BasicAIPlayer(mockEval);
      expect(ai.chooseAction(view)).toBe(passAction);
    });

    it('accepts concealed_kong / added_kong / exposed_kong when shanten does not worsen, and rejects when it worsens', () => {
      const k0 = tileKindToId(27, 0);
      const k1 = tileKindToId(27, 1);
      const k2 = tileKindToId(27, 2);
      const k3 = tileKindToId(27, 3);
      const junk = tileKindToId(31, 0);

      // Case 1: concealed_kong preserves shanten 0
      const evalKeep = createMockHuEvaluator(() => ({ shanten: 0, ukeireKinds: [5] }));
      const concealedKong: Action = { type: 'concealed_kong', seat: 0, tiles: [k0, k1, k2, k3] };
      const discardJunk: Action = { type: 'discard', seat: 0, tile: junk };

      const viewConcealed = makePlayerView({
        phase: 'playing_turn',
        ownHand: [k0, k1, k2, k3, junk],
        legalActions: [discardJunk, concealedKong],
      });
      const aiKeep = new BasicAIPlayer(evalKeep);
      expect(aiKeep.chooseAction(viewConcealed)).toBe(concealedKong);

      // Case 2: concealed_kong worsens shanten (0 -> 1), AI chooses discard instead
      const evalWorsen = createMockHuEvaluator((_hand, melds) => ({
        shanten: melds.length > 0 ? 1 : 0,
        ukeireKinds: [5],
      }));
      const aiWorsen = new BasicAIPlayer(evalWorsen);
      expect(aiWorsen.chooseAction(viewConcealed)).toBe(discardJunk);

      // Case 3: exposed_kong preserves shanten
      const exposedKong: Action = {
        type: 'exposed_kong',
        seat: 0,
        targetTile: k3,
        useTiles: [k0, k1, k2],
      };
      const viewExposed = makePlayerView({
        phase: 'awaiting_claim',
        ownHand: [k0, k1, k2, junk],
        lastDiscard: { seat: 2, tile: k3 },
        legalActions: [{ type: 'pass', seat: 0 }, exposedKong],
      });
      expect(aiKeep.chooseAction(viewExposed)).toBe(exposedKong);
      expect(aiWorsen.chooseAction(viewExposed)).toEqual({ type: 'pass', seat: 0 });

      // Case 4: added_kong preserves shanten
      const addedKong: Action = { type: 'added_kong', seat: 0, tile: k3 };
      const playersWithPeng: [PlayerPublicView, PlayerPublicView, PlayerPublicView, PlayerPublicView] = [
        makeEmptyPlayerView(0, [k3, junk], [
          {
            type: 'peng',
            tiles: [k0, k1, k2],
            tileCount: 3,
            claimedTile: k2,
            fromSeat: 2,
            isConcealed: false,
          },
        ]),
        makeEmptyPlayerView(1, null),
        makeEmptyPlayerView(2, null),
        makeEmptyPlayerView(3, null),
      ];
      const viewAdded = makePlayerView({
        phase: 'playing_turn',
        players: playersWithPeng,
        legalActions: [discardJunk, addedKong],
      });
      expect(evaluateMeldDecision(viewAdded, addedKong, evalKeep).accept).toBe(true);
      expect(aiKeep.chooseAction(viewAdded)).toBe(addedKong);

      // Case 5: added_kong worsens shanten -> rejected, discards junk instead
      const evalAddedWorsen = createMockHuEvaluator((hand) => ({
        shanten: hand.includes(k3) ? 0 : 1,
        ukeireKinds: [5],
      }));
      const aiAddedWorsen = new BasicAIPlayer(evalAddedWorsen);
      expect(evaluateMeldDecision(viewAdded, addedKong, evalAddedWorsen).accept).toBe(false);
      expect(aiAddedWorsen.chooseAction(viewAdded)).toBe(discardJunk);
    });

    it('accepts chi when shanten improves and passes when it does not', () => {
      const c1 = tileKindToId(0, 0); // 1m
      const c2 = tileKindToId(1, 0); // 2m
      const target = tileKindToId(2, 0); // 3m
      const orphan = tileKindToId(30, 0); // North

      const chiAction: Action = {
        type: 'chi',
        seat: 0,
        targetTile: target,
        useTiles: [c1, c2],
      };
      const passAction: Action = { type: 'pass', seat: 0 };

      const evalImprove = createMockHuEvaluator((hand, melds) => {
        if (melds.length === 0) return { shanten: 1, ukeireKinds: [2] };
        return { shanten: hand.includes(orphan) ? 1 : 0, ukeireKinds: [11] };
      });
      const evalNoImprove = createMockHuEvaluator(() => ({ shanten: 1, ukeireKinds: [5] }));

      const view = makePlayerView({
        phase: 'awaiting_claim',
        config: createRuleConfig('henan_plain', { allowChi: true }),
        ownHand: [c1, c2, orphan, tileKindToId(10, 0)],
        lastDiscard: { seat: 3, tile: target },
        legalActions: [passAction, chiAction],
      });

      expect(new BasicAIPlayer(evalImprove).chooseAction(view)).toBe(chiAction);
      expect(new BasicAIPlayer(evalNoImprove).chooseAction(view)).toBe(passAction);
    });

    it('rejects peng when only non-discardable hun tiles would remain in hand', () => {
      const hunKind = 27; // East wind
      const hun1 = tileKindToId(hunKind, 0);
      const hun2 = tileKindToId(hunKind, 1);
      const p1 = tileKindToId(2, 0);
      const p2 = tileKindToId(2, 1);
      const target = tileKindToId(2, 2);

      // Even if computeShanten would return -1 for a pair of hun tiles if called without discarding,
      // AI must recognize no discardable tile remains after peng and choose 'pass'.
      const mockEval = createMockHuEvaluator((_hand, melds) => ({
        shanten: melds.length > 0 ? -1 : 0,
        ukeireKinds: [5],
      }));

      const pengAction: Action = {
        type: 'peng',
        seat: 0,
        targetTile: target,
        useTiles: [p1, p2],
      };
      const passAction: Action = { type: 'pass', seat: 0 };

      const view = makePlayerView({
        phase: 'awaiting_claim',
        config: createRuleConfig('henan_hun', { enableHun: true, allowDiscardHun: false }),
        hunKind,
        ownHand: [p1, p2, hun1, hun2],
        lastDiscard: { seat: 1, tile: target },
        legalActions: [pengAction, passAction],
      });

      const decision = evaluateMeldDecision(view, pengAction, mockEval);
      expect(decision.accept).toBe(false);
      expect(new BasicAIPlayer(mockEval).chooseAction(view)).toBe(passAction);
    });
  });
});
