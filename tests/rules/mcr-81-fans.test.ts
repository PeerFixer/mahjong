import { describe, expect, it } from 'vitest';
import { tileKindToId } from '../../src/core';
import type { Meld, TileId, TileKind, WinType, Wind } from '../../src/core';
import {
  MCR_FAN_CATALOG,
  MCR_FAN_MAP,
  evaluateMcrWin,
} from '../../src/rules/mcr';
import type { FanId } from '../../src/rules/mcr';
import type { WinContext } from '../../src/rules';

// ============================================================================
// Tile DSL helpers for readable MCR test hands
// ============================================================================
// Wan: 1w..9w (0..8), Tiao: 1s..9s (9..17), Tong: 1p..9p (18..26)
// Winds: E=27, S=28, W=29, N=30; Dragons: C(中)=31, F(发)=32, B(白)=33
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

function makeTiles(tokens: readonly string[], usedCopies = new Map<TileKind, number>()): TileId[] {
  return tokens.map((tok) => {
    const kind = parseKind(tok);
    const copy = usedCopies.get(kind) ?? 0;
    usedCopies.set(kind, copy + 1);
    return tileKindToId(kind, copy);
  });
}

function makeMeld(
  type: Meld['type'],
  tokens: readonly string[],
  usedCopies: Map<TileKind, number>,
): Meld {
  const tiles = makeTiles(tokens, usedCopies);
  const isConcealed = type === 'concealed_kong';
  return {
    type,
    tiles,
    isConcealed,
    ...(!isConcealed ? { fromSeat: 1 as const, claimedTile: tiles[0] } : {}),
  };
}

interface McrCaseOptions {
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
}

