import { describe, expect, it } from 'vitest';
import {
  createRuleConfig,
  FULL_TILE_COUNT,
  STANDARD_TILE_COUNT,
  tileIdToKind,
  tileKindToId,
  type GameEvent,
  type GameState,
  type SeatIndex,
  type TileId,
  type Wind,
} from '../../src/core';
import { createMcrHuEvaluator } from '../../src/algo';
import { McrRuleSet } from '../../src/rules';
import {
  applyAction,
  getLegalActions,
  initRound,
  projectPlayerView,
  validateAction,
} from '../../src/engine';
import { LocalGameSession } from '../../src/session';

/**
 * Helper to create a TileId from (kind, copyIndex).
 * wan: 0..8, tiao: 9..17, tong: 18..26, winds(E,S,W,N): 27..30, dragons(Z,F,B): 31..33, flowers: 34..41
 */
const tid = (kind: number, copy = 0): TileId => tileKindToId(kind, copy);

const W = (rank: number, copy = 0): TileId => tid(rank - 1, copy);
const T = (rank: number, copy = 0): TileId => tid(8 + rank, copy);
const B = (rank: number, copy = 0): TileId => tid(17 + rank, copy);
const EAST = (copy = 0): TileId => tid(27, copy);
const SOUTH = (copy = 0): TileId => tid(28, copy);
const WEST = (copy = 0): TileId => tid(29, copy);
const NORTH = (copy = 0): TileId => tid(30, copy);
const ZHONG = (copy = 0): TileId => tid(31, copy);
const FA = (copy = 0): TileId => tid(32, copy);
const BAI = (copy = 0): TileId => tid(33, copy);
const FLOWER = (idx: number): TileId => tid(34 + idx, 0); // 0..7 => TileId 136..143

function createRealMcrRuleSet(): McrRuleSet {
  return new McrRuleSet({ huEvaluator: createMcrHuEvaluator() });
}

/**
 * Build a deterministic 144-tile (with flowers) or 136-tile (no flowers) wall.
 * Wall layout:
 *   [dealerHand(14), seat1Hand(13), seat2Hand(13), seat3Hand(13), headDraws..., middle..., tailDraws...]
 * Note: tail pops from the RIGHT (wall[wall.length - 1] is popped FIRST).
 * So if you pass tailPopOrder: [firstPop, secondPop, ...], we reverse it at the end of the wall.
 */
function buildControlledMcrWall(params: {
  includeFlowers?: boolean;
  dealerHand: readonly TileId[]; // 14 tiles
  seat1Hand?: readonly TileId[]; // up to 13 tiles
  seat2Hand?: readonly TileId[]; // up to 13 tiles
  seat3Hand?: readonly TileId[]; // up to 13 tiles
  headDraws?: readonly TileId[]; // drawn from front: index 0 first
  tailPopOrder?: readonly TileId[]; // popped from back: index 0 first
}): TileId[] {
  const total = (params.includeFlowers ?? true) ? FULL_TILE_COUNT : STANDARD_TILE_COUNT;
  const used = new Set<TileId>();
  const register = (tiles: readonly TileId[]) => {
    for (const t of tiles) {
      if (t < 0 || t >= total) {
        throw new Error(`TileId ${t} out of range for total=${total}`);
      }
      if (used.has(t)) {
        throw new Error(`Duplicate TileId ${t} in buildControlledMcrWall`);
      }
      used.add(t);
    }
  };

  const dealerHand = params.dealerHand.slice();
  const seat1Hand = (params.seat1Hand ?? []).slice();
  const seat2Hand = (params.seat2Hand ?? []).slice();
  const seat3Hand = (params.seat3Hand ?? []).slice();
  const headDraws = (params.headDraws ?? []).slice();
  const tailPopOrder = (params.tailPopOrder ?? []).slice();

  register(dealerHand);
  register(seat1Hand);
  register(seat2Hand);
  register(seat3Hand);
  register(headDraws);
  register(tailPopOrder);

  if (dealerHand.length !== 14) {
    throw new Error(`dealerHand must have 14 tiles, got ${dealerHand.length}`);
  }

  // Fill non-flower tiles first into seats so tests don't accidentally get unwanted flowers
  const nonFlowerRemaining: TileId[] = [];
  const flowerRemaining: TileId[] = [];
  for (let id = 0; id < total; id++) {
    if (!used.has(id)) {
      if (id >= STANDARD_TILE_COUNT) {
        flowerRemaining.push(id);
      } else {
        nonFlowerRemaining.push(id);
      }
    }
  }

  const takeForSeat = (n: number): TileId[] => {
    const out: TileId[] = [];
    while (out.length < n && nonFlowerRemaining.length > 0) {
      out.push(nonFlowerRemaining.shift()!);
    }
    while (out.length < n && flowerRemaining.length > 0) {
      out.push(flowerRemaining.shift()!);
    }
    if (out.length < n) throw new Error('Not enough tiles in buildControlledMcrWall');
    return out;
  };

  const full1 = [...seat1Hand, ...takeForSeat(13 - seat1Hand.length)];
  const full2 = [...seat2Hand, ...takeForSeat(13 - seat2Hand.length)];
  const full3 = [...seat3Hand, ...takeForSeat(13 - seat3Hand.length)];

  const middle = [...nonFlowerRemaining, ...flowerRemaining];
  const tail = tailPopOrder.slice().reverse();

  return [...dealerHand, ...full1, ...full2, ...full3, ...headDraws, ...middle, ...tail];
}

function assertZeroSum(state: GameState): void {
  expect(state.phase).toBe('round_over');
  const settlement = state.settlement!;
  expect(settlement).not.toBeNull();
  const deltaSum = settlement.netDeltas.reduce((a, b) => a + b, 0);
  expect(deltaSum).toBe(0);
  const scoreSum = settlement.cumulativeScores.reduce((a, b) => a + b, 0);
  expect(scoreSum).toBe(0);
}

function getFanNames(state: GameState, winnerIndex = 0): string[] {
  return (state.settlement?.winners[winnerIndex]?.multipliers ?? []).map((m) => m.label);
}

