import { describe, expect, it } from 'vitest';
import {
  MCR_CASUAL_PRESET,
  MCR_STANDARD_PRESET,
  MahjongError,
  createSeededRng,
  tileIdToKind,
  tileKindToId,
  type Action,
  type DiscardTenpaiHint,
  type PlayerPublicView,
  type PlayerView,
  type SeatIndex,
  type TileId,
  type TileKind,
  type Wind,
} from '../../src/core';
import { StandardHuEvaluator } from '../../src/algo';
import {
  McrAIPlayer,
  analyzeMcrHandPlan,
  evaluateMcrDiscardCandidates,
  shouldMcrMeld,
} from '../../src/ai';

function makePlayer(
  seat: SeatIndex,
  wind: Wind,
  hand: readonly TileId[] | null = null,
  melds: PlayerPublicView['melds'] = [],
  discards: readonly TileId[] = [],
): PlayerPublicView {
  return {
    seat,
    wind,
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

function makeMcrView(
  overrides: Partial<PlayerView> & {
    ownHand?: readonly TileId[] | null;
    ownMelds?: PlayerPublicView['melds'];
    seatWind?: Wind;
  } = {},
): PlayerView {
  const viewerSeat = overrides.viewerSeat ?? 0;
  const ownHand = overrides.ownHand !== undefined ? overrides.ownHand : [];
  const ownMelds = overrides.ownMelds ?? [];
  const defaultWinds: [Wind, Wind, Wind, Wind] = ['east', 'south', 'west', 'north'];
  if (overrides.seatWind) {
    defaultWinds[viewerSeat] = overrides.seatWind;
  }

  const players: [PlayerPublicView, PlayerPublicView, PlayerPublicView, PlayerPublicView] = [
    makePlayer(0, defaultWinds[0], viewerSeat === 0 ? ownHand : null, viewerSeat === 0 ? ownMelds : []),
    makePlayer(1, defaultWinds[1], viewerSeat === 1 ? ownHand : null, viewerSeat === 1 ? ownMelds : []),
    makePlayer(2, defaultWinds[2], viewerSeat === 2 ? ownHand : null, viewerSeat === 2 ? ownMelds : []),
    makePlayer(3, defaultWinds[3], viewerSeat === 3 ? ownHand : null, viewerSeat === 3 ? ownMelds : []),
  ];

  return {
    viewerSeat,
    godMode: false,
    roundIndex: 1,
    config: MCR_STANDARD_PRESET,
    phase: 'playing_turn',
    dealerSeat: 0,
    prevalentWind: 'east',
    turnSeat: viewerSeat,
    remainingWallCount: 60,
    hunIndicator: null,
    hunKind: null,
    players: overrides.players ?? players,
    lastDiscard: null,
    pendingAddedKong: null,
    legalActions: [],
    discardTenpaiHints: [],
    currentTenpaiWaits: [],
    settlement: null,
    ...overrides,
  };
}

/** 辅助：按牌种列表构造不重复 TileId 数组 */
function tilesFromKinds(kinds: readonly TileKind[]): TileId[] {
  const usedCopy = new Map<TileKind, number>();
  return kinds.map((kind) => {
    const copy = usedCopy.get(kind) ?? 0;
    usedCopy.set(kind, copy + 1);
    return tileKindToId(kind, copy);
  });
}

describe('McrAIPlayer', () => {
  const huEvaluator = new StandardHuEvaluator();
  const ai = new McrAIPlayer(huEvaluator);

  describe('basic contract & 100% legal action invariants', () => {
    it('always returns 0 for chooseXiaPao', () => {
      const view = makeMcrView({ phase: 'xiapao' });
      expect(ai.chooseXiaPao(view)).toBe(0);
    });

    it('throws MahjongError("INVALID_ACTION") when legalActions is empty', () => {
      const view = makeMcrView({ legalActions: [] });
      expect(() => ai.chooseAction(view)).toThrowError(MahjongError);
      try {
        ai.chooseAction(view);
      } catch (err) {
        expect((err as MahjongError).code).toBe('INVALID_ACTION');
      }
    });

    it('returns the exact single legalAction when only one option exists', () => {
      const passOnly: Action = { type: 'pass', seat: 0 };
      const view = makeMcrView({ phase: 'awaiting_claim', legalActions: [passOnly] });
      expect(ai.chooseAction(view)).toBe(passOnly);
    });

    it('always returns an action strictly inside view.legalActions across randomized hands and phases', () => {
      const rng = createSeededRng(20260417);
      const configs = [MCR_STANDARD_PRESET, MCR_CASUAL_PRESET];

      for (const config of configs) {
        for (let trial = 0; trial < 40; trial++) {
          // 构造随机 14 张标准牌
          const pool: TileId[] = [];
          for (let id = 0; id < 136; id++) pool.push(id);
          for (let i = pool.length - 1; i > 0; i--) {
            const j = rng.nextInt(i + 1);
            const tmp = pool[i];
            pool[i] = pool[j];
            pool[j] = tmp;
          }
          const hand14 = pool.slice(0, 14);
          const discardActions: Action[] = hand14.map((tile) => ({
            type: 'discard',
            seat: 0,
            tile,
          }));

          const turnView = makeMcrView({
            config,
            phase: 'playing_turn',
            ownHand: hand14,
            legalActions: discardActions,
          });
          const chosenTurn = ai.chooseAction(turnView);
          expect(turnView.legalActions).toContain(chosenTurn);

          // 构造随机 awaiting_claim 动作列表
          const hand13 = hand14.slice(0, 13);
          const target = pool[14];
          const claimActions: Action[] = [
            { type: 'pass', seat: 0 },
            { type: 'peng', seat: 0, targetTile: target, useTiles: [hand13[0], hand13[1]] },
            { type: 'chi', seat: 0, targetTile: target, useTiles: [hand13[2], hand13[3]] },
          ];
          const claimView = makeMcrView({
            config,
            phase: 'awaiting_claim',
            ownHand: hand13,
            lastDiscard: { seat: 3, tile: target },
            legalActions: claimActions,
          });
          const chosenClaim = ai.chooseAction(claimView);
          expect(claimView.legalActions).toContain(chosenClaim);
        }
      }
    });
  });

  describe('win priority (hu)', () => {
    it('always chooses hu when present in playing_turn, awaiting_claim, and awaiting_rob_kong', () => {
      const huAction: Action = { type: 'hu', seat: 0 };

      const selfDrawView = makeMcrView({
        phase: 'playing_turn',
        ownHand: tilesFromKinds([0, 1, 2, 3, 4, 5, 6, 7, 8, 31, 31, 31, 32, 32]),
        legalActions: [
          { type: 'discard', seat: 0, tile: tileKindToId(0, 0) },
          huAction,
        ],
      });
      expect(ai.chooseAction(selfDrawView)).toBe(huAction);

      const claimView = makeMcrView({
        phase: 'awaiting_claim',
        ownHand: tilesFromKinds([0, 1, 2, 3, 4, 5, 6, 7, 8, 31, 31, 31, 32]),
        lastDiscard: { seat: 1, tile: tileKindToId(32, 1) },
        legalActions: [{ type: 'pass', seat: 0 }, huAction],
      });
      expect(ai.chooseAction(claimView)).toBe(huAction);

      const robKongView = makeMcrView({
        phase: 'awaiting_rob_kong',
        legalActions: [{ type: 'pass', seat: 0 }, huAction],
      });
      expect(ai.chooseAction(robKongView)).toBe(huAction);
    });
  });

  describe('discardTenpaiHints priority (qualifying waits × fan)', () => {
    it('selects the qualifying discard with highest remainingCount × maxFan and ignores non-qualifying waits', () => {
      const discardLowFan = tileKindToId(0, 0); // 1m -> 达标 8 番 × 4 张 = 32
      const discardHighFan = tileKindToId(8, 0); // 9m -> 达标 24 番 × 3 张 = 72
      const discardUnqualified = tileKindToId(29, 0); // 西 -> 未达标 4 番 × 4 张 (meetsMinFan: false)

      const hand = tilesFromKinds([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 29]);
      const legalActions: Action[] = [
        { type: 'discard', seat: 0, tile: discardLowFan },
        { type: 'discard', seat: 0, tile: discardHighFan },
        { type: 'discard', seat: 0, tile: discardUnqualified },
      ];

      const hints: DiscardTenpaiHint[] = [
        {
          discardTile: discardUnqualified,
          totalRemaining: 8,
          waits: [
            {
              tileKind: 13,
              remainingCount: 4,
              meetsMinFan: false,
              selfDrawFan: 4,
              discardWinFan: 2,
              selfDrawMeetsMinFan: false,
              discardWinMeetsMinFan: false,
            },
            {
              tileKind: 14,
              remainingCount: 4,
              meetsMinFan: false,
              selfDrawFan: 4,
              discardWinFan: 2,
              selfDrawMeetsMinFan: false,
              discardWinMeetsMinFan: false,
            },
          ],
        },
        {
          discardTile: discardLowFan,
          totalRemaining: 4,
          waits: [
            {
              tileKind: 15,
              remainingCount: 4,
              meetsMinFan: true,
              selfDrawFan: 8,
              discardWinFan: 8,
              selfDrawMeetsMinFan: true,
              discardWinMeetsMinFan: true,
            },
          ],
        },
        {
          discardTile: discardHighFan,
          totalRemaining: 3,
          waits: [
            {
              tileKind: 16,
              remainingCount: 3,
              meetsMinFan: true,
              selfDrawFan: 24,
              discardWinFan: 24,
              selfDrawMeetsMinFan: true,
              discardWinMeetsMinFan: true,
            },
          ],
        },
      ];

      const view = makeMcrView({
        config: MCR_STANDARD_PRESET,
        phase: 'playing_turn',
        ownHand: hand,
        legalActions,
        discardTenpaiHints: hints,
      });

      const chosen = ai.chooseAction(view);
      expect(chosen).toEqual({ type: 'discard', seat: 0, tile: discardHighFan });
    });
  });

  describe('8-fan concealed restraint vs decisive melding', () => {
    it('passes on ordinary non-value-honor peng and chi when concealed without clear high-fan path in 8-fan mode', () => {
      // 散乱三花色门清手牌，没有明显清一色/混一色/碰碰和/役牌路径
      // 2m, 2m, 4m, 5m, 1t, 2t, 6t, 7t, 3p, 5p, 8p, 9p, 29(西风客风)
      const hand = tilesFromKinds([1, 1, 3, 4, 9, 10, 14, 15, 20, 22, 25, 26, 29]);
      const pengTarget = tileKindToId(1, 2); // 2m (普通数牌碰)
      const chiTarget = tileKindToId(2, 0); // 3m (与 4m,5m 吃)

      const pengAction: Action = {
        type: 'peng',
        seat: 0,
        targetTile: pengTarget,
        useTiles: [hand[0], hand[1]],
      };
      const passAction: Action = { type: 'pass', seat: 0 };

      const pengView = makeMcrView({
        config: MCR_STANDARD_PRESET,
        phase: 'awaiting_claim',
        ownHand: hand,
        lastDiscard: { seat: 1, tile: pengTarget },
        legalActions: [passAction, pengAction],
      });
      expect(ai.chooseAction(pengView)).toBe(passAction);

      const chiAction: Action = {
        type: 'chi',
        seat: 0,
        targetTile: chiTarget,
        useTiles: [hand[2], hand[3]],
      };
      const chiView = makeMcrView({
        config: MCR_STANDARD_PRESET,
        phase: 'awaiting_claim',
        ownHand: hand,
        lastDiscard: { seat: 3, tile: chiTarget },
        legalActions: [passAction, chiAction],
      });
      expect(ai.chooseAction(chiView)).toBe(passAction);
    });

    it('decisively pengs dragon, prevalent wind, or seat wind in 8-fan mode', () => {
      // 手牌含中对子(31,31)、东风对子(27,27, 圈风+门风) 与散搭
      const hand = tilesFromKinds([31, 31, 27, 27, 1, 2, 3, 12, 13, 14, 21, 22, 29]);
      const passAction: Action = { type: 'pass', seat: 0 };

      // 1. 碰红中 (箭刻 2 番)
      const zhongTarget = tileKindToId(31, 2);
      const pengZhong: Action = {
        type: 'peng',
        seat: 0,
        targetTile: zhongTarget,
        useTiles: [hand[0], hand[1]],
      };
      const zhongView = makeMcrView({
        config: MCR_STANDARD_PRESET,
        phase: 'awaiting_claim',
        prevalentWind: 'east',
        seatWind: 'south',
        ownHand: hand,
        lastDiscard: { seat: 1, tile: zhongTarget },
        legalActions: [passAction, pengZhong],
      });
      expect(ai.chooseAction(zhongView)).toBe(pengZhong);

      // 2. 碰东风 (圈风 2 番)
      const eastTarget = tileKindToId(27, 2);
      const pengEast: Action = {
        type: 'peng',
        seat: 0,
        targetTile: eastTarget,
        useTiles: [hand[2], hand[3]],
      };
      const eastView = makeMcrView({
        config: MCR_STANDARD_PRESET,
        phase: 'awaiting_claim',
        prevalentWind: 'east',
        seatWind: 'south',
        ownHand: hand,
        lastDiscard: { seat: 2, tile: eastTarget },
        legalActions: [passAction, pengEast],
      });
      expect(ai.chooseAction(eastView)).toBe(pengEast);
    });

    it('decisively chis dominant suit in a full flush hand and picks best chi among multiple options', () => {
      // 清一色万子手牌 (11 张万 + 2 张杂牌): 1m,2m,3m, 4m,5m, 6m,7m, 7m,8m, 9m,9m + 10(2t), 29(西)
      const hand = tilesFromKinds([0, 1, 2, 3, 4, 5, 6, 6, 7, 8, 8, 10, 29]);
      const target = tileKindToId(5, 1); // 6m
      const passAction: Action = { type: 'pass', seat: 0 };
      // 吃法1: 4m + 5m 吃 6m (组成 456m)
      const chi45: Action = {
        type: 'chi',
        seat: 0,
        targetTile: target,
        useTiles: [hand[3], hand[4]],
      };
      // 吃法2: 7m + 8m 吃 6m (组成 678m)
      const chi78: Action = {
        type: 'chi',
        seat: 0,
        targetTile: target,
        useTiles: [hand[6], hand[8]],
      };

      const view = makeMcrView({
        config: MCR_STANDARD_PRESET,
        phase: 'awaiting_claim',
        ownHand: hand,
        lastDiscard: { seat: 3, tile: target },
        legalActions: [passAction, chi45, chi78],
      });

      const chosen = ai.chooseAction(view);
      expect(chosen.type).toBe('chi');
      expect([chi45, chi78]).toContain(chosen);
    });

    it('accepts ordinary chi/peng in 0-fan mcr_casual mode when shanten improves', () => {
      // 与前面 8 番门清测试相同的散牌手牌，在 0 番教学模式下应果断吃/碰推进向听
      const hand = tilesFromKinds([1, 1, 3, 4, 9, 10, 14, 15, 20, 22, 25, 26, 29]);
      const chiTarget = tileKindToId(2, 0); // 3m
      const chiAction: Action = {
        type: 'chi',
        seat: 0,
        targetTile: chiTarget,
        useTiles: [hand[2], hand[3]],
      };
      const passAction: Action = { type: 'pass', seat: 0 };

      const view = makeMcrView({
        config: MCR_CASUAL_PRESET,
        phase: 'awaiting_claim',
        ownHand: hand,
        lastDiscard: { seat: 3, tile: chiTarget },
        legalActions: [passAction, chiAction],
      });

      expect(ai.chooseAction(view)).toBe(chiAction);
    });
  });

  describe('discard strategy tendencies (flush / seven pairs / value honors)', () => {
    it('discards off-suit tile when pursuing full flush', () => {
      // 12 张万 + 1 张条(5t=13) + 1 张客风(北=30)
      const hand = tilesFromKinds([0, 1, 2, 3, 4, 5, 6, 7, 8, 2, 3, 4, 13, 30]);
      const legalActions: Action[] = hand.map((tile) => ({ type: 'discard', seat: 0, tile }));

      const view = makeMcrView({
        config: MCR_STANDARD_PRESET,
        phase: 'playing_turn',
        ownHand: hand,
        legalActions,
      });

      const plan = analyzeMcrHandPlan(view);
      expect(plan.primaryStrategy).toBe('full_flush');
      expect(plan.dominantSuit).toBe('wan');

      const chosen = ai.chooseAction(view);
      expect(chosen.type).toBe('discard');
      if (chosen.type === 'discard') {
        const kind = tileIdToKind(chosen.tile);
        // 必须打出非万子杂牌（5条或北风），绝不拆万子
        expect(kind === 13 || kind === 30).toBe(true);
      }
    });

    it('preserves pairs and discards isolated single when pursuing seven pairs (>= 5 pairs)', () => {
      // 6 对子 + 2 张孤张 (1m,1m, 4m,4m, 9m,9m, 2t,2t, 7t,7t, 5p,5p, 29(西), 30(北))
      const hand = tilesFromKinds([0, 0, 3, 3, 8, 8, 10, 10, 15, 15, 22, 22, 29, 30]);
      const legalActions: Action[] = hand.map((tile) => ({ type: 'discard', seat: 0, tile }));

      const view = makeMcrView({
        config: MCR_STANDARD_PRESET,
        phase: 'playing_turn',
        ownHand: hand,
        legalActions,
      });

      const plan = analyzeMcrHandPlan(view);
      expect(plan.primaryStrategy).toBe('seven_pairs');
      expect(plan.pairCount).toBe(6);

      const chosen = ai.chooseAction(view);
      expect(chosen.type).toBe('discard');
      if (chosen.type === 'discard') {
        const kind = tileIdToKind(chosen.tile);
        expect(kind === 29 || kind === 30).toBe(true);
      }
    });

    it('keeps value honor pair over isolated guest wind in 8-fan mode', () => {
      // 含红中对子(31,31) 与孤张客风(29 西)
      const hand = tilesFromKinds([1, 2, 3, 5, 6, 7, 10, 11, 12, 19, 20, 31, 31, 29]);
      const legalActions: Action[] = hand.map((tile) => ({ type: 'discard', seat: 0, tile }));

      const view = makeMcrView({
        config: MCR_STANDARD_PRESET,
        phase: 'playing_turn',
        prevalentWind: 'east',
        seatWind: 'east',
        ownHand: hand,
        legalActions,
      });

      const ranked = evaluateMcrDiscardCandidates(view, huEvaluator);
      expect(ranked[0].tileKind).toBe(29);
      const zhongEval = ranked.find((r) => r.tileKind === 31);
      expect(zhongEval).toBeDefined();
      expect(zhongEval!.keepValue).toBeGreaterThan(ranked[0].keepValue);
    });
  });

  describe('self-turn kong decisions', () => {
    it('accepts concealed_kong when it preserves shanten and does not break seven pairs', () => {
      const k0 = tileKindToId(31, 0);
      const k1 = tileKindToId(31, 1);
      const k2 = tileKindToId(31, 2);
      const k3 = tileKindToId(31, 3);
      const hand = [
        k0,
        k1,
        k2,
        k3,
        ...tilesFromKinds([1, 2, 3, 4, 5, 6, 10, 11, 12, 22]),
      ];

      const concealedKong: Action = {
        type: 'concealed_kong',
        seat: 0,
        tiles: [k0, k1, k2, k3],
      };
      const legalActions: Action[] = [
        concealedKong,
        ...hand.map((tile): Action => ({ type: 'discard', seat: 0, tile })),
      ];

      const view = makeMcrView({
        config: MCR_STANDARD_PRESET,
        phase: 'playing_turn',
        ownHand: hand,
        legalActions,
      });

      expect(shouldMcrMeld(view, concealedKong, huEvaluator).accept).toBe(true);
      expect(ai.chooseAction(view)).toBe(concealedKong);
    });

    it('rejects concealed_kong when pursuing seven pairs', () => {
      const k0 = tileKindToId(0, 0);
      const k1 = tileKindToId(0, 1);
      const k2 = tileKindToId(0, 2);
      const k3 = tileKindToId(0, 3);
      // 4张 1m + 4 组其他对子 + 2 张单张 = 6 对（含四归一），绝不可暗杠破七对
      const hand = [
        k0,
        k1,
        k2,
        k3,
        ...tilesFromKinds([3, 3, 8, 8, 12, 12, 20, 20, 29, 30]),
      ];

      const concealedKong: Action = {
        type: 'concealed_kong',
        seat: 0,
        tiles: [k0, k1, k2, k3],
      };
      const legalActions: Action[] = [
        concealedKong,
        ...hand.map((tile): Action => ({ type: 'discard', seat: 0, tile })),
      ];

      const view = makeMcrView({
        config: MCR_STANDARD_PRESET,
        phase: 'playing_turn',
        ownHand: hand,
        legalActions,
      });

      expect(shouldMcrMeld(view, concealedKong, huEvaluator).accept).toBe(false);
      expect(ai.chooseAction(view).type).toBe('discard');
    });
  });
});
