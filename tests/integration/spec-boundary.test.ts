import { describe, expect, it } from 'vitest';
import {
  createRuleConfig,
  type GameState,
  type RuleConfig,
  type SeatIndex,
  type TileId,
} from '../../src/core';
import { createHuEvaluator } from '../../src/algo';
import { HenanRuleSet } from '../../src/rules';
import {
  applyAction,
  buildReplayRecord,
  getLegalActions,
  initRound,
  projectPlayerView,
  ReplayPlayer,
  validateAction,
} from '../../src/engine';

function createRealHenanRuleSet(): HenanRuleSet {
  return new HenanRuleSet(createHuEvaluator());
}

/**
 * Helper to construct a deterministic complete 136- or 108-tile wall without duplicates.
 */
function buildControlledWall(params: {
  totalTiles?: 108 | 136;
  dealerHand: readonly TileId[]; // 14 tiles
  seat1Hand?: readonly TileId[]; // up to 13 tiles
  seat2Hand?: readonly TileId[]; // up to 13 tiles
  seat3Hand?: readonly TileId[]; // up to 13 tiles
  nextDraws?: readonly TileId[]; // placed at wall head (wall[0..])
  tailTiles?: readonly TileId[]; // placed at wall tail (last = hunIndicator if enableHun, else tail draws from right to left)
}): TileId[] {
  const total = params.totalTiles ?? 136;
  const used = new Set<TileId>();
  const register = (tiles: readonly TileId[]) => {
    for (const t of tiles) {
      if (used.has(t)) {
        throw new Error(`Duplicate TileId ${t} in buildControlledWall`);
      }
      used.add(t);
    }
  };

  const dealerHand = params.dealerHand.slice();
  const seat1Hand = (params.seat1Hand ?? []).slice();
  const seat2Hand = (params.seat2Hand ?? []).slice();
  const seat3Hand = (params.seat3Hand ?? []).slice();
  const nextDraws = (params.nextDraws ?? []).slice();
  const tailTiles = (params.tailTiles ?? []).slice();

  register(dealerHand);
  register(seat1Hand);
  register(seat2Hand);
  register(seat3Hand);
  register(nextDraws);
  register(tailTiles);

  if (dealerHand.length !== 14) {
    throw new Error(`dealerHand must have 14 tiles, got ${dealerHand.length}`);
  }

  const remaining: TileId[] = [];
  for (let id = 0; id < total; id++) {
    if (!used.has(id)) remaining.push(id);
  }
  const take = (n: number): TileId[] => {
    const out = remaining.splice(0, n);
    if (out.length < n) throw new Error('Not enough tiles in buildControlledWall');
    return out;
  };

  const full1 = [...seat1Hand, ...take(13 - seat1Hand.length)];
  const full2 = [...seat2Hand, ...take(13 - seat2Hand.length)];
  const full3 = [...seat3Hand, ...take(13 - seat3Hand.length)];

  return [...dealerHand, ...full1, ...full2, ...full3, ...nextDraws, ...remaining, ...tailTiles];
}

function assertZeroSum(state: GameState): void {
  expect(state.phase).toBe('round_over');
  const settlement = state.settlement!;
  const deltaSum = settlement.netDeltas.reduce((a, b) => a + b, 0);
  expect(deltaSum).toBe(0);
  const scoreSum = settlement.cumulativeScores.reduce((a, b) => a + b, 0);
  expect(scoreSum).toBe(0);
}