function buildCtx(opts: McrCaseOptions): WinContext {
  const used = new Map<TileKind, number>();
  const melds: Meld[] = (opts.melds ?? []).map((m) => makeMeld(m.type, m.tiles, used));
  const hand = makeTiles(opts.hand, used);
  const winTile = opts.winTile
    ? hand.find((id) => Math.floor(id / 4) === parseKind(opts.winTile!)) ?? hand[hand.length - 1]
    : hand[hand.length - 1];
  const winType = opts.winType ?? 'discard_win';

  return {
    winnerSeat: 0,
    winType,
    winTile,
    ...(winType !== 'self_draw' ? { loserSeat: 1 as const } : {}),
    hand,
    melds,
    evaluation: { canHu: true, matchedPatterns: ['standard_3n2'], hunCount: 0 },
    isDealer: true,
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

describe('MCR 1998 Fan Catalog integrity', () => {
  it('contains exactly 81 unique fans indexed 1..81 with exact tier distribution', () => {
    expect(MCR_FAN_CATALOG).toHaveLength(81);

    const indices = MCR_FAN_CATALOG.map((f) => f.index);
    expect(indices).toEqual(Array.from({ length: 81 }, (_, i) => i + 1));

    const ids = new Set(MCR_FAN_CATALOG.map((f) => f.id));
    expect(ids.size).toBe(81);

    const tierCounts = new Map<number, number>();
    for (const def of MCR_FAN_CATALOG) {
      tierCounts.set(def.fan, (tierCounts.get(def.fan) ?? 0) + 1);
    }
    expect(Object.fromEntries(tierCounts)).toEqual({
      88: 7,
      64: 6,
      48: 2,
      32: 3,
      24: 9,
      16: 6,
      12: 5,
      8: 9,
      6: 7,
      4: 4,
      2: 10,
      1: 13,
    });
  });
});

describe('MCR 1998 Complete 81-Fan Coverage (1..81)', () => {
  const cases: readonly {
    fanId: FanId;
    expectedFan: number;
    spec: McrCaseOptions;
  }[] = [
    // ==================== 88 番 (1..7) ====================
    {
      fanId: 'big_four_winds',
      expectedFan: 88,
      spec: {
        melds: [
          { type: 'peng', tiles: ['E', 'E', 'E'] },
          { type: 'peng', tiles: ['S', 'S', 'S'] },
          { type: 'peng', tiles: ['W', 'W', 'W'] },
        ],
        hand: ['N', 'N', 'N', '5w', '5w'],
      },
    },
    {
      fanId: 'big_three_dragons',
      expectedFan: 88,
      spec: {
        melds: [
          { type: 'peng', tiles: ['C', 'C', 'C'] },
          { type: 'peng', tiles: ['F', 'F', 'F'] },
        ],
        hand: ['B', 'B', 'B', '2w', '3w', '4w', '5p', '5p'],
      },
    },
    {
      fanId: 'all_green',
      expectedFan: 88,
      spec: {
        hand: ['2s', '3s', '4s', '2s', '3s', '4s', '6s', '6s', '6s', '8s', '8s', '8s', 'F', 'F'],
      },
    },
    {
      fanId: 'nine_gates',
      expectedFan: 88,
      spec: {
        hand: ['1w', '1w', '1w', '2w', '3w', '4w', '5w', '6w', '7w', '8w', '9w', '9w', '9w', '5w'],
        winTile: '5w',
      },
    },
    {
      fanId: 'four_kongs',
      expectedFan: 88,
      spec: {
        melds: [
          { type: 'exposed_kong', tiles: ['1w', '1w', '1w', '1w'] },
          { type: 'exposed_kong', tiles: ['3s', '3s', '3s', '3s'] },
          { type: 'added_kong', tiles: ['5p', '5p', '5p', '5p'] },
          { type: 'concealed_kong', tiles: ['7w', '7w', '7w', '7w'] },
        ],
        hand: ['9p', '9p'],
      },
    },
    {
      fanId: 'seven_shifted_pairs',
      expectedFan: 88,
      spec: {
        hand: ['2p', '2p', '3p', '3p', '4p', '4p', '5p', '5p', '6p', '6p', '7p', '7p', '8p', '8p'],
      },
    },
    {
      fanId: 'thirteen_orphans',
      expectedFan: 88,
      spec: {
        hand: ['1w', '9w', '1s', '9s', '1p', '9p', 'E', 'S', 'W', 'N', 'C', 'F', 'B', '1w'],
      },
    },

    // ==================== 64 番 (8..13) ====================
    {
      fanId: 'all_terminals',
      expectedFan: 64,
      spec: {
        melds: [
          { type: 'peng', tiles: ['1w', '1w', '1w'] },
          { type: 'peng', tiles: ['9w', '9w', '9w'] },
        ],
        hand: ['1s', '1s', '1s', '9p', '9p', '9p', '1p', '1p'],
      },
    },
    {
      fanId: 'little_four_winds',
      expectedFan: 64,
      spec: {
        melds: [
          { type: 'peng', tiles: ['E', 'E', 'E'] },
          { type: 'peng', tiles: ['S', 'S', 'S'] },
        ],
        hand: ['W', 'W', 'W', '2s', '3s', '4s', 'N', 'N'],
      },
    },
    {
      fanId: 'little_three_dragons',
      expectedFan: 64,
      spec: {
        melds: [{ type: 'peng', tiles: ['C', 'C', 'C'] }],
        hand: ['F', 'F', 'F', '1w', '2w', '3w', '4s', '5s', '6s', 'B', 'B'],
      },
    },
    {
      fanId: 'all_honors',
      expectedFan: 64,
      spec: {
        melds: [
          { type: 'peng', tiles: ['E', 'E', 'E'] },
          { type: 'peng', tiles: ['S', 'S', 'S'] },
        ],
        hand: ['C', 'C', 'C', 'F', 'F', 'F', 'B', 'B'],
      },
    },
    {
      fanId: 'four_concealed_pungs',
      expectedFan: 64,
      spec: {
        hand: ['2w', '2w', '2w', '4s', '4s', '4s', '6p', '6p', '6p', '8w', '8w', '8w', '5s', '5s'],
        winTile: '5s',
        winType: 'self_draw',
      },
    },
    {
      fanId: 'pure_terminal_chows',
      expectedFan: 64,
      spec: {
        hand: ['1w', '2w', '3w', '1w', '2w', '3w', '7w', '8w', '9w', '7w', '8w', '9w', '5w', '5w'],
      },
    },

    // ==================== 48 番 (14..15) ====================
    {
      fanId: 'quadruple_chow',
      expectedFan: 48,
      spec: {
        melds: [{ type: 'chi', tiles: ['2w', '3w', '4w'] }],
        hand: ['2w', '3w', '4w', '2w', '3w', '4w', '2w', '3w', '4w', '8p', '8p'],
      },
    },
    {
      fanId: 'four_pure_shifted_pungs',
      expectedFan: 48,
      spec: {
        melds: [
          { type: 'peng', tiles: ['3s', '3s', '3s'] },
          { type: 'peng', tiles: ['4s', '4s', '4s'] },
        ],
        hand: ['5s', '5s', '5s', '6s', '6s', '6s', '9p', '9p'],
      },
    },

    // ==================== 32 番 (16..18) ====================
    {
      fanId: 'four_pure_shifted_chows',
      expectedFan: 32,
      spec: {
        hand: ['1p', '2p', '3p', '2p', '3p', '4p', '3p', '4p', '5p', '4p', '5p', '6p', '9w', '9w'],
      },
    },
    {
      fanId: 'three_kongs',
      expectedFan: 32,
      spec: {
        melds: [
          { type: 'exposed_kong', tiles: ['2w', '2w', '2w', '2w'] },
          { type: 'added_kong', tiles: ['5s', '5s', '5s', '5s'] },
          { type: 'concealed_kong', tiles: ['8p', '8p', '8p', '8p'] },
        ],
        hand: ['3w', '4w', '5w', '7s', '7s'],
      },
    },
    {
      fanId: 'all_terminals_and_honors',
      expectedFan: 32,
      spec: {
        melds: [
          { type: 'peng', tiles: ['1w', '1w', '1w'] },
          { type: 'peng', tiles: ['9s', '9s', '9s'] },
        ],
        hand: ['E', 'E', 'E', '9p', '9p', '9p', 'C', 'C'],
      },
    },

    // ==================== 24 番 (19..27) ====================
    {
      fanId: 'seven_pairs',
      expectedFan: 24,
      spec: {
        hand: ['1w', '1w', '3w', '3w', '5s', '5s', '7s', '7s', '2p', '2p', '8p', '8p', 'E', 'E'],
      },
    },
    {
      fanId: 'greater_honors_and_knitted',
      expectedFan: 24,
      spec: {
        hand: ['1w', '4w', '7w', '2s', '5s', '3p', '6p', 'E', 'S', 'W', 'N', 'C', 'F', 'B'],
      },
    },
    {
      fanId: 'all_even_pungs',
      expectedFan: 24,
      spec: {
        melds: [
          { type: 'peng', tiles: ['2w', '2w', '2w'] },
          { type: 'peng', tiles: ['4s', '4s', '4s'] },
        ],
        hand: ['6p', '6p', '6p', '8w', '8w', '8w', '2p', '2p'],
      },
    },
    {
      fanId: 'full_flush',
      expectedFan: 24,
      spec: {
        hand: ['1w', '2w', '3w', '3w', '4w', '5w', '6w', '7w', '8w', '9w', '9w', '9w', '5w', '5w'],
      },
    },
    {
      fanId: 'pure_triple_chow',
      expectedFan: 24,
      spec: {
        melds: [
          { type: 'chi', tiles: ['2w', '3w', '4w'] },
          { type: 'chi', tiles: ['2w', '3w', '4w'] },
        ],
        hand: ['2w', '3w', '4w', '6s', '7s', '8s', '9p', '9p'],
      },
    },
    {
      fanId: 'pure_shifted_pungs',
      expectedFan: 24,
      spec: {
        melds: [
          { type: 'peng', tiles: ['2s', '2s', '2s'] },
          { type: 'peng', tiles: ['3s', '3s', '3s'] },
        ],
        hand: ['4s', '4s', '4s', '7p', '8p', '9p', '1w', '1w'],
      },
    },
    {
      fanId: 'upper_tiles',
      expectedFan: 24,
      spec: {
        hand: ['7w', '8w', '9w', '7s', '8s', '9s', '7p', '8p', '9p', '8w', '8w', '8w', '9s', '9s'],
      },
    },
    {
      fanId: 'middle_tiles',
      expectedFan: 24,
      spec: {
        hand: ['4w', '5w', '6w', '4s', '5s', '6s', '4p', '5p', '6p', '5w', '5w', '5w', '6s', '6s'],
      },
    },
    {
      fanId: 'lower_tiles',
      expectedFan: 24,
      spec: {
        hand: ['1w', '2w', '3w', '1s', '2s', '3s', '1p', '2p', '3p', '2w', '2w', '2w', '3s', '3s'],
      },
    },

    // ==================== 16 番 (28..33) ====================
    {
      fanId: 'pure_straight',
      expectedFan: 16,
      spec: {
        hand: ['1w', '2w', '3w', '4w', '5w', '6w', '7w', '8w', '9w', '2s', '3s', '4s', '8p', '8p'],
      },
    },
    {
      fanId: 'three_suited_terminal_chows',
      expectedFan: 16,
      spec: {
        hand: ['1w', '2w', '3w', '7w', '8w', '9w', '1s', '2s', '3s', '7s', '8s', '9s', '5p', '5p'],
      },
    },
    {
      fanId: 'pure_shifted_chows',
      expectedFan: 16,
      spec: {
        hand: ['1w', '2w', '3w', '2w', '3w', '4w', '3w', '4w', '5w', '7s', '8s', '9s', '6p', '6p'],
      },
    },
    {
      fanId: 'all_fives',
      expectedFan: 16,
      spec: {
        hand: ['3w', '4w', '5w', '4s', '5s', '6s', '5p', '6p', '7p', '5w', '5w', '5w', '5s', '5s'],
      },
    },
    {
      fanId: 'triple_pung',
      expectedFan: 16,
      spec: {
        melds: [{ type: 'peng', tiles: ['6w', '6w', '6w'] }],
        hand: ['6s', '6s', '6s', '6p', '6p', '6p', '2w', '3w', '4w', '9s', '9s'],
      },
    },
    {
      fanId: 'three_concealed_pungs',
      expectedFan: 16,
      spec: {
        hand: ['2w', '2w', '2w', '5s', '5s', '5s', '8p', '8p', '8p', '3w', '4w', '5w', '9s', '9s'],
        winTile: '9s',
      },
    },

    // ==================== 12 番 (34..38) ====================
    {
      fanId: 'lesser_honors_and_knitted',
      expectedFan: 12,
      spec: {
        hand: ['1w', '4w', '7w', '2s', '5s', '8s', '3p', '6p', '9p', 'E', 'S', 'W', 'C', 'F'],
      },
    },
    {
      fanId: 'knitted_straight',
      expectedFan: 12,
      spec: {
        hand: ['1w', '4w', '7w', '2s', '5s', '8s', '3p', '6p', '9p', '2w', '3w', '4w', 'E', 'E'],
      },
    },
    {
      fanId: 'upper_four',
      expectedFan: 12,
      spec: {
        hand: ['6w', '7w', '8w', '7s', '8s', '9s', '6p', '6p', '6p', '8p', '8p', '8p', '9w', '9w'],
      },
    },
    {
      fanId: 'lower_four',
      expectedFan: 12,
      spec: {
        hand: ['1w', '2w', '3w', '2s', '3s', '4s', '1p', '1p', '1p', '4p', '4p', '4p', '3w', '3w'],
      },
    },
    {
      fanId: 'big_three_winds',
      expectedFan: 12,
      spec: {
        melds: [
          { type: 'peng', tiles: ['E', 'E', 'E'] },
          { type: 'peng', tiles: ['S', 'S', 'S'] },
        ],
        hand: ['W', 'W', 'W', '4s', '5s', '6s', '2p', '2p'],
      },
    },

    // ==================== 8 番 (39..47) ====================
    {
      fanId: 'mixed_straight',
      expectedFan: 8,
      spec: {
        hand: ['1w', '2w', '3w', '4s', '5s', '6s', '7p', '8p', '9p', '2w', '3w', '4w', 'E', 'E'],
      },
    },
    {
      fanId: 'reversible_tiles',
      expectedFan: 8,
      spec: {
        hand: ['1p', '2p', '3p', '2p', '3p', '4p', '4s', '5s', '6s', '8p', '8p', '8p', 'B', 'B'],
      },
    },
    {
      fanId: 'mixed_triple_chow',
      expectedFan: 8,
      spec: {
        hand: ['3w', '4w', '5w', '3s', '4s', '5s', '3p', '4p', '5p', '7w', '8w', '9w', 'E', 'E'],
      },
    },
    {
      fanId: 'mixed_shifted_pungs',
      expectedFan: 8,
      spec: {
        melds: [{ type: 'peng', tiles: ['3w', '3w', '3w'] }],
        hand: ['4s', '4s', '4s', '5p', '5p', '5p', '7w', '8w', '9w', 'E', 'E'],
      },
    },
    {
      fanId: 'chicken_hand',
      expectedFan: 8,
      spec: {
        // 无任何基本番：明吃 1 副 + 三门齐全 + 含字牌将 + 无顺子/刻子组合 + 点炮双面听
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '5w', '5w', '5w', 'E', 'E'],
        winTile: '6p',
        winType: 'discard_win',
      },
    },
    {
      fanId: 'last_tile_draw',
      expectedFan: 8,
      spec: {
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '2w', '2w', '2w', 'E', 'E'],
        winTile: '6p',
        winType: 'self_draw',
        isLastWallTile: true,
      },
    },
    {
      fanId: 'last_tile_claim',
      expectedFan: 8,
      spec: {
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '2w', '2w', '2w', 'E', 'E'],
        winTile: '6p',
        winType: 'discard_win',
        isLastWallTile: true,
      },
    },
    {
      fanId: 'out_with_replacement_tile',
      expectedFan: 8,
      spec: {
        melds: [{ type: 'exposed_kong', tiles: ['5w', '5w', '5w', '5w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '1w', '2w', '3w', 'E', 'E'],
        winTile: '6p',
        winType: 'self_draw',
        isGangKai: true,
      },
    },
    {
      fanId: 'robbing_the_kong',
      expectedFan: 8,
      spec: {
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '2w', '2w', '2w', 'E', 'E'],
        winTile: '6p',
        winType: 'robbing_kong',
        isRobbingKong: true,
      },
    },

    // ==================== 6 番 (48..54) ====================
    {
      fanId: 'all_pungs',
      expectedFan: 6,
      spec: {
        melds: [
          { type: 'peng', tiles: ['2w', '2w', '2w'] },
          { type: 'peng', tiles: ['5s', '5s', '5s'] },
        ],
        hand: ['8p', '8p', '8p', 'E', 'E', 'E', '4w', '4w'],
      },
    },
    {
      fanId: 'half_flush',
      expectedFan: 6,
      spec: {
        hand: ['1w', '2w', '3w', '4w', '5w', '6w', '8w', '8w', '8w', 'E', 'E', 'E', 'C', 'C'],
      },
    },
    {
      fanId: 'mixed_shifted_chows',
      expectedFan: 6,
      spec: {
        hand: ['2w', '3w', '4w', '3s', '4s', '5s', '4p', '5p', '6p', '8w', '8w', '8w', 'E', 'E'],
      },
    },
    {
      fanId: 'all_types',
      expectedFan: 6,
      spec: {
        melds: [{ type: 'peng', tiles: ['C', 'C', 'C'] }],
        hand: ['2w', '3w', '4w', '5s', '6s', '7s', '2p', '3p', '4p', 'E', 'E'],
      },
    },
    {
      fanId: 'melded_hand',
      expectedFan: 6,
      spec: {
        melds: [
          { type: 'chi', tiles: ['1w', '2w', '3w'] },
          { type: 'chi', tiles: ['4s', '5s', '6s'] },
          { type: 'peng', tiles: ['7p', '7p', '7p'] },
          { type: 'exposed_kong', tiles: ['5w', '5w', '5w', '5w'] },
        ],
        hand: ['E', 'E'],
        winTile: 'E',
        winType: 'discard_win',
      },
    },
    {
      fanId: 'two_concealed_kongs',
      expectedFan: 6,
      spec: {
        melds: [
          { type: 'concealed_kong', tiles: ['2w', '2w', '2w', '2w'] },
          { type: 'concealed_kong', tiles: ['5s', '5s', '5s', '5s'] },
        ],
        hand: ['4p', '5p', '6p', '7w', '8w', '9w', 'E', 'E'],
      },
    },
    {
      fanId: 'two_dragon_pungs',
      expectedFan: 6,
      spec: {
        melds: [{ type: 'peng', tiles: ['C', 'C', 'C'] }],
        hand: ['F', 'F', 'F', '2w', '3w', '4w', '5s', '6s', '7s', '8p', '8p'],
      },
    },

    // ==================== 4 番 (55..58) ====================
    {
      fanId: 'outside_hand',
      expectedFan: 4,
      spec: {
        hand: ['1w', '2w', '3w', '7s', '8s', '9s', '1p', '2p', '3p', '9w', '9w', '9w', 'E', 'E'],
      },
    },
    {
      fanId: 'fully_concealed_hand',
      expectedFan: 4,
      spec: {
        hand: ['1w', '2w', '3w', '4s', '5s', '6s', '6p', '7p', '8p', '2w', '2w', '2w', 'E', 'E'],
        winTile: '6p',
        winType: 'self_draw',
      },
    },
    {
      fanId: 'two_melded_kongs',
      expectedFan: 4,
      spec: {
        melds: [
          { type: 'exposed_kong', tiles: ['2w', '2w', '2w', '2w'] },
          { type: 'added_kong', tiles: ['5s', '5s', '5s', '5s'] },
        ],
        hand: ['4p', '5p', '6p', '7w', '8w', '9w', 'E', 'E'],
      },
    },
    {
      fanId: 'last_tile',
      expectedFan: 4,
      spec: {
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '2w', '2w', '2w', 'E', 'E'],
        winTile: '6p',
        isLastAvailableCopy: true,
      },
    },

    // ==================== 2 番 (59..68) ====================
    {
      fanId: 'dragon_pung',
      expectedFan: 2,
      spec: {
        melds: [{ type: 'peng', tiles: ['C', 'C', 'C'] }],
        hand: ['1w', '2w', '3w', '4s', '5s', '6s', '7p', '8p', '9p', '5w', '5w'],
      },
    },
    {
      fanId: 'prevalent_wind',
      expectedFan: 2,
      spec: {
        melds: [{ type: 'peng', tiles: ['E', 'E', 'E'] }],
        hand: ['1w', '2w', '3w', '4s', '5s', '6s', '7p', '8p', '9p', '5w', '5w'],
        prevalentWind: 'east',
        seatWind: 'south',
      },
    },
    {
      fanId: 'seat_wind',
      expectedFan: 2,
      spec: {
        melds: [{ type: 'peng', tiles: ['S', 'S', 'S'] }],
        hand: ['1w', '2w', '3w', '4s', '5s', '6s', '7p', '8p', '9p', '5w', '5w'],
        prevalentWind: 'east',
        seatWind: 'south',
      },
    },
    {
      fanId: 'concealed_hand',
      expectedFan: 2,
      spec: {
        hand: ['1w', '2w', '3w', '4s', '5s', '6s', '6p', '7p', '8p', '2w', '2w', '2w', 'E', 'E'],
        winTile: '6p',
        winType: 'discard_win',
      },
    },
    {
      fanId: 'all_chows',
      expectedFan: 2,
      spec: {
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '2w', '3w', '4w', '5p', '5p'],
      },
    },
    {
      fanId: 'tile_hog',
      expectedFan: 2,
      spec: {
        melds: [{ type: 'peng', tiles: ['4w', '4w', '4w'] }],
        hand: ['4w', '5w', '6w', '2s', '3s', '4s', '7p', '8p', '9p', 'E', 'E'],
      },
    },
    {
      fanId: 'double_pung',
      expectedFan: 2,
      spec: {
        melds: [{ type: 'peng', tiles: ['4w', '4w', '4w'] }],
        hand: ['4s', '4s', '4s', '2p', '3p', '4p', '7w', '8w', '9w', 'E', 'E'],
      },
    },
    {
      fanId: 'two_concealed_pungs',
      expectedFan: 2,
      spec: {
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4s', '4s', '4s', '7p', '7p', '7p', '6w', '7w', '8w', 'E', 'E'],
        winTile: '6w',
      },
    },
    {
      fanId: 'concealed_kong',
      expectedFan: 2,
      spec: {
        melds: [{ type: 'concealed_kong', tiles: ['4w', '4w', '4w', '4w'] }],
        hand: ['2s', '3s', '4s', '6p', '7p', '8p', '5w', '6w', '7w', 'E', 'E'],
      },
    },
    {
      fanId: 'all_simples',
      expectedFan: 2,
      spec: {
        melds: [{ type: 'peng', tiles: ['4w', '4w', '4w'] }],
        hand: ['2s', '3s', '4s', '5p', '6p', '7p', '3w', '4w', '5w', '8s', '8s'],
      },
    },

    // ==================== 1 番 (69..81) ====================
    {
      fanId: 'pure_double_chow',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'chi', tiles: ['2w', '3w', '4w'] }],
        hand: ['2w', '3w', '4w', '5s', '6s', '7s', '6p', '6p', '6p', 'E', 'E'],
      },
    },
    {
      fanId: 'mixed_double_chow',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'chi', tiles: ['2w', '3w', '4w'] }],
        hand: ['2s', '3s', '4s', '6p', '7p', '8p', '5w', '5w', '5w', 'E', 'E'],
      },
    },
    {
      fanId: 'short_straight',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4w', '5w', '6w', '5s', '6s', '7s', '8p', '8p', '8p', 'E', 'E'],
      },
    },
    {
      fanId: 'two_terminal_chows',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['7w', '8w', '9w', '4s', '5s', '6s', '8p', '8p', '8p', 'E', 'E'],
      },
    },
    {
      fanId: 'pung_of_terminals_or_honors',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'peng', tiles: ['1w', '1w', '1w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '2w', '3w', '4w', 'E', 'E'],
      },
    },
    {
      fanId: 'melded_kong',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'exposed_kong', tiles: ['4w', '4w', '4w', '4w'] }],
        hand: ['2s', '3s', '4s', '6p', '7p', '8p', '5w', '6w', '7w', 'E', 'E'],
      },
    },
    {
      fanId: 'one_voided_suit',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4s', '5s', '6s', '7s', '8s', '9s', '5w', '5w', '5w', 'E', 'E'],
      },
    },
    {
      fanId: 'no_honors',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'peng', tiles: ['2w', '2w', '2w'] }],
        hand: ['1w', '2w', '3w', '4s', '5s', '6s', '7p', '8p', '9p', '9s', '9s'],
      },
    },
    {
      fanId: 'edge_wait',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'chi', tiles: ['4s', '5s', '6s'] }],
        hand: ['1w', '2w', '3w', '6p', '7p', '8p', '2p', '2p', '2p', 'E', 'E'],
        winTile: '3w',
        winType: 'discard_win',
      },
    },
    {
      fanId: 'closed_wait',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'chi', tiles: ['4s', '5s', '6s'] }],
        hand: ['1w', '2w', '3w', '6p', '7p', '8p', '2p', '2p', '2p', 'E', 'E'],
        winTile: '2w',
        winType: 'discard_win',
      },
    },
    {
      fanId: 'single_wait',
      expectedFan: 1,
      spec: {
        melds: [
          { type: 'chi', tiles: ['4s', '5s', '6s'] },
          { type: 'chi', tiles: ['6p', '7p', '8p'] },
          { type: 'concealed_kong', tiles: ['2p', '2p', '2p', '2p'] },
          { type: 'chi', tiles: ['1w', '2w', '3w'] },
        ],
        hand: ['E', 'E'],
        winTile: 'E',
        winType: 'discard_win',
      },
    },
    {
      fanId: 'self_drawn',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '2w', '2w', '2w', 'E', 'E'],
        winTile: '6p',
        winType: 'self_draw',
      },
    },
    {
      fanId: 'flower_tiles',
      expectedFan: 1,
      spec: {
        melds: [{ type: 'chi', tiles: ['1w', '2w', '3w'] }],
        hand: ['4s', '5s', '6s', '6p', '7p', '8p', '2w', '2w', '2w', 'E', 'E'],
        winTile: '6p',
        winType: 'discard_win',
        flowerCount: 3,
      },
    },
  ];

  it('covers all 81 unique fanIds without omission', () => {
    const covered = new Set(cases.map((c) => c.fanId));
    expect(covered.size).toBe(81);
    for (const def of MCR_FAN_CATALOG) {
      expect(covered.has(def.id)).toBe(true);
    }
  });

  for (const tc of cases) {
    const def = MCR_FAN_MAP[tc.fanId];
    it(`#${def.index} ${def.name} (${tc.fanId}, ${tc.expectedFan} 番)`, () => {
      const ctx = buildCtx(tc.spec);
      const result = evaluateMcrWin(ctx);
      expect(result.isValid).toBe(true);

      const match = result.fans.find((f) => f.id === tc.fanId);
      expect(match, `Expected fan '${tc.fanId}' (${def.name}) to match`).toBeDefined();
      expect(match!.name).toBe(def.name);
      expect(match!.unitFan).toBe(tc.expectedFan);
    });
  }
});