describe('SPEC_V3 §5 全部 11 项国标麻将关键边界用例（真实全栈端到端验证）', () => {
  it('1 & 2. 81 番与五大计番原则（不重复、就高不就低、套算一次）真实引擎结算验证', () => {
    const ruleSet = createRealMcrRuleSet();
    const config = createRuleConfig('mcr_standard', { includeFlowers: false });

    // (A) 不重复：清一色不计无字/缺一门，不求人不计门前清/自摸
    // 123W, 234W, 567W, 789W, 55W (清一色24 + 平和2 + 不求人4 = 30+, 无"无字"/"缺一门"/"门前清"/"自摸")
    const wallQing = buildControlledMcrWall({
      includeFlowers: false,
      dealerHand: [
        W(1, 0), W(2, 0), W(3, 0),
        W(2, 1), W(3, 1), W(4, 0),
        W(5, 0), W(6, 0), W(7, 0),
        W(7, 1), W(8, 0), W(9, 0),
        W(5, 1), W(5, 2),
      ],
    });
    let state = initRound({ roundIndex: 1, seed: 101, config, initialWall: wallQing }, ruleSet).state;
    state = applyAction(state, { type: 'hu', seat: 0 }, ruleSet).state;
    assertZeroSum(state);
    const qingFans = getFanNames(state);
    expect(qingFans).toContain('清一色');
    expect(qingFans).not.toContain('无字');
    expect(qingFans).not.toContain('缺一门');
    expect(qingFans).toContain('不求人');
    expect(qingFans).not.toContain('门前清');
    expect(qingFans).not.toContain('自摸');

    // (B) 就高不就低：112233W + 778899W + 55W
    // 既可拆为七对(24) + 清一色(24) = 48，也可拆为一色双龙会(64)；应择优取一色双龙会(64)
    const wallHigh = buildControlledMcrWall({
      includeFlowers: false,
      dealerHand: [
        W(1, 0), W(1, 1), W(2, 0), W(2, 1), W(3, 0), W(3, 1),
        W(7, 0), W(7, 1), W(8, 0), W(8, 1), W(9, 0), W(9, 1),
        W(5, 0), W(5, 1),
      ],
    });
    let stateHigh = initRound({ roundIndex: 1, seed: 102, config, initialWall: wallHigh }, ruleSet).state;
    stateHigh = applyAction(stateHigh, { type: 'hu', seat: 0 }, ruleSet).state;
    assertZeroSum(stateHigh);
    const highFans = getFanNames(stateHigh);
    expect(highFans).toContain('一色双龙会');
    expect(stateHigh.settlement!.winners[0].baseFan).toBeGreaterThanOrEqual(64);

    // (C) 套算一次：2组 123W + 1组 123T + 中中中 + 55B -> 仅计 1次一般高 + 1次喜相逢，不得计2次喜相逢
    const wallOnce = buildControlledMcrWall({
      includeFlowers: false,
      dealerHand: [
        W(1, 0), W(2, 0), W(3, 0),
        W(1, 1), W(2, 1), W(3, 1),
        T(1, 0), T(2, 0), T(3, 0),
        ZHONG(0), ZHONG(1), ZHONG(2),
        B(5, 0), B(5, 1),
      ],
    });
    let stateOnce = initRound({ roundIndex: 1, seed: 103, config, initialWall: wallOnce }, ruleSet).state;
    stateOnce = applyAction(stateOnce, { type: 'hu', seat: 0 }, ruleSet).state;
    assertZeroSum(stateOnce);
    const onceMultipliers = stateOnce.settlement!.winners[0].multipliers;
    const xxf = onceMultipliers.find((m) => m.label === '喜相逢');
    const ybg = onceMultipliers.find((m) => m.label === '一般高');
    expect(ybg).toBeDefined();
    expect(ybg?.count ?? 1).toBe(1);
    expect(xxf).toBeDefined();
    expect(xxf?.count ?? 1).toBe(1);
    expect(xxf?.fan).toBe(1);
  });

  it('3. 起胡门槛与花牌隔离：7 番 + 3 花禁胡；8 番 + 3 花按 11 番结算；0 番教学局无番和 8 番', () => {
    const ruleSet = createRealMcrRuleSet();

    // (A) minFan = 8: 构造基本番 = 7 番 + 3 张花牌（总计 10 番）-> 必须禁止胡牌！
    // 手牌（门清自摸）：不求人(4) + 箭刻(2) + 喜相逢(1) = 7 番，外加 3 张花牌
    // 组合：123W, 123T, 567B, 中中中, 88W（有万条筒无缺一门、有字无无字、非断幺、非平和、非全带幺、非五门齐(缺风)、非边坎钓(88W+567B摸5B多面听或双碰)）
    // 注意最后一张摸进的牌设为 W(3,0)（构成 123W 边张？不，若摸 6B 或 2W 则为坎张；若摸 4W/1W？
    // 用 456W, 456T, 234B, 中中中, 99B，最后一张是 B(9,1)？那听 9B 和 中 双碰（非单钓）。
    // 实际上：手牌含 3 花，起手补花后最后一张补进 B(9,1)。
    // 检查番种：不求人(4) + 箭刻(2) + 喜相逢(1) = 7 番！（万条筒齐全，无风->非五门齐，有中->非无字，有9B->非断幺，有刻子->非平和，456不含幺九->非全带幺，双碰听9B/中->非边坎钓）
    const cfgStd = createRuleConfig('mcr_standard');
    const wall7Fan3Flower = buildControlledMcrWall({
      includeFlowers: true,
      dealerHand: [
        W(4, 0), W(5, 0), W(6, 0),
        T(4, 0), T(5, 0), T(6, 0),
        B(2, 0), B(3, 0), B(4, 0),
        ZHONG(0), ZHONG(1),
        FLOWER(0), FLOWER(1), FLOWER(2),
      ],
      tailPopOrder: [B(9, 0), B(9, 1), ZHONG(2)],
    });
    const st7 = initRound({ roundIndex: 1, seed: 201, config: cfgStd, initialWall: wall7Fan3Flower }, ruleSet).state;
    expect(st7.players[0].flowers).toHaveLength(3);
    expect(getLegalActions(st7, 0, ruleSet).some((a) => a.type === 'hu')).toBe(false);
    expect(() => validateAction(st7, { type: 'hu', seat: 0 }, ruleSet)).toThrow();

    // (B) minFan = 8: 构造基本番 = 8 番 + 3 张花牌 -> 允许胡牌并按 11 番结算！
    // 在上面基础上加 1 番（如把 B(9,0), B(9,1) 换成 123W + 789W 老少副(1) + 喜相逢(1) + 箭刻(2) + 不求人(4) = 8 番）：
    // 123W, 789W, 123T, 中中中, 55B（双碰听5B/中，非边坎钓；万条筒齐；无风；有中；非断幺；非平和；非全带幺）
    const wall8Fan3Flower = buildControlledMcrWall({
      includeFlowers: true,
      dealerHand: [
        W(1, 0), W(2, 0), W(3, 0),
        W(7, 0), W(8, 0), W(9, 0),
        T(1, 0), T(2, 0), T(3, 0),
        ZHONG(0), ZHONG(1),
        FLOWER(0), FLOWER(1), FLOWER(2),
      ],
      tailPopOrder: [B(5, 0), B(5, 1), ZHONG(2)],
    });
    let st8 = initRound({ roundIndex: 1, seed: 202, config: cfgStd, initialWall: wall8Fan3Flower }, ruleSet).state;
    expect(st8.players[0].flowers).toHaveLength(3);
    expect(getLegalActions(st8, 0, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    st8 = applyAction(st8, { type: 'hu', seat: 0 }, ruleSet).state;
    assertZeroSum(st8);
    const w8 = st8.settlement!.winners[0];
    expect(w8.baseFan).toBe(8);
    expect(w8.flowerFan).toBe(3);
    expect(w8.totalFan).toBe(11);
    // 自摸：其余 3 家各付 8 + 11 = 19，庄家净得 +57
    expect(st8.settlement!.netDeltas).toEqual([57, -19, -19, -19]);

    // (C) minFan = 0 (mcr_casual): 吃/碰后点炮胡无任何其他番种 -> 计"无番和 (8 番)"
    const cfgCasual = createRuleConfig('mcr_casual', { includeFlowers: false });
    // Seat 1 (南家，门风南，圈风东) 吃一次破门清，然后胡 Seat 0 点炮的 4B（形成 456B 与 345B？用 23B 听 1B/4B 两面听无边坎钓）
    // 组合：Seat 1 吃 123W（明顺），手牌 456T, 23B, 789B（？不要有连六/老少副/喜相逢/一般高/断幺/无字/缺一门/全带幺/五门齐）
    // 精确无番和：吃 234W，暗顺 567T，暗顺 678B，暗刻 888T？不要有暗刻？单暗刻 0 番！
    // 检查：234W(吃) + 567T + 345B + 888T（单暗刻0番）+ 东东(将，有字破无字，无箭牌破五门齐，234W+567T+345B无喜相逢/连六/老少副/一般高/三色三步高(234,345,567不是步高！)，有东破断幺，有刻破平和，明吃破门清，点炮破自摸，23B听1B/4B两面听破边坎钓！）
    // 验证：345B 差 3B/6B，手牌留 45B 听 3B/6B，Seat 0 打 3B 点炮 -> 234W(吃) + 567T + 345B + 888T + 东东 = 0 番 -> 无番和 8 番！
    const wallChicken = buildControlledMcrWall({
      includeFlowers: false,
      dealerHand: [
        W(2, 0), B(3, 0), W(9, 0), W(9, 1), T(9, 0), T(9, 1),
        B(9, 0), B(9, 1), SOUTH(0), SOUTH(1), WEST(0), WEST(1), NORTH(0), NORTH(1),
      ],
      seat1Hand: [
        W(3, 0), W(4, 0),
        T(5, 0), T(6, 0), T(7, 0),
        B(4, 0), B(5, 0),
        T(8, 0), T(8, 1), T(8, 2),
        EAST(0), EAST(1),
        B(1, 0), // discard after chi
      ],
      headDraws: [W(1, 3), T(1, 3), B(1, 3), W(2, 3)],
    });
    let stC = initRound({ roundIndex: 1, seed: 203, config: cfgCasual, initialWall: wallChicken }, ruleSet).state;
    // Seat 0 discards W(2,0); any other claimers pass so Seat 1 chis [W(3,0), W(4,0)]
    stC = applyAction(stC, { type: 'discard', seat: 0, tile: W(2, 0) }, ruleSet).state;
    stC = applyAction(
      stC,
      { type: 'chi', seat: 1, targetTile: W(2, 0), useTiles: [W(3, 0), W(4, 0)] },
      ruleSet,
    ).state;
    while (stC.phase === 'awaiting_claim') {
      const ps = ([0, 1, 2, 3] as SeatIndex[]).find((seat) =>
        getLegalActions(stC, seat, ruleSet).some((a) => a.type === 'pass'),
      )!;
      stC = applyAction(stC, { type: 'pass', seat: ps }, ruleSet).state;
    }
    expect(stC.phase).toBe('playing_turn');
    expect(stC.turnSeat).toBe(1);
    // Seat 1 discards B(1,0)
    stC = applyAction(stC, { type: 'discard', seat: 1, tile: B(1, 0) }, ruleSet).state;
    // Seat 2 & Seat 3 pass/discard so turn returns to Seat 0
    for (let step = 0; step < 20 && !(stC.phase === 'playing_turn' && stC.turnSeat === 0); step++) {
      if (stC.phase === 'awaiting_claim') {
        for (const s of [0, 1, 2, 3] as SeatIndex[]) {
          if (getLegalActions(stC, s, ruleSet).some((a) => a.type === 'pass')) {
            stC = applyAction(stC, { type: 'pass', seat: s }, ruleSet).state;
            break;
          }
        }
      } else {
        const s = stC.turnSeat;
        const disc = getLegalActions(stC, s, ruleSet).find((a) => a.type === 'discard')!;
        stC = applyAction(stC, disc, ruleSet).state;
      }
    }
    expect(stC.phase).toBe('playing_turn');
    expect(stC.turnSeat).toBe(0);
    // Seat 0 discards B(3,0) -> Seat 1 wins with 无番和 (8 番)
    stC = applyAction(stC, { type: 'discard', seat: 0, tile: B(3, 0) }, ruleSet).state;
    expect(getLegalActions(stC, 1, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    stC = applyAction(stC, { type: 'hu', seat: 1 }, ruleSet).state;
    assertZeroSum(stC);
    expect(getFanNames(stC)).toContain('无番和');
    expect(stC.settlement!.winners[0].baseFan).toBe(8);
  });

  it('4. 自动补花与牌墙耗尽边界：起手东→南→西→北连环补花、补花自摸不计杠开、补花最后1张计妙手回春、0张补花流局', () => {
    const ruleSet = createRealMcrRuleSet();
    const cfg = createRuleConfig('mcr_standard');

    // (A) 起手东→南→西→北多花连环补花
    // Seat 0 持 FLOWER(0)，补进 FLOWER(4) 再补进 W(9,0)
    // Seat 1 持 FLOWER(1), FLOWER(2)，补进 T(9,0), B(9,0)
    // Seat 2 无花
    // Seat 3 持 FLOWER(3)，补进 W(8,0)
    const wallInitFlower = buildControlledMcrWall({
      includeFlowers: true,
      dealerHand: [
        FLOWER(0), W(1, 0), W(2, 0), W(3, 0), T(1, 0), T(2, 0), T(3, 0),
        B(1, 0), B(2, 0), B(3, 0), EAST(0), SOUTH(0), WEST(0), NORTH(0),
      ],
      seat1Hand: [
        FLOWER(1), FLOWER(2), W(4, 0), W(5, 0), W(6, 0), T(4, 0), T(5, 0),
        T(6, 0), B(4, 0), B(5, 0), B(6, 0), ZHONG(0), FA(0),
      ],
      seat2Hand: [
        W(1, 1), W(2, 1), W(3, 1), T(1, 1), T(2, 1), T(3, 1),
        B(1, 1), B(2, 1), B(3, 1), EAST(1), SOUTH(1), WEST(1), NORTH(1),
      ],
      seat3Hand: [
        FLOWER(3), W(4, 1), W(5, 1), W(6, 1), T(4, 1), T(5, 1), T(6, 1),
        B(4, 1), B(5, 1), B(6, 1), ZHONG(1), FA(1), BAI(1),
      ],
      tailPopOrder: [FLOWER(4), W(9, 0), T(9, 0), B(9, 0), W(8, 0)],
    });
    const initRes = initRound({ roundIndex: 1, seed: 301, config: cfg, initialWall: wallInitFlower }, ruleSet);
    const flowerEvents = initRes.events.filter((e) => e.type === 'flower_replaced');
    expect(flowerEvents.map((e) => e.seat)).toEqual([0, 0, 1, 1, 3]);
    expect(flowerEvents.every((e) => e.isInitial === true)).toBe(true);
    expect(initRes.state.players[0].flowers).toEqual([FLOWER(0), FLOWER(4)]);
    expect(initRes.state.players[1].flowers).toEqual([FLOWER(1), FLOWER(2)]);
    expect(initRes.state.players[2].flowers).toEqual([]);
    expect(initRes.state.players[3].flowers).toEqual([FLOWER(3)]);
    for (const p of initRes.state.players) {
      expect(p.hand.every((t) => t < STANDARD_TILE_COUNT)).toBe(true);
    }

    // (B) 行牌暗杠后摸花再补花自摸 -> 严禁计"杠上开花"！
    // Seat 0 持有 4张 ZHONG，外加 123W, 456W, 789W, 5W（听5W单钓，清龙16+不求人4+暗杠2+...）
    // 暗杠 ZHONG -> 从牌尾补进 FLOWER(0) -> 自动补花从牌尾补进 W(5,1) -> 自摸胡！
    const wallKongThenFlower = buildControlledMcrWall({
      includeFlowers: true,
      dealerHand: [
        ZHONG(0), ZHONG(1), ZHONG(2), ZHONG(3),
        W(1, 0), W(2, 0), W(3, 0),
        W(4, 0), W(5, 0), W(6, 0),
        W(7, 0), W(8, 0), W(9, 0),
        T(5, 0),
      ],
      tailPopOrder: [FLOWER(0), T(5, 1)],
    });
    let stKF = initRound({ roundIndex: 1, seed: 302, config: cfg, initialWall: wallKongThenFlower }, ruleSet).state;
    stKF = applyAction(
      stKF,
      { type: 'concealed_kong', seat: 0, tiles: [ZHONG(0), ZHONG(1), ZHONG(2), ZHONG(3)] },
      ruleSet,
    ).state;
    expect(stKF.players[0].flowers).toContain(FLOWER(0));
    expect(stKF.turnContext.isAfterKongDraw).toBe(false);
    expect(getLegalActions(stKF, 0, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    stKF = applyAction(stKF, { type: 'hu', seat: 0 }, ruleSet).state;
    assertZeroSum(stKF);
    expect(getFanNames(stKF)).not.toContain('杠上开花');
    expect(stKF.settlement!.winners[0].flowerFan).toBe(1);

    // (C) 行牌补花摸到牌墙最后 1 张自摸 -> 计"妙手回春 (8 番)"且不计"自摸"
    // 直接构造牌墙只剩 2 张：[FLOWER(0), T(5,1)]，Seat 1 摸到 FLOWER(0) 后补进最后 1 张 T(5,1) 成胡
    const baseWallLast = buildControlledMcrWall({
      includeFlowers: true,
      dealerHand: [
        W(9, 3), W(1, 1), W(2, 1), W(3, 1), T(1, 1), T(2, 1), T(3, 1),
        B(1, 1), B(2, 1), B(3, 1), EAST(1), SOUTH(1), WEST(1), NORTH(1),
      ],
      seat1Hand: [
        W(1, 0), W(2, 0), W(3, 0),
        W(4, 0), W(5, 0), W(6, 0),
        W(7, 0), W(8, 0), W(9, 0),
        ZHONG(0), ZHONG(1), ZHONG(2),
        T(5, 0),
      ],
    });
    const initLast = initRound({ roundIndex: 1, seed: 303, config: cfg, initialWall: baseWallLast }, ruleSet);
    // 裁剪牌墙只剩 [FLOWER(0), T(5,1)]（确保不在任何人手牌中）
    const stLastSetup: GameState = {
      ...initLast.state,
      wall: [FLOWER(0), T(5, 1)],
    };
    let stLast = applyAction(stLastSetup, { type: 'discard', seat: 0, tile: W(9, 3) }, ruleSet).state;
    // 若有人可碰/吃，跳过
    while (stLast.phase === 'awaiting_claim') {
      const s = ([0, 1, 2, 3] as SeatIndex[]).find((seat) =>
        getLegalActions(stLast, seat, ruleSet).some((a) => a.type === 'pass'),
      )!;
      stLast = applyAction(stLast, { type: 'pass', seat: s }, ruleSet).state;
    }
    expect(stLast.phase).toBe('playing_turn');
    expect(stLast.turnSeat).toBe(1);
    expect(stLast.wall.length).toBe(0);
    expect(stLast.players[1].flowers).toContain(FLOWER(0));
    expect(getLegalActions(stLast, 1, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    stLast = applyAction(stLast, { type: 'hu', seat: 1 }, ruleSet).state;
    assertZeroSum(stLast);
    const lastFans = getFanNames(stLast);
    expect(lastFans).toContain('妙手回春');
    expect(lastFans).not.toContain('自摸');
    expect(lastFans).not.toContain('杠上开花');

    // (D) 补花时牌墙剩余 0 张 -> 发出 flower_replaced(replacementTile: null) 并立即流局 + 回放一致
    const initZero = initRound({ roundIndex: 1, seed: 304, config: cfg, initialWall: baseWallLast }, ruleSet);
    const stZeroSetup: GameState = {
      ...initZero.state,
      wall: [FLOWER(1)],
    };
    const resZero = applyAction(stZeroSetup, { type: 'discard', seat: 0, tile: W(9, 3) }, ruleSet);
    let stZero = resZero.state;
    const eventsZero: GameEvent[] = [...initZero.events, ...resZero.events];
    while (stZero.phase === 'awaiting_claim') {
      const s = ([0, 1, 2, 3] as SeatIndex[]).find((seat) =>
        getLegalActions(stZero, seat, ruleSet).some((a) => a.type === 'pass'),
      )!;
      const step = applyAction(stZero, { type: 'pass', seat: s }, ruleSet);
      stZero = step.state;
      eventsZero.push(...step.events);
    }
    expect(stZero.phase).toBe('round_over');
    expect(stZero.settlement!.outcome).toBe('draw');
    expect(stZero.settlement!.netDeltas).toEqual([0, 0, 0, 0]);
    const nullFlowerEvt = eventsZero.find(
      (e) => e.type === 'flower_replaced' && e.replacementTile === null,
    );
    expect(nullFlowerEvt).toBeDefined();
  });

  it('5. 吃牌与动作仲裁：仅下家可吃、多吃法指定组合、胡 > 碰/点杠 > 吃、高优先级弃权低优先级生效、过水不限吃', () => {
    const ruleSet = createRealMcrRuleSet();
    const cfg = createRuleConfig('mcr_casual', { includeFlowers: false });

    // Seat 0 打 4W:
    // - Seat 1 (下家) 持 2W, 3W, 5W, 6W -> 3 种合法吃法 (234W / 345W / 456W)
    // - Seat 2 (对家) 持 4W, 4W -> 可碰，不可吃（即便手有 23W 也不可吃）
    // - Seat 3 (上家) 听 4W（清一色/混一色）-> 可胡，不可吃
    const wallArbiter = buildControlledMcrWall({
      includeFlowers: false,
      dealerHand: [
        W(4, 0), W(9, 0), W(9, 1), T(9, 0), T(9, 1), B(9, 0), B(9, 1),
        EAST(0), EAST(1), SOUTH(0), SOUTH(1), WEST(0), WEST(1), NORTH(0),
      ],
      seat1Hand: [
        W(2, 0), W(3, 0), W(5, 0), W(6, 0),
        T(1, 0), T(2, 0), T(3, 0), B(1, 0), B(2, 0), B(3, 0),
        ZHONG(0), FA(0), BAI(0),
      ],
      seat2Hand: [
        W(4, 1), W(4, 2), W(2, 1), W(3, 1),
        T(4, 0), T(5, 0), T(6, 0), B(4, 0), B(5, 0), B(6, 0),
        ZHONG(1), FA(1), BAI(1),
      ],
      seat3Hand: [
        W(1, 0), W(2, 2), W(3, 2),
        W(5, 1), W(6, 1), W(7, 0),
        W(7, 1), W(8, 0), W(9, 2),
        W(5, 2), W(6, 2),
        W(8, 1), W(8, 2), // 听 4W / 7W
      ],
      headDraws: [W(4, 3), T(7, 0), B(7, 0), W(1, 3)],
    });

    const stBase = initRound({ roundIndex: 1, seed: 401, config: cfg, initialWall: wallArbiter }, ruleSet).state;
    const stClaim = applyAction(stBase, { type: 'discard', seat: 0, tile: W(4, 0) }, ruleSet).state;
    expect(stClaim.phase).toBe('awaiting_claim');

    // 验证仅下家(1)有 chi，且正好有 3 种吃法；对家(2)无 chi 有 peng；上家(3)无 chi 有 hu
    const s1Chis = getLegalActions(stClaim, 1, ruleSet).filter((a) => a.type === 'chi');
    expect(s1Chis).toHaveLength(3);
    expect(getLegalActions(stClaim, 2, ruleSet).some((a) => a.type === 'chi')).toBe(false);
    expect(getLegalActions(stClaim, 2, ruleSet).some((a) => a.type === 'peng')).toBe(true);
    expect(getLegalActions(stClaim, 3, ruleSet).some((a) => a.type === 'chi')).toBe(false);
    expect(getLegalActions(stClaim, 3, ruleSet).some((a) => a.type === 'hu')).toBe(true);

    // 分支 A：Seat 1 提交吃、Seat 2 提交碰、Seat 3 提交胡 -> 胡胜出！
    let stA = applyAction(
      stClaim,
      { type: 'chi', seat: 1, targetTile: W(4, 0), useTiles: [W(3, 0), W(5, 0)] },
      ruleSet,
    ).state;
    expect(stA.phase).toBe('awaiting_claim'); // 等待高优先级
    stA = applyAction(
      stA,
      { type: 'peng', seat: 2, targetTile: W(4, 0), useTiles: [W(4, 1), W(4, 2)] },
      ruleSet,
    ).state;
    expect(stA.phase).toBe('awaiting_claim'); // 仍等待 Seat 3 胡
    stA = applyAction(stA, { type: 'hu', seat: 3 }, ruleSet).state;
    expect(stA.phase).toBe('round_over');
    expect(stA.settlement!.winners.map((w) => w.seat)).toEqual([3]);
    assertZeroSum(stA);

    // 分支 B：Seat 3 弃胡，Seat 2 弃碰，Seat 1 吃指定组合 [W(3,0), W(5,0)] 立即生效！
    let stB = applyAction(
      stClaim,
      { type: 'chi', seat: 1, targetTile: W(4, 0), useTiles: [W(3, 0), W(5, 0)] },
      ruleSet,
    ).state;
    stB = applyAction(stB, { type: 'pass', seat: 3 }, ruleSet).state;
    expect(stB.phase).toBe('awaiting_claim');
    stB = applyAction(stB, { type: 'pass', seat: 2 }, ruleSet).state;
    expect(stB.phase).toBe('playing_turn');
    expect(stB.turnSeat).toBe(1);
    expect(stB.players[1].melds).toHaveLength(1);
    expect(stB.players[1].melds[0].type).toBe('chi');
    expect(stB.players[1].melds[0].tiles.map(tileIdToKind).sort((a, b) => a - b)).toEqual([2, 3, 4]);

    // 分支 C：过水不限吃——Seat 1 放弃吃 4W，一圈后 Seat 0 再打 4W，Seat 1 依然可以吃！
    let stC = applyAction(stClaim, { type: 'pass', seat: 3 }, ruleSet).state;
    stC = applyAction(stC, { type: 'pass', seat: 2 }, ruleSet).state;
    stC = applyAction(stC, { type: 'pass', seat: 1 }, ruleSet).state;
    expect(stC.phase).toBe('playing_turn');
    expect(stC.turnSeat).toBe(1);
    // Seat 1 摸到 W(4,3)，打出其他牌，转一圈回 Seat 0（把 W(4,3) 给 Seat 0 打或用另一张可吃牌）
    // 简化：让 Seat 1/2/3 各打一张无争议牌，回 Seat 0 时给 Seat 0 摸 W(1,3)（Seat 1 有 W(2,0), W(3,0) 可吃 1W！）
    for (let sIdx = 1; sIdx <= 3; sIdx++) {
      const s = stC.turnSeat;
      const nonClaimDiscard = getLegalActions(stC, s, ruleSet).find(
        (a) => a.type === 'discard' && tileIdToKind(a.tile) >= 27,
      ) ?? getLegalActions(stC, s, ruleSet).find((a) => a.type === 'discard')!;
      stC = applyAction(stC, nonClaimDiscard, ruleSet).state;
      while (stC.phase === 'awaiting_claim') {
        const ps = ([0, 1, 2, 3] as SeatIndex[]).find((seat) =>
          getLegalActions(stC, seat, ruleSet).some((a) => a.type === 'pass'),
        )!;
        stC = applyAction(stC, { type: 'pass', seat: ps }, ruleSet).state;
      }
    }
    expect(stC.turnSeat).toBe(0);
    // Seat 0 摸到了 headDraws[3] = W(1,3)，打出 W(1,3)，Seat 1 仍可吃 [W(2,0), W(3,0)]
    stC = applyAction(stC, { type: 'discard', seat: 0, tile: W(1, 3) }, ruleSet).state;
    expect(getLegalActions(stC, 1, ruleSet).some((a) => a.type === 'chi')).toBe(true);
  });

  it('6. 抢杠胡按点炮 8+F 结算且不叠和绝张；暗杠禁抢；和绝张不计他家暗杠', () => {
    const ruleSet = createRealMcrRuleSet();
    const cfg = createRuleConfig('mcr_standard', { includeFlowers: false });

    // (A) 补杠被抢杠胡：Seat 0 已有明碰 2W(3张)，摸进第 4 张 2W 发起补杠
    // Seat 1 听 2W（13张：34W, 456T, 789B, 东东东, 55B -> 听2W/5W；抢杠和8番+...）
    const wallRob = buildControlledMcrWall({
      includeFlowers: false,
      dealerHand: [
        W(2, 0), W(2, 1), W(2, 2), W(2, 3),
        T(1, 0), T(2, 0), T(3, 0), B(1, 0), B(2, 0), B(3, 0),
        SOUTH(0), SOUTH(1), WEST(0), WEST(1),
      ],
      seat1Hand: [
        W(3, 0), W(4, 0),
        T(4, 0), T(5, 0), T(6, 0),
        B(7, 0), B(8, 0), B(9, 0),
        EAST(0), EAST(1), EAST(2),
        B(5, 0), B(5, 1),
      ],
    });
    const initRob = initRound({ roundIndex: 1, seed: 501, config: cfg, initialWall: wallRob }, ruleSet).state;
    // 构造 Seat 0 已经碰出 2W[0,1,2] 且手牌含 2W[3]
    const stReadyAddedKong: GameState = {
      ...initRob,
      players: [
        {
          ...initRob.players[0],
          hand: initRob.players[0].hand.filter((t) => t !== W(2, 0) && t !== W(2, 1) && t !== W(2, 2)),
          melds: [
            {
              type: 'peng',
              tiles: [W(2, 0), W(2, 1), W(2, 2)],
              fromSeat: 2,
              claimedTile: W(2, 0),
              isConcealed: false,
            },
          ],
        },
        initRob.players[1],
        initRob.players[2],
        initRob.players[3],
      ],
    };

    let stRob = applyAction(stReadyAddedKong, { type: 'added_kong', seat: 0, tile: W(2, 3) }, ruleSet).state;
    expect(stRob.phase).toBe('awaiting_rob_kong');
    expect(getLegalActions(stRob, 1, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    stRob = applyAction(stRob, { type: 'hu', seat: 1 }, ruleSet).state;
    assertZeroSum(stRob);
    expect(stRob.settlement!.winType).toBe('robbing_kong');
    const robFans = getFanNames(stRob);
    expect(robFans).toContain('抢杠和');
    expect(robFans).not.toContain('和绝张');
    const F = stRob.settlement!.winners[0].totalFan!;
    // 点炮结算：被抢者(Seat 0)付 8 + F，闲家(Seat 2, 3)各付 8，胡家(Seat 1)得 24 + F
    expect(stRob.settlement!.netDeltas).toEqual([-(8 + F), 24 + F, -8, -8]);

    // (B) 暗杠禁抢（即便 Seat 1 听十三幺且正缺 9W）
    const wallConcealed = buildControlledMcrWall({
      includeFlowers: false,
      dealerHand: [
        W(9, 0), W(9, 1), W(9, 2), W(9, 3),
        W(2, 0), W(3, 0), W(4, 0), T(2, 0), T(3, 0), T(4, 0),
        B(2, 0), B(3, 0), B(4, 0), B(5, 0),
      ],
      seat1Hand: [
        W(1, 0), T(1, 0), T(9, 0), B(1, 0), B(9, 0),
        EAST(0), SOUTH(0), WEST(0), NORTH(0),
        ZHONG(0), FA(0), BAI(0), W(1, 1), // 十三幺听 9W！
      ],
    });
    const stInitCK = initRound({ roundIndex: 1, seed: 502, config: cfg, initialWall: wallConcealed }, ruleSet).state;
    const stAfterCK = applyAction(
      stInitCK,
      { type: 'concealed_kong', seat: 0, tiles: [W(9, 0), W(9, 1), W(9, 2), W(9, 3)] },
      ruleSet,
    ).state;
    // 严禁进入 awaiting_rob_kong，直接进入 Seat 0 杠后摸牌出牌阶段
    expect(stAfterCK.phase).toBe('playing_turn');
    expect(stAfterCK.turnSeat).toBe(0);

    // (C) 和绝张：桌面公开可见已有 3 张 5W，胡第 4 张 5W 计"和绝张 (4 番)"；
    //     若某牌仅在暗杠中藏起，绝不误判和绝张
    const wallLastCopy = buildControlledMcrWall({
      includeFlowers: false,
      dealerHand: [
        W(5, 0), W(1, 0), W(2, 0), W(3, 0),
        T(1, 0), T(2, 0), T(3, 0),
        B(1, 0), B(2, 0), B(3, 0),
        ZHONG(0), ZHONG(1), ZHONG(2), W(5, 1),
      ],
    });
    const stLCBase = initRound({ roundIndex: 1, seed: 503, config: cfg, initialWall: wallLastCopy }, ruleSet).state;
    // 场景 1：桌面公开弃牌中已有 3 张 W(5)：不——手牌里已经用了 2 张 W(5)，改用 W(6) 作为单钓将！
    // 让手牌最后摸进 W(6,3)，桌面公开弃牌含 W(6,0), W(6,1), W(6,2) -> 公开可见 = 3 张 -> 计和绝张！
    const stLCVisible: GameState = {
      ...stLCBase,
      turnContext: {
        ...stLCBase.turnContext,
        lastDrawnTile: W(6, 3),
      },
      players: [
        {
          ...stLCBase.players[0],
          hand: [
            W(1, 0), W(2, 0), W(3, 0),
            T(1, 0), T(2, 0), T(3, 0),
            B(1, 0), B(2, 0), B(3, 0),
            W(4, 0), W(5, 0), W(6, 3),
            ZHONG(0), ZHONG(1),
          ],
        },
        {
          ...stLCBase.players[1],
          hand: stLCBase.players[1].hand.filter((t) => tileIdToKind(t) !== 5),
          discards: [W(6, 0), W(6, 1), W(6, 2)],
        },
        stLCBase.players[2],
        stLCBase.players[3],
      ],
    };
    const stLCWin = applyAction(stLCVisible, { type: 'hu', seat: 0 }, ruleSet).state;
    expect(getFanNames(stLCWin)).toContain('和绝张');

    // 场景 2：他家暗杠 4 张 W(7)，Seat 0 听其他牌（W(6,3) 在桌面仅 0 张公开）不计和绝张；
    // 且即便是他家暗杠，countVisibleTableCopies 绝不计入暗杠牌
    const stLCHiddenKong: GameState = {
      ...stLCVisible,
      players: [
        stLCVisible.players[0],
        {
          ...stLCVisible.players[1],
          discards: [],
          melds: [
            {
              type: 'concealed_kong',
              tiles: [W(6, 0), W(6, 1), W(6, 2), W(7, 0)], // 模拟暗杠隐藏（isConcealed=true）
              isConcealed: true,
            },
          ],
        },
        stLCVisible.players[2],
        stLCVisible.players[3],
      ],
    };
    const stLCNoLastCopy = applyAction(stLCHiddenKong, { type: 'hu', seat: 0 }, ruleSet).state;
    expect(getFanNames(stLCNoLastCopy)).not.toContain('和绝张');
  });

  it('7. 非常规胡牌型（七对/连七对/十三幺/全不靠/七星不靠/组合龙）真实对局胡牌与听牌提示', () => {
    const ruleSet = createRealMcrRuleSet();
    const cfg = createRuleConfig('mcr_standard', { includeFlowers: false });

    const cases: Array<{
      readonly name: string;
      readonly expectedFan: string;
      readonly hand13: readonly TileId[];
      readonly winTile: TileId;
    }> = [
      {
        name: '七对',
        expectedFan: '七对',
        hand13: [
          W(1, 0), W(1, 1), W(5, 0), W(5, 1),
          T(2, 0), T(2, 1), T(8, 0), T(8, 1),
          B(3, 0), B(3, 1), EAST(0), EAST(1),
          ZHONG(0),
        ],
        winTile: ZHONG(1),
      },
      {
        name: '连七对',
        expectedFan: '连七对',
        hand13: [
          W(2, 0), W(2, 1), W(3, 0), W(3, 1),
          W(4, 0), W(4, 1), W(5, 0), W(5, 1),
          W(6, 0), W(6, 1), W(7, 0), W(7, 1),
          W(8, 0),
        ],
        winTile: W(8, 1),
      },
      {
        name: '十三幺',
        expectedFan: '十三幺',
        hand13: [
          W(1, 0), W(9, 0), T(1, 0), T(9, 0), B(1, 0), B(9, 0),
          EAST(0), SOUTH(0), WEST(0), NORTH(0), ZHONG(0), FA(0), BAI(0),
        ],
        winTile: W(1, 1),
      },
      {
        name: '全不靠',
        expectedFan: '全不靠',
        hand13: [
          W(1, 0), W(4, 0), W(7, 0),
          T(2, 0), T(5, 0), T(8, 0),
          B(3, 0), B(6, 0), B(9, 0),
          EAST(0), SOUTH(0), WEST(0), ZHONG(0),
        ],
        winTile: FA(0),
      },
      {
        name: '七星不靠',
        expectedFan: '七星不靠',
        hand13: [
          W(1, 0), W(4, 0), W(7, 0),
          T(2, 0), T(5, 0),
          B(3, 0), B(6, 0),
          EAST(0), SOUTH(0), WEST(0), NORTH(0), ZHONG(0), FA(0),
        ],
        winTile: BAI(0),
      },
      {
        name: '组合龙',
        expectedFan: '组合龙',
        hand13: [
          W(1, 0), W(4, 0), W(7, 0),
          T(2, 0), T(5, 0), T(8, 0),
          B(3, 0), B(6, 0),
          W(2, 0), W(3, 0), W(4, 1),
          EAST(0), EAST(1),
        ],
        winTile: B(9, 0),
      },
    ];

    for (let idx = 0; idx < cases.length; idx++) {
      const c = cases[idx];
      // 用 Seat 1 持 13 张听牌，检查听牌提示，再由 Seat 0 打出 winTile 点炮胡（验证包括组合龙点炮凑齐）
      const wall = buildControlledMcrWall({
        includeFlowers: false,
        dealerHand: [
          c.winTile,
          W(5, 3), W(6, 3), T(5, 3), T(6, 3), B(5, 3), B(6, 3),
          W(3, 3), T(3, 3), B(3, 3), W(7, 3), T(7, 3), B(7, 3), W(8, 3),
        ],
        seat1Hand: c.hand13,
      });

      const st0 = initRound({ roundIndex: 1, seed: 600 + idx, config: cfg, initialWall: wall }, ruleSet).state;

      // 验证听牌提示包含 winTile 且 meetsMinFan === true
      const view1 = projectPlayerView(st0, 1, { ruleSet, godMode: false });
      const winKind = tileIdToKind(c.winTile);
      const waitInfo = view1.currentTenpaiWaits.find((w) => w.tileKind === winKind);
      expect(waitInfo, `${c.name} should show tenpai wait for winTile`).toBeDefined();
      expect(waitInfo!.meetsMinFan, `${c.name} wait should meet 8 fan`).toBe(true);

      // Seat 0 打出 winTile，Seat 1 点炮胡牌
      const stDisc = applyAction(st0, { type: 'discard', seat: 0, tile: c.winTile }, ruleSet).state;
      expect(
        getLegalActions(stDisc, 1, ruleSet).some((a) => a.type === 'hu'),
        `${c.name} should be allowed to hu on discard`,
      ).toBe(true);
      const stWin = applyAction(stDisc, { type: 'hu', seat: 1 }, ruleSet).state;
      assertZeroSum(stWin);
      expect(getFanNames(stWin), `${c.name} should include ${c.expectedFan}`).toContain(c.expectedFan);
    }
  });

  it('8. 严格每局轮庄（庄家胡/流局均轮庄）、4 局进 1 圈风、同圈同门东风刻叠加 4 番', () => {
    const ruleSet = createRealMcrRuleSet();
    const cfg = createRuleConfig('mcr_standard', { includeFlowers: false, totalRounds: 16 });

    // (A) 庄家胡牌后严格轮庄 + 同圈同门东风刻叠加 4 番（东风圈东风位碰出东风刻）
    // 东风圈、0号位庄家（门风东）：手牌含 东东东(圈2+门2=4) + 中中中(箭2) + 不求人(4) + ... = 10+ 番
    const wallEast = buildControlledMcrWall({
      includeFlowers: false,
      dealerHand: [
        EAST(0), EAST(1), EAST(2),
        ZHONG(0), ZHONG(1), ZHONG(2),
        W(1, 0), W(2, 0), W(3, 0),
        T(4, 0), T(5, 0), T(6, 0),
        B(8, 0), B(8, 1),
      ],
    });
    let stEast = initRound(
      { roundIndex: 1, seed: 701, config: cfg, dealerSeat: 0, prevalentWind: 'east', initialWall: wallEast },
      ruleSet,
    ).state;
    stEast = applyAction(stEast, { type: 'hu', seat: 0 }, ruleSet).state;
    assertZeroSum(stEast);
    const eastFans = getFanNames(stEast);
    expect(eastFans).toContain('圈风刻');
    expect(eastFans).toContain('门风刻');
    const qfk = stEast.settlement!.winners[0].multipliers.find((m) => m.label === '圈风刻')!;
    const mfk = stEast.settlement!.winners[0].multipliers.find((m) => m.label === '门风刻')!;
    expect(qfk.fan! + mfk.fan!).toBe(4);
    // 庄家胡牌仍严格轮庄！
    expect(stEast.settlement!.nextDealerSeat).toBe(1);
    expect(stEast.settlement!.nextPrevalentWind).toBe('east');

    // (B) 连续 16 局检验轮庄与每 4 局进 1 圈风（交替庄家胡与流局）
    let dealer: SeatIndex = 0;
    let prevalent: Wind = 'east';
    const expectedWinds: Wind[] = [
      'east', 'east', 'east', 'east',
      'south', 'south', 'south', 'south',
      'west', 'west', 'west', 'west',
      'north', 'north', 'north', 'north',
    ];
    for (let round = 1; round <= 16; round++) {
      expect(prevalent).toBe(expectedWinds[round - 1]);
      expect(dealer).toBe(((round - 1) % 4) as SeatIndex);
      const dummyState: GameState = initRound(
        { roundIndex: round, seed: 710 + round, config: cfg, dealerSeat: dealer, prevalentWind: prevalent },
        ruleSet,
      ).state;
      const decision: { readonly nextDealerSeat: SeatIndex; readonly nextPrevalentWind: Wind } =
        round % 2 === 1
          ? ruleSet.dealerRotationPolicy.getNextRoundDealer(dummyState, 'win', [dealer]) // 庄家胡
          : ruleSet.dealerRotationPolicy.getNextRoundDealer(dummyState, 'draw', []); // 流局
      expect(decision.nextDealerSeat).not.toBe(dealer);
      dealer = decision.nextDealerSeat;
      prevalent = decision.nextPrevalentWind;
    }
    // 16 局打完后回到东风圈 0 号位
    expect(dealer).toBe(0);
    expect(prevalent).toBe('east');
  });

  it('9. 一炮多响（allowMultiWin: true）精确点炮计分与零和守恒', () => {
    const ruleSet = createRealMcrRuleSet();
    const cfg = createRuleConfig('mcr_standard', {
      includeFlowers: false,
      allowMultiWin: true,
    });

    // Seat 0 打出 W(1,1)，Seat 1 和 Seat 2 同时十三幺点炮胡！
    // 为了让两家都能胡同一张牌，改为 Seat 1 清一色听 5W，Seat 2 七对听 5W
    const wallMulti = buildControlledMcrWall({
      includeFlowers: false,
      dealerHand: [
        W(5, 0), SOUTH(0), SOUTH(1), WEST(0), WEST(1), NORTH(0), NORTH(1),
        EAST(2), SOUTH(2), WEST(2), NORTH(2), ZHONG(2), FA(2), BAI(2),
      ],
      seat1Hand: [
        // 清一色 123W, 234W, 789W, 888W, 5W (单钓5W)
        W(1, 0), W(2, 0), W(3, 0),
        W(2, 1), W(3, 1), W(4, 0),
        W(7, 0), W(8, 0), W(9, 0),
        W(8, 1), W(8, 2), W(8, 3),
        W(5, 1),
      ],
      seat2Hand: [
        // 七对听 5W
        T(1, 0), T(1, 1), T(9, 0), T(9, 1),
        B(1, 0), B(1, 1), B(9, 0), B(9, 1),
        EAST(0), EAST(1), ZHONG(0), ZHONG(1),
        W(5, 2),
      ],
    });
    let st = initRound({ roundIndex: 1, seed: 801, config: cfg, initialWall: wallMulti }, ruleSet).state;
    st = applyAction(st, { type: 'discard', seat: 0, tile: W(5, 0) }, ruleSet).state;
    expect(getLegalActions(st, 1, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    expect(getLegalActions(st, 2, ruleSet).some((a) => a.type === 'hu')).toBe(true);
    st = applyAction(st, { type: 'hu', seat: 1 }, ruleSet).state;
    st = applyAction(st, { type: 'hu', seat: 2 }, ruleSet).state;
    while (st.phase === 'awaiting_claim') {
      const ps = ([0, 1, 2, 3] as SeatIndex[]).find((seat) =>
        getLegalActions(st, seat, ruleSet).some((a) => a.type === 'pass'),
      )!;
      st = applyAction(st, { type: 'pass', seat: ps }, ruleSet).state;
    }
    assertZeroSum(st);
    expect(st.settlement!.winners).toHaveLength(2);
    const f1 = st.settlement!.winners.find((w) => w.seat === 1)!.totalFan!;
    const f2 = st.settlement!.winners.find((w) => w.seat === 2)!.totalFan!;
    // 放炮者 Seat 0 付 (8+f1) + (8+f2)
    // Seat 1 收入 (24+f1) 并付给 Seat 2 底分 8 -> 净得 16 + f1
    // Seat 2 收入 (24+f2) 并付给 Seat 1 底分 8 -> 净得 16 + f2
    // Seat 3 对两位胡家各付 8 -> 净得 -16
    expect(st.settlement!.netDeltas).toEqual([-(16 + f1 + f2), 16 + f1, 16 + f2, -16]);
  });

  it('10. 听牌番数预估与信息隔离：区分达标/不足起胡番、标注自摸/点炮番数、绝不泄露暗手牌与暗杠', () => {
    const ruleSet = createRealMcrRuleSet();
    const cfg = createRuleConfig('mcr_standard', { includeFlowers: false });

    // Seat 1 持 13 张：123W, 456T, 789B, 中中中, 5W（听 5W 单钓）
    // 自摸：不求人(4) + 箭刻(2) + 单钓将(1) + 缺一门?无 + 花龙(8)! -> 达标
    // 为了精确区分"自摸达标但点炮不达标"：
    // 手牌：123W, 123T, 567B, 中中中, 9B -> 听 9B 单钓
    // 自摸：不求人(4) + 箭刻(2) + 喜相逢(1) + 单钓将(1) = 8 番（自摸达标！）
    // 点炮：门前清(2) + 箭刻(2) + 喜相逢(1) + 单钓将(1) = 6 番（点炮不足 8 番！）
    const wallTenpai = buildControlledMcrWall({
      includeFlowers: false,
      dealerHand: [
        W(9, 0), W(9, 1), W(9, 2), W(9, 3),
        B(9, 1), B(9, 2), // Seat 0 暗手中持有 2 张 9B，不能被 Seat 1 的 remainingCount 扣除！
        W(4, 0), W(5, 0), W(6, 0), T(4, 0), T(5, 0), T(6, 0), EAST(0), SOUTH(0),
      ],
      seat1Hand: [
        W(1, 0), W(2, 0), W(3, 0),
        T(1, 0), T(2, 0), T(3, 0),
        B(5, 0), B(6, 0), B(7, 0),
        ZHONG(0), ZHONG(1), ZHONG(2),
        B(9, 0),
      ],
    });

    let st = initRound({ roundIndex: 1, seed: 901, config: cfg, initialWall: wallTenpai }, ruleSet).state;
    // Seat 0 先暗杠 9W
    st = applyAction(
      st,
      { type: 'concealed_kong', seat: 0, tiles: [W(9, 0), W(9, 1), W(9, 2), W(9, 3)] },
      ruleSet,
    ).state;

    const view1 = projectPlayerView(st, 1, { ruleSet, godMode: false });

    // 信息隔离：他家手牌为 null，Seat 0 暗杠 tiles 为 null
    expect(view1.players[0].hand).toBeNull();
    expect(view1.players[2].hand).toBeNull();
    expect(view1.players[3].hand).toBeNull();
    expect(view1.players[0].melds[0].isConcealed).toBe(true);
    expect(view1.players[0].melds[0].tiles).toBeNull();

    // 听牌预估：9B(kind 26) 自摸 8 番达标，点炮 6 番不达标；remainingCount = 3（仅扣自己手里1张，不扣Seat 0暗手2张）
    const wait9B = view1.currentTenpaiWaits.find((w) => w.tileKind === 26);
    expect(wait9B).toBeDefined();
    expect(wait9B!.selfDrawFan).toBe(8);
    expect(wait9B!.selfDrawMeetsMinFan).toBe(true);
    expect(wait9B!.discardWinFan).toBe(6);
    expect(wait9B!.discardWinMeetsMinFan).toBe(false);
    expect(wait9B!.meetsMinFan).toBe(true);
    expect(wait9B!.remainingCount).toBe(3);
  });

  it('11. LocalGameSession 真实国标对局与 ReplayController 牌谱回放 100% 一致', async () => {
    const session = new LocalGameSession({ aiDelayMs: 0 });
    const cfg = createRuleConfig('mcr_standard', { totalRounds: 4 });
    session.startNewMatch(cfg, { seed: 20260301, humanSeat: 0 });

    const waitForTurnOrEnd = async (): Promise<void> => {
      for (let i = 0; i < 400; i++) {
        const snap = session.getSnapshot();
        if (snap.view?.phase === 'round_over') return;
        if (snap.view && snap.view.legalActions.length > 0) return;
        await new Promise((r) => setTimeout(r, 2));
      }
      throw new Error('Timed out waiting for LocalGameSession MCR turn or round_over');
    };

    // 打完第 1 局
    for (let guard = 0; guard < 300; guard++) {
      await waitForTurnOrEnd();
      const snap = session.getSnapshot();
      const view = snap.view!;
      if (view.phase === 'round_over') break;

      const action =
        view.legalActions.find((a) => a.type === 'hu') ??
        view.legalActions.find((a) => a.type === 'pass') ??
        view.legalActions.find((a) => a.type === 'discard') ??
        view.legalActions[0];
      session.submitHumanAction(action);
    }

    const finalSnap = session.getSnapshot();
    expect(finalSnap.view?.phase).toBe('round_over');
    expect(finalSnap.latestReplay).not.toBeNull();
    const record = finalSnap.latestReplay!;

    // 零和守恒
    const deltas = finalSnap.view!.settlement!.netDeltas;
    expect(deltas[0] + deltas[1] + deltas[2] + deltas[3]).toBe(0);

    // 牌谱回放 100% 一致
    const replay = session.createReplayController(record);
    expect(replay.totalSteps).toBeGreaterThan(0);
    while (replay.currentStep < replay.totalSteps) {
      replay.stepForward();
    }
    const replayEndView = replay.getView(0, false);
    expect(replayEndView.phase).toBe('round_over');
    expect(replayEndView.settlement).toEqual(finalSnap.view!.settlement);
    expect(replayEndView.remainingWallCount).toBe(finalSnap.view!.remainingWallCount);
    for (let s = 0; s < 4; s++) {
      expect(replayEndView.players[s].flowers).toEqual(finalSnap.view!.players[s].flowers);
      expect(replayEndView.players[s].melds).toEqual(finalSnap.view!.players[s].melds);
      expect(replayEndView.players[s].discards).toEqual(finalSnap.view!.players[s].discards);
      expect(replayEndView.players[s].score).toBe(finalSnap.view!.players[s].score);
    }

    session.dispose();
  });
});
