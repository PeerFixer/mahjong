import { describe, expect, it } from 'vitest';
import { createRuleConfig, tileKindToId } from '../../src/core';
import type { Meld, SeatIndex, TileId, TileKind, WinType, Wind } from '../../src/core';
import {
  McrDealerRotationPolicy,
  McrScoreCalculator,
  evaluateMcrWin,
} from '../../src/rules/mcr';
import type { WinContext } from '../../src/rules';
import { createTestGameState } from './helpers';

function parseKind(token: string): TileKind {
  switch (token) {
    case 'E': return 27;
    case 'S': return 28;
    case 'W': return 29;
    case 'N': return 30;
    case 'C': return 31;
    case 'F': return 32;
    case 'B': return 33;
  }
  const rank = Number(token[0]);
  const suit = token[1];
  if (suit === 'w') return rank - 1;
  if (suit === 's') return 9 + (rank - 1);
  if (suit === 'p') return 18 + (rank - 1);
  throw new Error(`Unknown tile token: ${token}`);
}

function makeTiles(tokens: readonly string[], used = new Map<TileKind, number>()): TileId[] {
  return tokens.map((tok) => {
    const kind = parseKind(tok);
    const copy = used.get(kind) ?? 0;
    used.set(kind, copy + 1);
    return tileKindToId(kind, copy);
  });
}

function makeMeld(
  type: Meld['type'],
  tokens: readonly string[],
  used: Map<TileKind, number>,
): Meld {
  const tiles = makeTiles(tokens, used);
  const isConcealed = type === 'concealed_kong';
  return {
    type,
    tiles,
    isConcealed,
    ...(!isConcealed ? { fromSeat: 1 as const, claimedTile: tiles[0] } : {}),
  };
}

function buildCtx(opts: {
  winnerSeat?: SeatIndex;
  loserSeat?: SeatIndex;
  hand: readonly string[];
  melds?: readonly { type: Meld['type']; tiles: readonly string[] }[];
  winTile?: string;
  winType?: WinType;
  prevalentWind?: Wind;
  seatWind?: Wind;
  isGangKai?: boolean;
  isRobbingKong?: boolean;
  isLastWallTile?: boolean;
  isLastAvailableCopy?: boolean;
  flowerCount?: number;
}): WinContext {
  const used = new Map<TileKind, number>();
  const melds = (opts.melds ?? []).map((m) => makeMeld(m.type, m.tiles, used));
  const hand = makeTiles(opts.hand, used);
  const winTile = opts.winTile
    ? hand.find((id) => Math.floor(id / 4) === parseKind(opts.winTile!)) ?? hand[hand.length - 1]
    : hand[hand.length - 1];
  const winType = opts.winType ?? 'discard_win';
  const winnerSeat = opts.winnerSeat ?? 0;

  return {
    winnerSeat,
    winType,
    winTile,
    ...(winType !== 'self_draw' ? { loserSeat: opts.loserSeat ?? 1 } : {}),
    hand,
    melds,
    evaluation: { canHu: true, matchedPatterns: ['standard_3n2'], hunCount: 0 },
    isDealer: winnerSeat === 0,
    dealerSeat: 0,
    prevalentWind: opts.prevalentWind ?? 'east',
    seatWind: opts.seatWind ?? 'east',
    isTianHu: false,
    isGangKai: opts.isGangKai ?? false,
    isRobbingKong: opts.isRobbingKong ?? winType === 'robbing_kong',
    isLastWallTile: opts.isLastWallTile ?? false,
    isLastAvailableCopy: opts.isLastAvailableCopy ?? false,
    isConcealedHand: melds.every((m) => m.isConcealed),
    flowerCount: opts.flowerCount ?? 0,
  };
}