describe('SPEC §4.8 全部 11 项关键边界用例（真实全栈端到端验证）', () => {
  it('1. 翻混循环边界：九万→一万、北→东、白→中；无风 108 张不翻出风箭', () => {
    const ruleSet = createRealHenanRuleSet();
    const config136 = createRuleConfig('henan_hun', { enableXiaPao: false });

    // 九万 (kind 8 -> tile 32) -> 一万 (kind 0)
    const wWan = buildControlledWall({
      dealerHand: [0, 4, 8, 12, 16, 20, 24, 28, 36, 40, 44, 48, 52, 56],
      tailTiles: [32],
    });
    const sWan = initRound({ roundIndex: 1, seed: 1, config: config136, initialWall: wWan }, ruleSet).state;
    expect(sWan.hunIndicator).toBe(32);
    expect(sWan.hunKind).toBe(0);

    // 北风 (kind 30 -> tile 120) -> 东风 (kind 27)
    const wWind = buildControlledWall({
      dealerHand: [0, 4, 8, 12, 16, 20, 24, 28, 36, 40, 44, 48, 52, 56],
      tailTiles: [120],
    });
    const sWind = initRound({ roundIndex: 1, seed: 2, config: config136, initialWall: wWind }, ruleSet).state;
    expect(sWind.hunIndicator).toBe(120);
    expect(sWind.hunKind).toBe(27);

    // 白板 (kind 33 -> tile 132) -> 红中 (kind 31)
    const wDragon = buildControlledWall({
      dealerHand: [0, 4, 8, 12, 16, 20, 24, 28, 36, 40, 44, 48, 52, 56],
      tailTiles: [132],
    });
    const sDragon = initRound({ roundIndex: 1, seed: 3, config: config136, initialWall: wDragon }, ruleSet).state;
    expect(sDragon.hunIndicator).toBe(132);
    expect(sDragon.hunKind).toBe(31);

    // 无风 108 张开启混儿模式：50 个随机种子绝不会翻出风箭 (kind >= 27)
    const noWindHunConfig = createRuleConfig('henan_nowind', {
      enableHun: true,
      enableXiaPao: false,
    });
    for (let seed = 1; seed <= 50; seed++) {
      const s = initRound({ roundIndex: 1, seed, config: noWindHunConfig }, ruleSet).state;
      expect(s.hunIndicator).not.toBeNull();
      expect(s.hunIndicator!).toBeLessThan(108);
      expect(s.hunKind!).toBeLessThanOrEqual(26);
    }
  });

  it('2. 混儿牌拦截：禁打混、禁碰混、禁杠混、禁杠混儿本身', () => {
    const ruleSet = createRealHenanRuleSet();
    const config = createRuleConfig('henan_hun', {
      enableXiaPao: false,
      winMode: 'allow_discard',
    });

    // Tail = 0 (一万) -> hunKind = 1 (二万: TileIds 4, 5, 6, 7)
    // Seat 0 holds [4, 5, 6, 7] (all 4 hun) + non-hun tiles (non-winning)
    // Wait: if seat 0 holds 4 hun and enableFourHunWin=true, seat 0 can hu, which is fine;
    // we also test seat 1 holding 3 hun [4, 5, 6] when seat 0 discards hun or non-hun,
    // and seat 0 holding 4 hun cannot concealed_kong them!
    const wall = buildControlledWall({
      dealerHand: [4, 5, 6, 8, 12, 20, 28, 36, 44, 52, 60, 72, 84, 96],
      seat1Hand: [7, 9, 13, 21, 29, 37, 45, 53, 61, 73, 85, 97, 108],
      seat2Hand: [14, 18, 22, 26, 30, 34, 38, 42, 46, 50, 54, 58, 62],
      seat3Hand: [15, 19, 23, 27, 31, 35, 39, 43, 47, 51, 55, 59, 63],
      tailTiles: [0],
    });
    let state = initRound({ roundIndex: 1, seed: 10, config, initialWall: wall }, ruleSet).state;
    expect(state.hunKind).toBe(1);

    // Seat 0 cannot discard hun tiles [4, 5, 6]
    const seat0Legal = getLegalActions(state, 0, ruleSet);
    const discardTiles = seat0Legal
      .filter((a): a is Extract<typeof a, { type: 'discard' }> => a.type === 'discard')
      .map((a) => a.tile);
    expect(discardTiles).not.toContain(4);
    expect(discardTiles).not.toContain(5);
    expect(discardTiles).not.toContain(6);
    expect(() => validateAction(state, { type: 'discard', seat: 0, tile: 4 }, ruleSet)).toThrowError(
      expect.objectContaining({ code: 'ILLEGAL_DISCARD_HUN' }),
    );

    // Test 4-hun concealed kong forbidden (force seat 0 to hold all 4 hun [4,5,6,7])
    const wall4Hun = buildControlledWall({
      dealerHand: [4, 5, 6, 7, 12, 20, 28, 36, 44, 52, 60, 72, 84, 96],
      tailTiles: [0],
    });
    const state4Hun = initRound({ roundIndex: 1, seed: 11, config, initialWall: wall4Hun }, ruleSet).state;
    expect(getLegalActions(state4Hun, 0, ruleSet).some((a) => a.type === 'concealed_kong')).toBe(
      false,
    );
    expect(() =>
      validateAction(
        state4Hun,
        { type: 'concealed_kong', seat: 0, tiles: [4, 5, 6, 7] },
        ruleSet,
      ),
    ).toThrowError(expect.objectContaining({ code: 'ILLEGAL_MELD_WITH_HUN' }));

    // Test peng/exposed_kong with hun forbidden when discarding non-hun or trying to meld with hun:
    // Seat 0 discards tile 8 (kind 2 = 3wan), Seat 1 holds hun tile 7 and 3wan tiles [9, 10].
    state = applyAction(state, { type: 'discard', seat: 0, tile: 8 }, ruleSet).state;
    expect(state.phase).toBe('playing_turn');
    expect(() =>
      validateAction(
        {
          ...state,
          phase: 'awaiting_claim',
          pendingClaim: {
            kind: 'discard_claim',
            sourceSeat: 0,
            targetTile: 8,
            eligibleActions: {},
            submitted: {},
          },
        },
        { type: 'peng', seat: 1, targetTile: 8, useTiles: [7, 9] },
        ruleSet,
      ),
    ).toThrowError(expect.objectContaining({ code: 'ILLEGAL_MELD_WITH_HUN' }));

    // Also verify exposed_kong using hun tile [4,5,6] + target 7 is rejected with ILLEGAL_MELD_WITH_HUN
    expect(() =>
      validateAction(
        {
          ...state4Hun,
          phase: 'awaiting_claim',
          pendingClaim: {
            kind: 'discard_claim',
            sourceSeat: 1,
            targetTile: 7,
            eligibleActions: {},
            submitted: {},
          },
        },
        { type: 'exposed_kong', seat: 0, targetTile: 7, useTiles: [4, 5, 6] },
        ruleSet,
      ),
    ).toThrowError(expect.objectContaining({ code: 'ILLEGAL_MELD_WITH_HUN' }));
  });

  it('3. 天胡与四混儿必胡（含庄家起手四混儿同时触发天胡×2与四混×2且不触发硬胡×2）', () => {
    const ruleSet = createRealHenanRuleSet();
    const config = createRuleConfig('henan_hun', { enableXiaPao: false });

    // 3a: 庄家起手天胡（无混，123万 456万 789万 123条 + 99条将），tail=120(北)->hun=东(27)
    const tianHuWall = buildControlledWall({
      dealerHand: [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 68, 69],
      tailTiles: [120],
    });
    const sTian = initRound({ roundIndex: 1, seed: 20, config, initialWall: tianHuWall }, ruleSet).state;
    expect(getLegalActions(sTian, 0, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    const resTian = applyAction(sTian, { type: 'hu', seat: 0 }, ruleSet).state;
    assertZeroSum(resTian);
    const tianCodes = resTian.settlement!.winners[0].multipliers.map((m) => m.code);
    expect(tianCodes).toContain('tian_hu');
    expect(tianCodes).toContain('hard_hu');
    expect(resTian.settlement!.winners[0].totalMultiplier).toBe(4);

    // 3b: 行牌中闲家摸到第 4 张混儿（其余 10 张完全不成牌型），触发四混儿必胡 ×2
    // hun = 二万 (4,5,6,7); seat 1 starts with [4,5,6] + 10 disjoint singles; draws 7 on first draw
    const midFourHunWall = buildControlledWall({
      dealerHand: [8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60],
      seat1Hand: [4, 5, 6, 10, 22, 34, 46, 58, 70, 82, 94, 106, 118],
      seat2Hand: [13, 25, 37, 49, 61, 73, 85, 97, 109, 113, 117, 121, 125],
      seat3Hand: [14, 26, 38, 50, 62, 74, 86, 98, 110, 114, 122, 126, 130],
      nextDraws: [7],
      tailTiles: [0],
    });
    let sMid = initRound({ roundIndex: 1, seed: 21, config, initialWall: midFourHunWall }, ruleSet).state;
    sMid = applyAction(sMid, { type: 'discard', seat: 0, tile: 8 }, ruleSet).state;
    // Seat 1 has drawn 7 -> now holds 4 hun
    expect(sMid.turnSeat).toBe(1);
    expect(getLegalActions(sMid, 1, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    sMid = applyAction(sMid, { type: 'hu', seat: 1 }, ruleSet).state;
    assertZeroSum(sMid);
    const midCodes = sMid.settlement!.winners[0].multipliers.map((m) => m.code);
    expect(midCodes).toEqual(['four_hun']);
    expect(sMid.settlement!.winners[0].totalMultiplier).toBe(2);

    // 3c: 庄家起手 4 张混儿（其余 10 张完全不成牌型，绝非七对）：
    // 同时触发天胡×2 与 四混儿×2 (totalMultiplier=4)，且绝不触发硬胡×2！
    const dealerFourHunWall = buildControlledWall({
      dealerHand: [4, 5, 6, 7, 10, 22, 34, 46, 58, 70, 82, 94, 106, 118],
      tailTiles: [0],
    });
    const sDealer4 = initRound(
      { roundIndex: 1, seed: 22, config, initialWall: dealerFourHunWall },
      ruleSet,
    ).state;
    expect(getLegalActions(sDealer4, 0, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    const resDealer4 = applyAction(sDealer4, { type: 'hu', seat: 0 }, ruleSet).state;
    assertZeroSum(resDealer4);
    const dealer4Codes = resDealer4.settlement!.winners[0].multipliers.map((m) => m.code);
    expect(dealer4Codes).toContain('tian_hu');
    expect(dealer4Codes).toContain('four_hun');
    expect(dealer4Codes).not.toContain('hard_hu');
    expect(resDealer4.settlement!.winners[0].totalMultiplier).toBe(4);
  });

  it('4. 硬胡边界：enableHun=true 且 0 混触发 ×2；纯素 enableHun=false 绝不触发硬胡 ×2', () => {
    const ruleSet = createRealHenanRuleSet();
    // Standard flat-hu hand for seat 1 after drawing tile 70 (9条):
    // 123万(0,4,8) 456万(12,16,20) 789万(24,28,32) 123条(36,40,44) 99条(68,70)
    const wall = buildControlledWall({
      dealerHand: [1, 13, 25, 37, 49, 61, 73, 85, 97, 109, 113, 117, 121, 125],
      seat1Hand: [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 68],
      nextDraws: [70],
      tailTiles: [120], // hun = 东(27), 0 hun in seat 1 hand
    });

    // enableHun=true -> hard_hu ×2
    const hunCfg = createRuleConfig('henan_hun', { enableXiaPao: false });
    let sHun = initRound({ roundIndex: 1, seed: 30, config: hunCfg, initialWall: wall }, ruleSet).state;
    sHun = applyAction(sHun, { type: 'discard', seat: 0, tile: 125 }, ruleSet).state;
    sHun = applyAction(sHun, { type: 'hu', seat: 1 }, ruleSet).state;
    assertZeroSum(sHun);
    expect(sHun.settlement!.winners[0].multipliers.map((m) => m.code)).toEqual(['hard_hu']);
    expect(sHun.settlement!.winners[0].totalMultiplier).toBe(2);

    // enableHun=false (纯素推倒胡) -> NO hard_hu!
    const plainCfg = createRuleConfig('henan_plain', { enableXiaPao: false });
    let sPlain = initRound({ roundIndex: 1, seed: 30, config: plainCfg, initialWall: wall }, ruleSet).state;
    sPlain = applyAction(sPlain, { type: 'discard', seat: 0, tile: 125 }, ruleSet).state;
    sPlain = applyAction(sPlain, { type: 'hu', seat: 1 }, ruleSet).state;
    assertZeroSum(sPlain);
    expect(sPlain.settlement!.winners[0].multipliers).toEqual([]);
    expect(sPlain.settlement!.winners[0].totalMultiplier).toBe(1);
  });

  it('5. 抢杠胡边界：self_draw_only 模式下补杠仍可抢杠；点杠/暗杠不可抢；补杠作废且包赔三家', () => {
    const ruleSet = createRealHenanRuleSet();
    const config = createRuleConfig('henan_hun', {
      winMode: 'self_draw_only',
      allowRobbingKong: true,
      enableXiaPao: true,
      enableHun: false,
    });

    // Seat 0 discards 8 (3万). Seat 1 has [9, 10] (3万) to peng, plus 113 (unrelated) to discard.
    // Seat 2 is tenpai waiting on 3万 (kind 2): [0,4, 12,16,20, 24,28,32, 36,40,44, 68,69] -> waits 1万/3万!
    // Wait: Seat 2 waits on 2万/3万? [0,4] is 1万,2万 -> waits 3万 (kind 2)!
    // Seat 1 draws 11 (4th 3万) from head, declares added_kong on 11 -> Seat 2 robs kong!
    const wall = buildControlledWall({
      dealerHand: [8, 124, 128, 132, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108],
      seat1Hand: [9, 10, 113, 73, 77, 81, 85, 89, 93, 97, 101, 105, 109],
      seat2Hand: [0, 4, 12, 16, 20, 24, 28, 32, 36, 40, 44, 68, 69],
      seat3Hand: [74, 78, 82, 86, 90, 94, 98, 102, 106, 110, 114, 118, 122],
      nextDraws: [125, 129, 11], // seat 2 draws 125, seat 3 draws 129, seat 1 draws 11 (4th 3万)
    });

    let state = initRound({ roundIndex: 1, seed: 40, config, initialWall: wall }, ruleSet).state;
    // Select xiapao: [1, 2, 3, 0]
    state = applyAction(state, { type: 'select_xiapao', seat: 0, pao: 1 }, ruleSet).state;
    state = applyAction(state, { type: 'select_xiapao', seat: 1, pao: 2 }, ruleSet).state;
    state = applyAction(state, { type: 'select_xiapao', seat: 2, pao: 3 }, ruleSet).state;
    state = applyAction(state, { type: 'select_xiapao', seat: 3, pao: 0 }, ruleSet).state;

    // Seat 0 discards 8 -> Seat 1 pengs
    state = applyAction(state, { type: 'discard', seat: 0, tile: 8 }, ruleSet).state;
    state = applyAction(
      state,
      { type: 'peng', seat: 1, targetTile: 8, useTiles: [9, 10] },
      ruleSet,
    ).state;
    // Seat 1 discards 113
    state = applyAction(state, { type: 'discard', seat: 1, tile: 113 }, ruleSet).state;
    // Seat 2 draws 125 & discards 125
    state = applyAction(state, { type: 'discard', seat: 2, tile: 125 }, ruleSet).state;
    // Seat 3 draws 129 & discards 129
    state = applyAction(state, { type: 'discard', seat: 3, tile: 129 }, ruleSet).state;
    // Seat 0 draws from wall & discards 124 (not 3万)
    state = applyAction(state, { type: 'discard', seat: 0, tile: 124 }, ruleSet).state;
    // Wait: let's check whose turn it is and what Seat 1 drew!
    // After seat 1 discarded 113: seat 2 drew nextDraws[0]=125, seat 3 drew nextDraws[1]=129, seat 0 drew nextDraws[2]=11!
    // Oops! Seat 0 drew nextDraws[2], so Seat 1 should get nextDraws[3]! Let's verify concealed_kong / exposed_kong too and test with Seat 1 drawing 11.
    expect(state.turnSeat).toBe(1);

    // Let's rebuild with 4th 3万 at nextDraws[3] so Seat 1 draws 11 cleanly:
    const wall2 = buildControlledWall({
      dealerHand: [8, 124, 128, 132, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108],
      seat1Hand: [9, 10, 113, 73, 77, 81, 85, 89, 93, 97, 101, 105, 109],
      seat2Hand: [0, 4, 12, 16, 20, 24, 28, 32, 36, 40, 44, 68, 69],
      seat3Hand: [74, 78, 82, 86, 90, 94, 98, 102, 106, 110, 114, 118, 122],
      nextDraws: [125, 129, 133, 11],
    });
    let s = initRound({ roundIndex: 1, seed: 41, config, initialWall: wall2 }, ruleSet).state;
    s = applyAction(s, { type: 'select_xiapao', seat: 0, pao: 1 }, ruleSet).state;
    s = applyAction(s, { type: 'select_xiapao', seat: 1, pao: 2 }, ruleSet).state;
    s = applyAction(s, { type: 'select_xiapao', seat: 2, pao: 3 }, ruleSet).state;
    s = applyAction(s, { type: 'select_xiapao', seat: 3, pao: 0 }, ruleSet).state;

    s = applyAction(s, { type: 'discard', seat: 0, tile: 8 }, ruleSet).state;
    s = applyAction(s, { type: 'peng', seat: 1, targetTile: 8, useTiles: [9, 10] }, ruleSet).state;
    s = applyAction(s, { type: 'discard', seat: 1, tile: 113 }, ruleSet).state;
    s = applyAction(s, { type: 'discard', seat: 2, tile: 125 }, ruleSet).state;
    s = applyAction(s, { type: 'discard', seat: 3, tile: 129 }, ruleSet).state;
    s = applyAction(s, { type: 'discard', seat: 0, tile: 133 }, ruleSet).state;

    // Now Seat 1 has drawn 11 and declares added_kong!
    expect(s.turnSeat).toBe(1);
    expect(s.players[1].hand).toContain(11);
    const robWindow = applyAction(s, { type: 'added_kong', seat: 1, tile: 11 }, ruleSet).state;
    expect(robWindow.phase).toBe('awaiting_rob_kong');
    expect(getLegalActions(robWindow, 2, ruleSet).map((a) => a.type)).toEqual(['hu', 'pass']);

    // Seat 2 robs kong!
    const robbed = applyAction(robWindow, { type: 'hu', seat: 2 }, ruleSet);
    expect(robbed.events.some((e) => e.type === 'added_kong_resolved' && e.robbed === true)).toBe(
      true,
    );
    const end = robbed.state;
    assertZeroSum(end);
    expect(end.settlement!.winType).toBe('robbing_kong');
    expect(end.settlement!.loserSeat).toBe(1);
    // Added kong was invalidated -> 0 kongRecords!
    expect(end.settlement!.kongRecords).toHaveLength(0);
    // 包赔三家公式：cardScore = 3 * 1 = 3, paoScore = (3+1) + (3+2) + (3+0) = 12 -> total = 15
    expect(end.settlement!.netDeltas).toEqual([0, -15, 15, 0]);

    // Verify exposed_kong & concealed_kong CANNOT be robbed even when Seat 2 waits on kind 2 (3万):
    const wallExposed = buildControlledWall({
      dealerHand: [8, 124, 128, 132, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108],
      seat1Hand: [9, 10, 11, 73, 77, 81, 85, 89, 93, 97, 101, 105, 109],
      seat2Hand: [0, 4, 12, 16, 20, 24, 28, 32, 36, 40, 44, 68, 69],
    });
    let sExp = initRound(
      { roundIndex: 1, seed: 42, config: { ...config, enableXiaPao: false }, initialWall: wallExposed },
      ruleSet,
    ).state;
    sExp = applyAction(sExp, { type: 'discard', seat: 0, tile: 8 }, ruleSet).state;
    // Only Seat 1 gets exposed_kong/peng (Seat 2 cannot hu on discard in self_draw_only)
    sExp = applyAction(
      sExp,
      { type: 'exposed_kong', seat: 1, targetTile: 8, useTiles: [9, 10, 11] },
      ruleSet,
    ).state;
    // Immediately draws tail tile and enters playing_turn (never awaiting_rob_kong!)
    expect(sExp.phase).toBe('playing_turn');
    expect(sExp.turnSeat).toBe(1);
    expect(sExp.kongRecords).toHaveLength(1);

    // Concealed kong also cannot be robbed even in allow_discard mode
    const wallConcealed = buildControlledWall({
      dealerHand: [8, 9, 10, 11, 124, 72, 76, 80, 84, 88, 92, 96, 100, 104],
      seat2Hand: [0, 4, 12, 16, 20, 24, 28, 32, 36, 40, 44, 68, 69],
    });
    const sConc = initRound(
      {
        roundIndex: 1,
        seed: 43,
        config: createRuleConfig('henan_plain', { enableXiaPao: false }),
        initialWall: wallConcealed,
      },
      ruleSet,
    ).state;
    const afterConc = applyAction(
      sConc,
      { type: 'concealed_kong', seat: 0, tiles: [8, 9, 10, 11] },
      ruleSet,
    ).state;
    expect(afterConc.phase).toBe('playing_turn');
    expect(afterConc.turnSeat).toBe(0);
    expect(afterConc.kongRecords).toHaveLength(1);
  });

  it('6. 一炮多响与截胡：allowMultiWin=true 全部结算且最近胡家坐庄；allowMultiWin=false 逆时针截胡', () => {
    const ruleSet = createRealHenanRuleSet();
    // Seat 0 discards 8 (3万). Both Seat 2 and Seat 3 wait on 3万!
    const wall = buildControlledWall({
      dealerHand: [8, 124, 128, 132, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108],
      seat1Hand: [125, 129, 133, 73, 77, 81, 85, 89, 93, 97, 101, 105, 109],
      seat2Hand: [0, 4, 12, 16, 20, 24, 28, 32, 36, 40, 44, 68, 69],
      seat3Hand: [1, 5, 13, 17, 21, 25, 29, 33, 37, 41, 45, 70, 71],
    });

    // 6a: allowMultiWin = true
    const multiCfg = createRuleConfig('henan_plain', {
      enableXiaPao: false,
      allowMultiWin: true,
    });
    let sMulti = initRound({ roundIndex: 1, seed: 50, config: multiCfg, initialWall: wall }, ruleSet).state;
    sMulti = applyAction(sMulti, { type: 'discard', seat: 0, tile: 8 }, ruleSet).state;
    expect(sMulti.phase).toBe('awaiting_claim');
    sMulti = applyAction(sMulti, { type: 'hu', seat: 3 }, ruleSet).state;
    expect(sMulti.phase).toBe('awaiting_claim');
    sMulti = applyAction(sMulti, { type: 'hu', seat: 2 }, ruleSet).state;
    assertZeroSum(sMulti);
    expect(sMulti.settlement!.winners.map((w) => w.seat)).toEqual([2, 3]);
    expect(sMulti.settlement!.netDeltas).toEqual([-2, 0, 1, 1]);
    // Closest CCW from loser 0 is Seat 2
    expect(sMulti.settlement!.nextDealerSeat).toBe(2);

    // 6b: allowMultiWin = false -> Seat 2 cuts off Seat 3!
    const singleCfg = createRuleConfig('henan_plain', {
      enableXiaPao: false,
      allowMultiWin: false,
    });
    let sSingle = initRound(
      { roundIndex: 1, seed: 51, config: singleCfg, initialWall: wall },
      ruleSet,
    ).state;
    sSingle = applyAction(sSingle, { type: 'discard', seat: 0, tile: 8 }, ruleSet).state;
    sSingle = applyAction(sSingle, { type: 'hu', seat: 3 }, ruleSet).state;
    expect(sSingle.phase).toBe('awaiting_claim'); // waiting for closer seat 2
    sSingle = applyAction(sSingle, { type: 'hu', seat: 2 }, ruleSet).state;
    assertZeroSum(sSingle);
    expect(sSingle.settlement!.winners.map((w) => w.seat)).toEqual([2]);
    expect(sSingle.settlement!.netDeltas).toEqual([-1, 0, 1, 0]);
    expect(sSingle.settlement!.nextDealerSeat).toBe(2);
  });

  it('7. 过水状态重置：弃胡后同圈他人点炮不可胡但可自摸；摸牌或碰出牌后解除过水', () => {
    const ruleSet = createRealHenanRuleSet();
    const config = createRuleConfig('henan_plain', {
      enableXiaPao: false,
      enablePassRestriction: true,
    });

    // Seat 2 waits on 3万 (kind 2) AND has pair of 9筒 (kind 26) & pair of 东风 (kind 27)
    // Seat 2 hand (13): 1万(0), 2万(4), 456万(12,16,20), 789万(24,28,32), 123条(36,40,44), 99筒(104,105) -> waits 3万!
    // Wait: let's also give Seat 2 a 4筒 pair for peng test:
    // Seat 2 hand (13): 12万(0,4) + 123条(36,40,44) + 456条(48,52,56) + 44筒(84,85) + 999筒(104,105,106) -> waits 3万!
    // Wait: Seat 0 discards 8 (3万) -> Seat 2 passes hu!
    // Seat 1 discards 9 (3万) -> Seat 2 CANNOT hu (cannotHu=true)!
    // Then Seat 2 draws 10 (3万) -> drawing resets cannotHu AND Seat 2 CAN self-draw hu!
    const wall = buildControlledWall({
      dealerHand: [8, 124, 128, 132, 72, 76, 80, 88, 92, 96, 100, 112, 116, 120],
      seat1Hand: [9, 86, 125, 129, 133, 73, 77, 81, 89, 93, 97, 101, 113],
      seat2Hand: [0, 4, 36, 40, 44, 48, 52, 56, 84, 85, 104, 105, 106],
      seat3Hand: [11, 126, 130, 134, 74, 78, 82, 90, 94, 98, 102, 114, 118],
      nextDraws: [127, 10], // seat 1 draws 127, seat 2 draws 10 (3万)
    });

    let state = initRound({ roundIndex: 1, seed: 60, config, initialWall: wall }, ruleSet).state;

    // Seat 0 discards 8 (3万) -> Seat 2 can hu, chooses pass
    state = applyAction(state, { type: 'discard', seat: 0, tile: 8 }, ruleSet).state;
    expect(getLegalActions(state, 2, ruleSet).map((a) => a.type)).toEqual(['hu', 'pass']);
    state = applyAction(state, { type: 'pass', seat: 2 }, ruleSet).state;
    expect(state.players[2].passState.cannotHu).toBe(true);

    // Branch A: Seat 1 discards 9 (3万) -> Seat 2 CANNOT hu! Turn advances to Seat 2 who draws 10 (3万) -> resets cannotHu & can self-draw hu!
    const branchA = applyAction(state, { type: 'discard', seat: 1, tile: 9 }, ruleSet).state;
    expect(branchA.phase).toBe('playing_turn');
    expect(branchA.turnSeat).toBe(2);
    expect(branchA.players[2].passState.cannotHu).toBe(false);
    expect(getLegalActions(branchA, 2, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    const wonSelfDraw = applyAction(branchA, { type: 'hu', seat: 2 }, ruleSet).state;
    assertZeroSum(wonSelfDraw);

    // Branch B: Seat 1 discards 86 (4筒) -> Seat 2 can peng 86 while cannotHu=true, then discards 106 -> cannotHu resets!
    // Then Seat 3 discards 11 (3万) -> Seat 2 CAN hu!
    const after86 = applyAction(state, { type: 'discard', seat: 1, tile: 86 }, ruleSet).state;
    expect(after86.phase).toBe('awaiting_claim');
    expect(getLegalActions(after86, 2, ruleSet).map((a) => a.type)).toEqual(['peng', 'pass']);
    const afterPeng = applyAction(
      after86,
      { type: 'peng', seat: 2, targetTile: 86, useTiles: [84, 85] },
      ruleSet,
    ).state;
    expect(afterPeng.players[2].passState.cannotHu).toBe(true);
    // Note: if seat 2 discards 106 (9筒), seat 2 still has [0,4,36,40,44,48,52,56,104,105] -> waiting on 3万!
    const afterDiscard106 = applyAction(
      afterPeng,
      { type: 'discard', seat: 2, tile: 106 },
      ruleSet,
    ).state;
    expect(afterDiscard106.players[2].passState.cannotHu).toBe(false);
    // Seat 3 drew nextDraws[1]=10? Wait: let's check Seat 3 discarding 11 (3万)
    expect(afterDiscard106.turnSeat).toBe(3);
    const after11 = applyAction(
      afterDiscard106,
      { type: 'discard', seat: 3, tile: 11 },
      ruleSet,
    ).state;
    expect(after11.phase).toBe('awaiting_claim');
    expect(getLegalActions(after11, 2, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    const wonDiscardAfterReset = applyAction(after11, { type: 'hu', seat: 2 }, ruleSet).state;
    assertZeroSum(wonDiscardAfterReset);

    // Also verify PASS_RESTRICTED error directly when attempting hu while cannotHu=true
    const restrictedWindow = {
      ...state,
      phase: 'awaiting_claim' as const,
      pendingClaim: {
        kind: 'discard_claim' as const,
        sourceSeat: 1 as const,
        targetTile: 9,
        eligibleActions: { 2: [{ type: 'pass' as const, seat: 2 as const }] },
        submitted: {},
      },
    };
    expect(() => validateAction(restrictedWindow, { type: 'hu', seat: 2 }, ruleSet)).toThrowError(
      expect.objectContaining({ code: 'PASS_RESTRICTED' }),
    );
  });

  it('8. 牌墙耗尽边界：0 张禁杠；最后 1 张打出后无人点炮立即流局；keepKongOnDraw 控制杠分且下跑不结算、庄家连庄', () => {
    const ruleSet = createRealHenanRuleSet();

    // Build wall, start with dealer holding a concealed_kong [8,9,10,11],
    // play until wall.length === 0, verify 0-tile kong forbidden, and verify draw settlement!
    const wall = buildControlledWall({
      totalTiles: 108,
      dealerHand: [8, 9, 10, 11, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48],
    });

    const playToWallEmpty = (keepKongOnDraw: boolean): GameState => {
      const cfg: RuleConfig = createRuleConfig('henan_nowind', {
        enableXiaPao: true,
        keepKongOnDraw,
        winMode: 'allow_discard',
      });
      let state = initRound(
        { roundIndex: 1, seed: 70, config: cfg, dealerSeat: 2, initialWall: wall },
        ruleSet,
      ).state;
      // Select non-zero xiapao to ensure xiapao is NOT settled on draw
      state = applyAction(state, { type: 'select_xiapao', seat: 0, pao: 3 }, ruleSet).state;
      state = applyAction(state, { type: 'select_xiapao', seat: 1, pao: 2 }, ruleSet).state;
      state = applyAction(state, { type: 'select_xiapao', seat: 2, pao: 3 }, ruleSet).state;
      state = applyAction(state, { type: 'select_xiapao', seat: 3, pao: 1 }, ruleSet).state;

      // Dealer (seat 2) declares concealed kong right away (+6 for seat 2, -2 each for others)
      state = applyAction(
        state,
        { type: 'concealed_kong', seat: 2, tiles: [8, 9, 10, 11] },
        ruleSet,
      ).state;

      let checkedZeroWall = false;
      let guard = 0;
      while (state.phase !== 'round_over') {
        guard += 1;
        if (guard > 300) throw new Error('Wall exhaustion loop exceeded bound');

        if (state.phase === 'awaiting_claim' || state.phase === 'awaiting_rob_kong') {
          for (let offset = 1; offset <= 3; offset++) {
            const seat = ((state.pendingClaim!.sourceSeat + offset) % 4) as SeatIndex;
            const legal = getLegalActions(state, seat, ruleSet);
            if (legal.length > 0) {
              if (state.wall.length === 0) {
                expect(legal.some((a) => a.type === 'exposed_kong')).toBe(false);
              }
              state = applyAction(state, { type: 'pass', seat }, ruleSet).state;
              break;
            }
          }
          continue;
        }

        const seat = state.turnSeat;
        const legal = getLegalActions(state, seat, ruleSet);
        if (state.wall.length === 0) {
          checkedZeroWall = true;
          expect(legal.some((a) => a.type === 'concealed_kong')).toBe(false);
          expect(legal.some((a) => a.type === 'added_kong')).toBe(false);
        }
        // Discard a tile (avoiding hu so we force wall-empty draw)
        const discard = legal.find((a) => a.type === 'discard')!;
        state = applyAction(state, discard, ruleSet).state;
      }

      expect(checkedZeroWall).toBe(true);
      return state;
    };

    const drawKeep = playToWallEmpty(true);
    assertZeroSum(drawKeep);
    expect(drawKeep.settlement!.outcome).toBe('draw');
    expect(drawKeep.settlement!.kongKept).toBe(true);
    // Dealer (seat 2) keeps concealed kong +6 (-2 each to others); no xiapao settled!
    expect(drawKeep.settlement!.netDeltas).toEqual([-2, -2, 6, -2]);
    expect(drawKeep.settlement!.nextDealerSeat).toBe(2); // dealer stays dealer

    const drawVoid = playToWallEmpty(false);
    assertZeroSum(drawVoid);
    expect(drawVoid.settlement!.outcome).toBe('draw');
    expect(drawVoid.settlement!.kongKept).toBe(false);
    expect(drawVoid.settlement!.kongRecords).toEqual([]);
    expect(drawVoid.settlement!.netDeltas).toEqual([0, 0, 0, 0]);
    expect(drawVoid.settlement!.nextDealerSeat).toBe(2);

    // Explicit EMPTY_WALL_KONG_FORBIDDEN check when wall.length === 0
    const cfg = createRuleConfig('henan_nowind', { enableXiaPao: false });
    const zeroWallBase = initRound({ roundIndex: 1, seed: 71, config: cfg }, ruleSet).state;
    const forcedZeroWall: GameState = {
      ...zeroWallBase,
      wall: [],
      players: [
        {
          ...zeroWallBase.players[0],
          hand: [0, 1, 2, 3, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48],
        },
        zeroWallBase.players[1],
        zeroWallBase.players[2],
        zeroWallBase.players[3],
      ],
    };
    expect(() =>
      validateAction(
        forcedZeroWall,
        { type: 'concealed_kong', seat: 0, tiles: [0, 1, 2, 3] },
        ruleSet,
      ),
    ).toThrowError(expect.objectContaining({ code: 'EMPTY_WALL_KONG_FORBIDDEN' }));
  });

  it('9. 听牌剩余张数真实性：扣自己手牌/副露/公开弃牌/他家明牌副露/混儿指示牌；绝不扣除他家暗杠与暗手牌', () => {
    const ruleSet = createRealHenanRuleSet();
    const config = createRuleConfig('henan_hun', { enableXiaPao: false });

    // Seat 0 holds 14 tiles: 2万(4), 3万(8), 456万(12,16,20), 789万(24,28,32), 123条(36,40,44), 55筒(88,89), + discardable 北风(120).
    // Discarding 北风(120) enters tenpai waiting on 一万(kind 0) and 四万(kind 3)!
    // Put:
    // - Seat 1 has concealed_kong of 四万 [13, 14, 15, ...] -> wait: Seat 0 already holds 12 (四万), so put concealed_kong of 9条 [68,69,70,71] OR give Seat 0 78筒 instead so Seat 0 waits on 一万(kind 0) and 四万(kind 3) with 0 copies in Seat 0's hand!
    // Wait: better: Seat 0 holds 23万(4,8) + 789万(24,28,32) + 123条(36,40,44) + 456条(48,52,56) + 55筒(88,89) + 北(120).
    // Discarding 120 -> waits on 一万(kind 0) and 四万(kind 3)!
    // Visibility setup:
    // - 一万 (kind 0):
    //   - Seat 2 has public peng of 一万 [0, 1, 2] -> 3 visible copies!
    //   - Seat 3 discarded 3 (一万) -> 1 visible copy! (actually total 4 visible -> remaining = 0; or only Seat 2 peng [0,1,2] -> remaining = 1!)
    //   Let's put [0, 1, 2] in Seat 2's public peng, and keep 3 in Seat 3's hidden hand!
    //   Because 3 is in Seat 3's hidden hand, Seat 0 MUST see remaining = 1 (NOT 0!).
    // - 四万 (kind 3):
    //   - Seat 1 has concealed_kong of 四万 [12, 13, 14, 15] (4 concealed copies!).
    //   Because it's Seat 1's concealed kong, Seat 0 MUST see remaining = 4 (NOT 0!).
    // - 混儿指示牌: 东风 (108) -> hunKind = 南风 (28) (does not affect 一万/四万).
    const baseState = initRound({ roundIndex: 1, seed: 80, config }, ruleSet).state;
    const customState: GameState = {
      ...baseState,
      hunIndicator: 108,
      hunKind: 28,
      players: [
        {
          ...baseState.players[0],
          hand: [4, 8, 24, 28, 32, 36, 40, 44, 48, 52, 56, 88, 89, 120],
          melds: [],
          discards: [],
        },
        {
          ...baseState.players[1],
          hand: [60, 64, 68, 72, 76, 80, 84, 92, 96, 100],
          melds: [
            {
              type: 'concealed_kong',
              tiles: [12, 13, 14, 15],
              isConcealed: true,
            },
          ],
          discards: [],
        },
        {
          ...baseState.players[2],
          hand: [61, 65, 69, 73, 77, 81, 85, 93, 97, 101],
          melds: [
            {
              type: 'peng',
              tiles: [0, 1, 2],
              claimedTile: 0,
              fromSeat: 0,
              isConcealed: false,
            },
          ],
          discards: [],
        },
        {
          ...baseState.players[3],
          hand: [3, 62, 66, 70, 74, 78, 82, 86, 94, 98, 102, 116, 117],
          melds: [],
          discards: [],
        },
      ],
    };

    const viewNormal = projectPlayerView(customState, 0, { ruleSet, godMode: false });
    // Anti-cheat: opponent hands & concealed kongs must be hidden
    expect(viewNormal.players[1].hand).toBeNull();
    expect(viewNormal.players[1].melds[0].tiles).toBeNull();
    expect(viewNormal.players[2].hand).toBeNull();
    expect(viewNormal.players[3].hand).toBeNull();

    const hint = viewNormal.discardTenpaiHints.find((h) => h.discardTile === 120);
    expect(hint).toBeDefined();
    const wait1Wan = hint!.waits.find((w) => w.tileKind === 0);
    const wait4Wan = hint!.waits.find((w) => w.tileKind === 3);
    expect(wait1Wan?.remainingCount).toBe(1); // 4 - 3 (Seat 2 public peng); Seat 3's hidden tile 3 NOT deducted
    expect(wait4Wan?.remainingCount).toBe(4); // Seat 1's concealed_kong [12,13,14,15] NOT deducted!

    // Even after discarding 120, currentTenpaiWaits on 13 tiles matches the exact same truthful counts
    const afterDiscard = applyAction(
      customState,
      { type: 'discard', seat: 0, tile: 120 },
      ruleSet,
    ).state;
    const view13 = projectPlayerView(afterDiscard, 0, { ruleSet, godMode: false });
    expect(view13.currentTenpaiWaits.find((w) => w.tileKind === 0)?.remainingCount).toBe(1);
    expect(view13.currentTenpaiWaits.find((w) => w.tileKind === 3)?.remainingCount).toBe(4);
  });

  it('10. 碰后开杠：碰牌后未出牌前可发起暗杠/补杠；补杠检查抢杠胡；补牌胡牌按杠上开花计', () => {
    const ruleSet = createRealHenanRuleSet();
    const config = createRuleConfig('henan_hun', {
      enableXiaPao: false,
      enableHun: false,
      winMode: 'allow_discard',
    });

    // Case 10a: Seat 1 pengs 2万 (4) with [5,6], already holds 4x 3万 [8,9,10,11] ->
    // immediately after peng (before discarding), declares concealed_kong [8,9,10,11],
    // draws tail tile 69 (9条) completing hand (peng 2万 + concealed_kong 3万 + 123条 + 456条 + 99条) -> gang_kai ×2!
    const wall10a = buildControlledWall({
      dealerHand: [4, 124, 128, 132, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108],
      seat1Hand: [5, 6, 8, 9, 10, 11, 36, 40, 44, 48, 52, 56, 68],
      seat2Hand: [13, 25, 37, 49, 61, 73, 85, 97, 109, 113, 117, 121, 125],
      seat3Hand: [14, 26, 38, 50, 62, 74, 86, 98, 110, 114, 118, 122, 126],
      tailTiles: [69],
    });
    let s10a = initRound({ roundIndex: 1, seed: 90, config, initialWall: wall10a }, ruleSet).state;
    s10a = applyAction(s10a, { type: 'discard', seat: 0, tile: 4 }, ruleSet).state;
    s10a = applyAction(
      s10a,
      { type: 'peng', seat: 1, targetTile: 4, useTiles: [5, 6] },
      ruleSet,
    ).state;
    expect(s10a.phase).toBe('playing_turn');
    expect(s10a.turnSeat).toBe(1);
    expect(s10a.turnContext.isAfterPeng).toBe(true);

    const legalAfterPeng = getLegalActions(s10a, 1, ruleSet);
    expect(legalAfterPeng.some((a) => a.type === 'concealed_kong')).toBe(true);

    s10a = applyAction(
      s10a,
      { type: 'concealed_kong', seat: 1, tiles: [8, 9, 10, 11] },
      ruleSet,
    ).state;
    expect(s10a.turnContext.isAfterKongDraw).toBe(true);
    expect(s10a.turnContext.lastDrawnTile).toBe(69);
    expect(getLegalActions(s10a, 1, ruleSet).some((a) => a.type === 'hu')).toBe(true);

    s10a = applyAction(s10a, { type: 'hu', seat: 1 }, ruleSet).state;
    assertZeroSum(s10a);
    expect(s10a.settlement!.winners[0].multipliers.map((m) => m.code)).toContain('gang_kai');
    expect(s10a.settlement!.winners[0].totalMultiplier).toBe(2);

    // Case 10b: Seat 1 already has a peng meld of 3万 [8,9,10] and holds 11 (4th 3万);
    // Seat 1 pengs 2万 (4) with [5,6] -> before discarding, Seat 1 can added_kong 11 -> triggers awaiting_rob_kong for Seat 2!
    const base10b = initRound({ roundIndex: 1, seed: 91, config }, ruleSet).state;
    const s10bInit: GameState = {
      ...base10b,
      players: [
        {
          ...base10b.players[0],
          hand: [4, 124, 128, 132, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108],
        },
        {
          ...base10b.players[1],
          hand: [5, 6, 11, 36, 40, 44, 48, 52, 56, 68],
          melds: [
            {
              type: 'peng',
              tiles: [8, 9, 10],
              claimedTile: 8,
              fromSeat: 0,
              isConcealed: false,
            },
          ],
        },
        {
          ...base10b.players[2],
          hand: [0, 7, 12, 16, 20, 24, 28, 32, 37, 41, 45, 70, 71], // waits 2万/3万! (0,7 = 1万,2万 -> waits 3万!)
        },
        base10b.players[3],
      ],
    };

    let s10b = applyAction(s10bInit, { type: 'discard', seat: 0, tile: 4 }, ruleSet).state;
    s10b = applyAction(
      s10b,
      { type: 'peng', seat: 1, targetTile: 4, useTiles: [5, 6] },
      ruleSet,
    ).state;
    expect(getLegalActions(s10b, 1, ruleSet).some((a) => a.type === 'added_kong' && a.tile === 11)).toBe(
      true,
    );
    s10b = applyAction(s10b, { type: 'added_kong', seat: 1, tile: 11 }, ruleSet).state;
    expect(s10b.phase).toBe('awaiting_rob_kong');
    expect(getLegalActions(s10b, 2, ruleSet).map((a) => a.type)).toEqual(['hu', 'pass']);
    s10b = applyAction(s10b, { type: 'hu', seat: 2 }, ruleSet).state;
    assertZeroSum(s10b);
    expect(s10b.settlement!.winType).toBe('robbing_kong');
  });

  it('11. 零和校验与回放一致性：各类组合下净盈亏严格零和，ReplayPlayer 100% 还原', () => {
    const ruleSet = createRealHenanRuleSet();
    const config = createRuleConfig('henan_hun', {
      enableXiaPao: true,
      dealerExtraBase: 1,
      baseScore: 2,
    });

    const wall = buildControlledWall({
      dealerHand: [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 68, 69],
      tailTiles: [120],
    });
    const init = initRound({ roundIndex: 1, seed: 99, config, initialWall: wall }, ruleSet);
    let state = init.state;
    const events = [...init.events];

    const step = (action: Parameters<typeof applyAction>[1]) => {
      const res = applyAction(state, action, ruleSet);
      state = res.state;
      events.push(...res.events);
    };

    step({ type: 'select_xiapao', seat: 0, pao: 3 });
    step({ type: 'select_xiapao', seat: 1, pao: 1 });
    step({ type: 'select_xiapao', seat: 2, pao: 2 });
    step({ type: 'select_xiapao', seat: 3, pao: 0 });
    step({ type: 'hu', seat: 0 });

    assertZeroSum(state);

    const record = buildReplayRecord({
      roundId: 'boundary-11',
      roundIndex: 1,
      seed: 99,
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
      events,
      settlement: state.settlement!,
    });

    const replay = new ReplayPlayer(record, ruleSet);
    replay.jumpToStep(replay.totalSteps);
    const replayView = replay.getView(0, true);
    expect(replayView.settlement).toEqual(state.settlement);
    expect(replayView.players.map((p) => p.score)).toEqual(
      state.settlement!.cumulativeScores,
    );
  });
});
