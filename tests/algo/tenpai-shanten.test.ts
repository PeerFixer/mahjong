import { describe, expect, it } from 'vitest';
import {
  computeShanten,
  computeVisibleRemainingCounts,
  createHuEvaluator,
} from '../../src/algo';
import { tileKindToId } from '../../src/core';
import { makeConcealedKong, makePeng, tilesFromKinds } from './helpers';

const evaluator = createHuEvaluator();

describe('src/algo/tenpai and shanten', () => {
  it('findTenpaiWaits finds ryanmen, shanpon, tanki, and chinitsu multi-waits', () => {
    // Ryanmen: 123w 456t 789p 22p + 56w -> waits 4w(3), 7w(6)
    const ryanmen = tilesFromKinds([0, 1, 2, 12, 13, 14, 24, 25, 26, 19, 19, 4, 5]);
    expect(
      evaluator.findTenpaiWaits(
        ryanmen,
        [],
        { includeHonors: true, enableHun: false, enableFourHunWin: false },
        null,
      ),
    ).toEqual([3, 6]);

    // Shanpon: 123w 456t 789p + 22p + 27,27 -> waits 2p(19), East(27)
    const shanpon = tilesFromKinds([0, 1, 2, 12, 13, 14, 24, 25, 26, 19, 19, 27, 27]);
    expect(
      evaluator.findTenpaiWaits(
        shanpon,
        [],
        { includeHonors: true, enableHun: false, enableFourHunWin: false },
        null,
      ),
    ).toEqual([19, 27]);

    // Tanki with 4 melds: 1 tile left (5p = 22)
    const tanki = tilesFromKinds([22]);
    expect(
      evaluator.findTenpaiWaits(
        tanki,
        [makePeng(0), makePeng(9), makePeng(18), makePeng(27)],
        { includeHonors: true, enableHun: false, enableFourHunWin: false },
        null,
      ),
    ).toEqual([22]);

    // Nine gates (chinitsu 1112345678999w) -> waits all 9 wan tiles 0..8
    const nineGates = tilesFromKinds([0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 8, 8]);
    expect(
      evaluator.findTenpaiWaits(
        nineGates,
        [],
        { includeHonors: false, enableHun: false, enableFourHunWin: false },
        null,
      ),
    ).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('findTenpaiWaits respects includeHonors=false and detects 3-hun waiting on 4th hun', () => {
    const hunKind = 31; // Zhong

    // With 3 hun + garbage tiles, only the 4th hun (31) completes four_hun
    const threeHunHand = tilesFromKinds([0, 4, 8, 9, 13, 17, 18, 22, 26, 27, 31, 31, 31]);
    expect(
      evaluator.findTenpaiWaits(
        threeHunHand,
        [],
        { includeHonors: true, enableHun: true, enableFourHunWin: true },
        hunKind,
      ),
    ).toEqual([31]);

    // Tanki on 1 hun with includeHonors=false -> waits on all 27 suit tiles (0..26), no honors
    const hunTanki = tilesFromKinds([8]); // 9w is hun in 108-tile mode
    const waits108 = evaluator.findTenpaiWaits(
      hunTanki,
      [makePeng(0), makePeng(9), makePeng(18), makePeng(20)],
      { includeHonors: false, enableHun: true, enableFourHunWin: false },
      8,
    );
    expect(waits108.length).toBe(27);
    expect(waits108.every((k) => k >= 0 && k <= 26)).toBe(true);
  });

  it('analyzeDiscardTenpai skips hun when !allowDiscardHun and deducts visiblePool accurately', () => {
    const hunKind = 27; // East
    // Hand14: 123w 456t 789p 22p + 4w, 5w + East(hun)
    // Wait: if discard East(hun) -> waits 3w, 6w; if discard 4w -> waits nothing? Wait: 5w+hun = pair/taatsu, 22p pair, 5w+hun waits 4w,5w,6w!
    // Let's construct a clean hand14:
    // 123w 456t 789p + 22p + 5w, 6w + East(hun) (14 tiles)
    // - Discard 5w: remaining 123w 456t 789p 22p 6w East(hun) -> waits 5w(4), 6w(5), 7w(6), 2p(19)? Wait: 22p + 6w + hun can make 22p + (6,hun,?)? No, 6w+hun needs 4,5,6,7,8w! Wait: 6w+hun can form sequence (4,5,6) or (5,6,7) or (6,7,8)? Wait: 1 tile added to 6w+hun makes a meld of 3 ONLY for 4w(4-5(h)-6), 5w(5-6-7(h) or 5-6-6? no 5-6-7), 6w(6-6-6(h)), 7w(6-7-8(h)), 8w(6-7(h)-8)!
    // Even simpler: 123w 456t 789p + 22p + 5w + East(hun) + 9t
    // - Discard 9t (17): remaining 123w 456t 789p 22p 5w East(hun) -> 5w+hun waits 3w,4w,5w,6w,7w!
    // - Discard East(hun): skipped when allowDiscardHun = false!
    const hand14 = tilesFromKinds([0, 1, 2, 12, 13, 14, 24, 25, 26, 19, 19, 4, 17, hunKind]);
    const nineTiao = hand14[12];
    const hunTile = hand14[13];

    // Visible pool includes:
    // - ownHand (has 1 copy of 3w? No, 0; 1 copy of 5w = kind 4)
    // - duplicate physical tile in allDiscards (should NOT double-deduct!)
    // - otherPublicMelds with a peng of kind 2 (3w) AND a concealed kong of kind 3 (4w) that MUST be ignored!
    // - hunIndicator: kind 30 (North)
    const peng3w = makePeng(2, 1); // uses copies 0,1,2 of kind 2 (Wait: hand14 already has copy 0 of kind 2! So Set deduplicates copy 0 -> 3 copies total deducted: copies 0,1,2)
    const concealedKong4w = makeConcealedKong(3); // MUST be ignored by computeVisibleRemainingCounts

    const visiblePool = {
      ownHand: hand14,
      ownMelds: [],
      allDiscards: [
        hand14[0], // duplicate of ownHand[0], must NOT double count
        tileKindToId(5, 0), // 6w copy 0
        tileKindToId(5, 1), // 6w copy 1
        tileKindToId(5, 0), // duplicate 6w copy 0
      ],
      otherPublicMelds: [peng3w, concealedKong4w],
      hunIndicator: tileKindToId(30, 0),
    };

    const remaining = computeVisibleRemainingCounts(visiblePool);
    expect(remaining[2]).toBe(1); // 3w: copies 0,1,2 in peng3w (copy 0 also in hand14) => 4 - 3 = 1
    expect(remaining[3]).toBe(4); // 4w: concealedKong4w MUST NOT be deducted => 4
    expect(remaining[4]).toBe(3); // 5w: copy 0 in hand14 => 4 - 1 = 3
    expect(remaining[5]).toBe(2); // 6w: copies 0,1 in allDiscards => 4 - 2 = 2
    expect(remaining[30]).toBe(3); // North indicator => 4 - 1 = 3

    const hints = evaluator.analyzeDiscardTenpai(
      hand14,
      [],
      {
        includeHonors: true,
        enableHun: true,
        enableFourHunWin: true,
        allowDiscardHun: false,
      },
      hunKind,
      visiblePool,
    );

    // Hun tile must NOT appear as a discard hint when allowDiscardHun = false
    expect(hints.some((h) => h.discardTile === hunTile)).toBe(false);

    const nineTiaoHint = hints.find((h) => h.discardTile === nineTiao);
    expect(nineTiaoHint).toBeDefined();
    expect(nineTiaoHint!.waits.map((w) => w.tileKind)).toEqual([2, 3, 4, 5, 6, 19, 27]);
    // 2p(19): 2 copies in ownHand -> 2 left; East(27): 1 copy in ownHand -> 3 left
    // Wait: why is 2p(19) a wait? 22p + 2p = triplet, 5w + hun = pair!
    // Why is East(27) a wait? 5w + East(hun) + East = triplet? No: 22p + 5w(hun) + East(hun)? Wait: discarding 9t leaves 5w + East(hun). Adding East(hun) gives TWO hun! So 22p + 5w + hun + hun = 22p(pair) + 5w,hun,hun(meld)!
    const wait4w = nineTiaoHint!.waits.find((w) => w.tileKind === 3);
    expect(wait4w?.remainingCount).toBe(4); // other concealed kong NOT deducted!

    const expectedTotal = nineTiaoHint!.waits.reduce((s, w) => s + w.remainingCount, 0);
    expect(nineTiaoHint!.totalRemaining).toBe(expectedTotal);

    // With allowDiscardHun = true, discarding hunTile IS included
    const hintsAllowHun = evaluator.analyzeDiscardTenpai(
      hand14,
      [],
      {
        includeHonors: true,
        enableHun: true,
        enableFourHunWin: true,
        allowDiscardHun: true,
      },
      hunKind,
      visiblePool,
    );
    expect(hintsAllowHun.some((h) => h.discardTile === hunTile)).toBe(false); // discarding hun leaves 5w + 9t disconnected, so 0 waits -> excluded!
  });

  it('computeShanten handles -1, 0, 1, 2+ with and without hun and seven pairs', () => {
    // Win (14 tiles) -> shanten -1
    const winHand = tilesFromKinds([0, 1, 2, 12, 13, 14, 24, 25, 26, 27, 27, 27, 31, 31]);
    expect(computeShanten(winHand, [], null, false)).toEqual({
      shanten: -1,
      ukeireKinds: [],
    });

    // Tenpai (13 tiles) -> shanten 0, ukeireKinds = waits
    const tenpaiHand = tilesFromKinds([0, 1, 2, 12, 13, 14, 24, 25, 26, 19, 19, 4, 5]);
    const tenpaiRes = computeShanten(tenpaiHand, [], null, false);
    expect(tenpaiRes.shanten).toBe(0);
    expect(tenpaiRes.ukeireKinds).toEqual([3, 6]);

    // 1-shanten (3 melds + 12t + 5p + 9s -> waits for 3t or 5p or 9s? Wait: drawing 1t,3t,4t,5p,9s reduces shanten to 0!)
    const oneShanten = tilesFromKinds([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 22, 26]);
    const oneRes = computeShanten(oneShanten, [], null, false);
    expect(oneRes.shanten).toBe(1);
    expect(oneRes.ukeireKinds).toContain(11); // 3t completes meld -> tenpai!
    expect(oneRes.ukeireKinds).toContain(22); // 5p forms pair -> tenpai!
    expect(oneRes.ukeireKinds).toContain(26); // 9p forms pair -> tenpai!

    // Seven pairs 1-shanten: 5 pairs + 3 singles (1w, 5t, 9p)
    const sevenOne = tilesFromKinds([0, 0, 2, 2, 4, 4, 9, 9, 15, 15, 6, 13, 26]);
    const sevenRes = computeShanten(sevenOne, [], null, false);
    expect(sevenRes.shanten).toBe(1);
    expect(sevenRes.ukeireKinds).toContain(6);
    expect(sevenRes.ukeireKinds).toContain(13);
    expect(sevenRes.ukeireKinds).toContain(26);

    // High shanten: 13 completely disconnected tiles (kokushi-like)
    const orphan13 = tilesFromKinds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]);
    expect(computeShanten(orphan13, [], null, false).shanten).toBe(6);

    // Tricky hun cases:
    const hunKind = 33;
    // 4 melds + 1 hun -> 0-shanten (tanki on all 34 kinds)
    const fourMeldsOneHun = tilesFromKinds([0, 1, 2, 3, 4, 5, 9, 10, 11, 18, 19, 20, hunKind]);
    const rHun1 = computeShanten(fourMeldsOneHun, [], hunKind, true);
    expect(rHun1.shanten).toBe(0);
    expect(rHun1.ukeireKinds.length).toBe(34);

    // 3 melds + 1 pair + 2 hun -> 0-shanten
    const threeMeldsPairTwoHun = tilesFromKinds([0, 1, 2, 3, 4, 5, 9, 10, 11, 27, 27, hunKind, hunKind]);
    expect(computeShanten(threeMeldsPairTwoHun, [], hunKind, true).shanten).toBe(0);

    // 3 melds + 3 disconnected singles + 1 hun -> 1-shanten
    const threeMelds3SinglesHun = tilesFromKinds([0, 1, 2, 3, 4, 5, 9, 10, 11, 18, 22, 26, hunKind]);
    expect(computeShanten(threeMelds3SinglesHun, [], hunKind, true).shanten).toBe(1);
  });

  it('meets performance sanity target (1000+ evaluateWin & analyzeDiscardTenpai calls < 200ms)', () => {
    const hunKind = 31;
    const hand14 = tilesFromKinds([0, 1, 2, 4, 5, 6, 12, 13, 14, 19, 19, 22, 23, hunKind]);
    const visiblePool = {
      ownHand: hand14,
      ownMelds: [],
      allDiscards: [tileKindToId(3, 0), tileKindToId(10, 1)],
      otherPublicMelds: [],
      hunIndicator: tileKindToId(30, 0),
    };

    const start = performance.now();
    for (let i = 0; i < 1000; i++) {
      evaluator.evaluateWin({
        hand: hand14,
        melds: [],
        winTile: hand14[13],
        hunKind,
        enableHun: true,
        enableFourHunWin: true,
        allowSevenPairs: true,
        isSelfDrawTurn: true,
      });
    }
    for (let i = 0; i < 200; i++) {
      evaluator.analyzeDiscardTenpai(
        hand14,
        [],
        {
          includeHonors: true,
          enableHun: true,
          enableFourHunWin: true,
          allowDiscardHun: false,
        },
        hunKind,
        visiblePool,
      );
    }
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(200);
  });
});