describe('MCR 1998 Five Principles (五大计番原则)', () => {
  it('不重复: 清一色 excludes 无字/缺一门; 绿一色 keeps 清一色 without 发财 and excludes 混一色 with 发财', () => {
    const greenPure = evaluateMcrWin(
      buildCtx({
        hand: ['2s', '3s', '4s', '2s', '3s', '4s', '6s', '6s', '6s', '8s', '8s', '8s', '4s', '4s'],
      }),
    );
    const idsPure = greenPure.fans.map((f) => f.id);
    expect(idsPure).toContain('all_green');
    expect(idsPure).toContain('full_flush');
    expect(idsPure).not.toContain('no_honors');
    expect(idsPure).not.toContain('one_voided_suit');

    const greenWithF = evaluateMcrWin(
      buildCtx({
        hand: ['2s', '3s', '4s', '2s', '3s', '4s', '6s', '6s', '6s', '8s', '8s', '8s', 'F', 'F'],
      }),
    );
    const idsWithF = greenWithF.fans.map((f) => f.id);
    expect(idsWithF).toContain('all_green');
    expect(idsWithF).not.toContain('half_flush');
    expect(idsWithF).not.toContain('one_voided_suit');
  });

  it('不重复 & 刻子级扣重: 三风刻/小四喜 retain 圈风刻/门风刻 and independent 1/9 幺九刻', () => {
    const res = evaluateMcrWin(
      buildCtx({
        melds: [
          { type: 'peng', tiles: ['E', 'E', 'E'] },
          { type: 'peng', tiles: ['S', 'S', 'S'] },
          { type: 'peng', tiles: ['W', 'W', 'W'] },
        ],
        hand: ['1w', '1w', '1w', '5p', '5p'],
        prevalentWind: 'east',
        seatWind: 'south',
      }),
    );
    const ids = res.fans.map((f) => f.id);
    expect(ids).toContain('big_three_winds');
    expect(ids).toContain('prevalent_wind');
    expect(ids).toContain('seat_wind');
    const termPung = res.fans.find((f) => f.id === 'pung_of_terminals_or_honors');
    expect(termPung?.count).toBe(1); // Only 1w pung; W pung consumed by 三风刻
  });

  it('不重复: 清幺九 retains 三同刻; 三杠 retains 双暗刻/三暗刻', () => {
    const allTerminalsTriple = evaluateMcrWin(
      buildCtx({
        melds: [
          { type: 'peng', tiles: ['1w', '1w', '1w'] },
          { type: 'peng', tiles: ['1s', '1s', '1s'] },
          { type: 'peng', tiles: ['1p', '1p', '1p'] },
        ],
        hand: ['9w', '9w', '9w', '9p', '9p'],
      }),
    );
    const ids1 = allTerminalsTriple.fans.map((f) => f.id);
    expect(ids1).toContain('all_terminals');
    expect(ids1).toContain('triple_pung');
    expect(ids1).not.toContain('double_pung');
    expect(ids1).not.toContain('all_pungs');
    expect(ids1).not.toContain('pung_of_terminals_or_honors');

    const threeKongsTwoConcealed = evaluateMcrWin(
      buildCtx({
        melds: [
          { type: 'concealed_kong', tiles: ['2w', '2w', '2w', '2w'] },
          { type: 'concealed_kong', tiles: ['5s', '5s', '5s', '5s'] },
          { type: 'exposed_kong', tiles: ['8p', '8p', '8p', '8p'] },
        ],
        hand: ['3w', '4w', '5w', 'E', 'E'],
      }),
    );
    const ids2 = threeKongsTwoConcealed.fans.map((f) => f.id);
    expect(ids2).toContain('three_kongs');
    expect(ids2).toContain('two_concealed_pungs');
    expect(ids2).not.toContain('two_concealed_kongs');
  });

  it('套算一次 & 不得相同: 2x123w + 1x123s scores only 1 一般高 + 1 喜相逢 (2 fan), not 2 喜相逢', () => {
    const res = evaluateMcrWin(
      buildCtx({
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['1w', '2w', '3w', '1s', '2s', '3s', '8p', '8p', '8p', 'E', 'E'],
        winTile: '8p',
      }),
    );
    const pureDouble = res.fans.find((f) => f.id === 'pure_double_chow');
    const mixedDouble = res.fans.find((f) => f.id === 'mixed_double_chow');
    expect(pureDouble?.count).toBe(1);
    expect(mixedDouble?.count).toBe(1);
  });

  it('套算一次: 123w 123w 456w 456w scores 3 chow-combo fan (2 一般高 + 1 连六), not 4 fan', () => {
    const res = evaluateMcrWin(
      buildCtx({
        melds: [
          { type: 'chi', tiles: ['1w', '2w', '3w'] },
          { type: 'chi', tiles: ['4w', '5w', '6w'] },
        ],
        hand: ['1w', '2w', '3w', '4w', '5w', '6w', 'E', 'E'],
        winTile: '4w',
      }),
    );
    const comboFan = res.fans
      .filter((f) =>
        ['pure_double_chow', 'short_straight', 'mixed_double_chow', 'two_terminal_chows'].includes(
          f.id,
        ),
      )
      .reduce((sum, f) => sum + f.totalFan, 0);
    expect(comboFan).toBe(3);
  });

  it('就高不就低: prefers 一色双龙会 (64) over 七对 + 清一色 (48)', () => {
    const res = evaluateMcrWin(
      buildCtx({
        hand: ['1w', '2w', '3w', '1w', '2w', '3w', '7w', '8w', '9w', '7w', '8w', '9w', '5w', '5w'],
      }),
    );
    expect(res.chosenPattern).toBe('standard_3n2');
    expect(res.fans.map((f) => f.id)).toContain('pure_terminal_chows');
    expect(res.baseFan).toBeGreaterThanOrEqual(64);
  });

  it('就高不就低 & 不拆移: 111222333w concealed chooses 一色三节高+三暗刻 over 一色三同顺', () => {
    const res = evaluateMcrWin(
      buildCtx({
        hand: ['1w', '1w', '1w', '2w', '2w', '2w', '3w', '3w', '3w', '5s', '6s', '7s', '8p', '8p'],
        winTile: '5s',
        winType: 'self_draw',
      }),
    );
    const ids = res.fans.map((f) => f.id);
    expect(ids).toContain('pure_shifted_pungs');
    expect(ids).toContain('three_concealed_pungs');
    expect(ids).not.toContain('pure_triple_chow');
  });

  it('winTile role expansion: discard winning on 2w keeps 222w concealed when 2w fits 234w', () => {
    const res = evaluateMcrWin(
      buildCtx({
        melds: [{ type: 'chi', tiles: ['6p', '7p', '8p'] }],
        hand: ['2w', '2w', '2w', '2w', '3w', '4w', '5s', '5s', '5s', 'E', 'E'],
        winTile: '2w',
        winType: 'discard_win',
      }),
    );
    expect(res.fans.map((f) => f.id)).toContain('two_concealed_pungs');
  });
});

describe('MCR 1998 Special Events & Strict 1998 Variants', () => {
  it('双暗杠 = 6 fan (excludes 双暗刻, 暗杠); 1明杠 + 1暗杠 = 3 fan (no 5-fan mixed kong)', () => {
    const twoConcealed = evaluateMcrWin(
      buildCtx({
        melds: [
          { type: 'concealed_kong', tiles: ['2w', '2w', '2w', '2w'] },
          { type: 'concealed_kong', tiles: ['5s', '5s', '5s', '5s'] },
        ],
        hand: ['4p', '5p', '6p', '7w', '8w', '9w', 'E', 'E'],
        winTile: '4p',
      }),
    );
    expect(twoConcealed.fans.find((f) => f.id === 'two_concealed_kongs')?.unitFan).toBe(6);
    expect(twoConcealed.fans.map((f) => f.id)).not.toContain('two_concealed_pungs');
    expect(twoConcealed.fans.map((f) => f.id)).not.toContain('concealed_kong');

    const oneMeldedOneConcealed = evaluateMcrWin(
      buildCtx({
        melds: [
          { type: 'exposed_kong', tiles: ['2w', '2w', '2w', '2w'] },
          { type: 'concealed_kong', tiles: ['5s', '5s', '5s', '5s'] },
        ],
        hand: ['4p', '5p', '6p', '7w', '8w', '9w', 'E', 'E'],
        winTile: '4p',
      }),
    );
    const kongFanSum = oneMeldedOneConcealed.fans
      .filter((f) => f.id === 'concealed_kong' || f.id === 'melded_kong')
      .reduce((sum, f) => sum + f.totalFan, 0);
    expect(kongFanSum).toBe(3);
  });

  it('抢杠和 excludes 和绝张; simultaneous 杠上开花 + last wall tile counts only 杠上开花 (no 妙手回春/自摸)', () => {
    const robKong = evaluateMcrWin(
      buildCtx({
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '2w', '2w', '2w', 'E', 'E'],
        winTile: '6p',
        winType: 'robbing_kong',
        isRobbingKong: true,
        isLastAvailableCopy: true,
      }),
    );
    expect(robKong.fans.map((f) => f.id)).toContain('robbing_the_kong');
    expect(robKong.fans.map((f) => f.id)).not.toContain('last_tile');

    const gangKaiLastWall = evaluateMcrWin(
      buildCtx({
        melds: [{ type: 'exposed_kong', tiles: ['5w', '5w', '5w', '5w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '1w', '2w', '3w', 'E', 'E'],
        winTile: '6p',
        winType: 'self_draw',
        isGangKai: true,
        isLastWallTile: true,
      }),
    );
    const ids = gangKaiLastWall.fans.map((f) => f.id);
    expect(ids).toContain('out_with_replacement_tile');
    expect(ids).not.toContain('last_tile_draw');
    expect(ids).not.toContain('self_drawn');
  });

  it('补花自摸 does not count 杠上开花; multi-sided wait (1234 waiting 1/4) does not count 边张/单钓将', () => {
    // 1234w + 3 melds -> waits on 1w and 4w (2 structural waits -> no single_wait / edge_wait)
    const multiWait = evaluateMcrWin(
      buildCtx({
        melds: [
          { type: 'chi', tiles: ['4s', '5s', '6s'] },
          { type: 'chi', tiles: ['6p', '7p', '8p'] },
          { type: 'peng', tiles: ['E', 'E', 'E'] },
        ],
        hand: ['1w', '2w', '3w', '4w', '4w'],
        winTile: '4w',
        winType: 'self_draw',
        isGangKai: false, // 补花自摸不算杠开
        flowerCount: 2,
      }),
    );
    const ids = multiWait.fans.map((f) => f.id);
    expect(ids).not.toContain('out_with_replacement_tile');
    expect(ids).not.toContain('single_wait');
    expect(ids).not.toContain('edge_wait');
    expect(ids).toContain('self_drawn');

    // 1233w waiting on 3w ONLY -> edge_wait (1 fan)
    const edge1233 = evaluateMcrWin(
      buildCtx({
        melds: [
          { type: 'chi', tiles: ['4s', '5s', '6s'] },
          { type: 'chi', tiles: ['6p', '7p', '8p'] },
          { type: 'peng', tiles: ['E', 'E', 'E'] },
        ],
        hand: ['1w', '2w', '3w', '3w', '3w'],
        winTile: '3w',
        winType: 'discard_win',
      }),
    );
    expect(edge1233.fans.map((f) => f.id)).toContain('edge_wait');
  });

  it('同圈同门风刻 counts both 圈风刻 (2) + 门风刻 (2) = 4 fan', () => {
    const res = evaluateMcrWin(
      buildCtx({
        melds: [{ type: 'peng', tiles: ['E', 'E', 'E'] }],
        hand: ['1w', '2w', '3w', '4s', '5s', '6s', '7p', '8p', '9p', '5w', '5w'],
        prevalentWind: 'east',
        seatWind: 'east',
      }),
    );
    expect(res.fans.map((f) => f.id)).toContain('prevalent_wind');
    expect(res.fans.map((f) => f.id)).toContain('seat_wind');
    expect(res.fans.map((f) => f.id)).not.toContain('pung_of_terminals_or_honors');
  });
});

describe('McrScoreCalculator (8-fan flower isolation & 8+F zero-sum scoring)', () => {
  const calc = new McrScoreCalculator();

  it('isolates flowers from 8-fan threshold: 7 base + 3 flowers rejected; 8 base + 3 flowers = 11 total fan', () => {
    const stdConfig = createRuleConfig('mcr_standard'); // minFan = 8
    const casualConfig = createRuleConfig('mcr_casual'); // minFan = 0

    // 混一色 (6) + 幺九刻 (1) = 7 base fan + 3 flowers = 10 total (still < 8 baseFan!)
    const sevenBaseCtx = buildCtx({
      melds: [{ type: 'peng', tiles: ['1w', '1w', '1w'] }],
      hand: ['2w', '3w', '4w', '4w', '5w', '6w', '8w', '8w', '8w', 'E', 'E'],
      winTile: '2w',
      winType: 'discard_win',
      flowerCount: 3,
    });
    const est7 = calc.estimateWaitFan(sevenBaseCtx, stdConfig);
    expect(est7.baseFan).toBe(7);
    expect(est7.meetsMinFan).toBe(false);
    expect(calc.meetsMinWinThreshold(sevenBaseCtx, stdConfig)).toBe(false);
    expect(calc.meetsMinWinThreshold(sevenBaseCtx, casualConfig)).toBe(true);

    // 混一色 (6) + 幺九刻 (1) + 自摸 (1) = 8 base fan + 3 flowers = 11 total fan!
    const eightBaseCtx = buildCtx({
      melds: [{ type: 'peng', tiles: ['1w', '1w', '1w'] }],
      hand: ['2w', '3w', '4w', '4w', '5w', '6w', '8w', '8w', '8w', 'E', 'E'],
      winTile: '2w',
      winType: 'self_draw',
      flowerCount: 3,
    });
    const est8 = calc.estimateWaitFan(eightBaseCtx, stdConfig);
    expect(est8.baseFan).toBe(8);
    expect(est8.meetsMinFan).toBe(true);
    expect(calc.meetsMinWinThreshold(eightBaseCtx, stdConfig)).toBe(true);

    const state = createTestGameState({
      config: stdConfig,
      players: { 0: { flowers: [136, 137, 138] } },
    });
    const settlement = calc.calculateWinSettlement(state, [eightBaseCtx], 'self_draw');
    expect(settlement.winners[0].baseFan).toBe(8);
    expect(settlement.winners[0].flowerFan).toBe(3);
    expect(settlement.winners[0].totalFan).toBe(11);
    expect(settlement.winners[0].flowers).toEqual([136, 137, 138]);
    // Self-draw: 3 losers each pay 8 + 11 = 19, winner gets +57
    expect(settlement.netDeltas).toEqual([57, -19, -19, -19]);
    expect(settlement.netDeltas.reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('computes exact zero-sum transfers for discard win, robbing kong, multi-win, and draw', () => {
    const config = createRuleConfig('mcr_standard', { allowMultiWin: true });
    const state = createTestGameState({ config });

    // 无番和 = 8 番 (baseFan = 8, flowerFan = 0, totalFan = 8)
    const w0 = buildCtx({
      winnerSeat: 0,
      loserSeat: 2,
      melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
      hand: ['4s', '5s', '6s', '6p', '7p', '8p', '5w', '5w', '5w', 'E', 'E'],
      winTile: '6p',
      winType: 'discard_win',
    });

    // Single discard win: loser (seat 2) pays 8+8=16, seats 1 & 3 pay 8, winner (seat 0) gets +32
    const discardSettle = calc.calculateWinSettlement(state, [w0], 'discard_win', 2);
    expect(discardSettle.netDeltas).toEqual([32, -8, -16, -8]);
    expect(discardSettle.netDeltas.reduce((a, b) => a + b, 0)).toBe(0);

    // Multi-win (seat 0 and seat 1 both win off seat 2, each with 8 fan):
    // For w0: seat 2 pays 16, seat 1 pays 8, seat 3 pays 8 -> seat 0 +32
    // For w1: seat 2 pays 16, seat 0 pays 8, seat 3 pays 8 -> seat 1 +32
    // Net: seat 0 = +24, seat 1 = +24, seat 2 = -32, seat 3 = -16 (sum = 0)
    const w1 = buildCtx({
      winnerSeat: 1,
      loserSeat: 2,
      melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
      hand: ['4s', '5s', '6s', '6p', '7p', '8p', '5w', '5w', '5w', 'E', 'E'],
      winTile: '6p',
      winType: 'discard_win',
    });
    const multiSettle = calc.calculateWinSettlement(state, [w0, w1], 'discard_win', 2);
    expect(multiSettle.netDeltas).toEqual([24, 24, -32, -16]);
    expect(multiSettle.netDeltas.reduce((a, b) => a + b, 0)).toBe(0);

    // Draw settlement
    const drawSettle = calc.calculateDrawSettlement(state);
    expect(drawSettle.netDeltas).toEqual([0, 0, 0, 0]);
    expect(drawSettle.kongKept).toBe(false);
  });

  it('strictly rotates dealer every round across all 16 rounds (east -> south -> west -> north -> east)', () => {
    const policy = new McrDealerRotationPolicy();
    const config = createRuleConfig('mcr_standard', { totalRounds: 16 });
    let dealerSeat: SeatIndex = 0;
    let prevalentWind: Wind = 'east';
    const windHistory: Wind[] = [];

    for (let roundIndex = 1; roundIndex <= 16; roundIndex++) {
      windHistory.push(prevalentWind);
      const state = createTestGameState({
        config,
        roundIndex,
        dealerSeat,
        prevalentWind,
      });
      // Even when dealer wins, still rotates!
      const next = policy.getNextRoundDealer(state, 'win', [dealerSeat]);
      expect(next.nextDealerSeat).toBe(((dealerSeat + 1) % 4) as SeatIndex);
      dealerSeat = next.nextDealerSeat;
      prevalentWind = next.nextPrevalentWind;
    }

    expect(windHistory).toEqual([
      'east', 'east', 'east', 'east',
      'south', 'south', 'south', 'south',
      'west', 'west', 'west', 'west',
      'north', 'north', 'north', 'north',
    ]);
    expect(prevalentWind).toBe('east');
    expect(dealerSeat).toBe(0);
  });
});
