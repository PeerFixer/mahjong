import {
  compareTileIds,
  getTileInfo,
  tileIdToKind,
  type Action,
  type GameState,
  type PendingClaimWindow,
  type SeatIndex,
  type TileId,
} from '../core';
import type { RuleSet } from '../rules/types';
import { buildWinContext, hasPostMeldDiscardOption } from './action-validator';

export type ClaimCandidatesMap = Readonly<Partial<Record<SeatIndex, readonly Action[]>>>;

export type ClaimResolution =
  | { readonly kind: 'win'; readonly actions: readonly Extract<Action, { type: 'hu' }>[] }
  | {
      readonly kind: 'meld';
      readonly action: Extract<Action, { type: 'exposed_kong' | 'peng' | 'chi' }>;
    }
  | { readonly kind: 'all_passed' };

export type ResolveClaimResult =
  | { readonly ready: false }
  | { readonly ready: true; readonly resolution: ClaimResolution };

function getActionPriority(type: Action['type']): number {
  switch (type) {
    case 'hu':
      return 3;
    case 'exposed_kong':
    case 'peng':
      return 2;
    case 'chi':
      return 1;
    default:
      return 0;
  }
}

export function buildDiscardClaimCandidates(
  state: GameState,
  discardSeat: SeatIndex,
  tile: TileId,
  ruleSet: RuleSet,
): ClaimCandidatesMap {
  const eligible: Partial<Record<SeatIndex, readonly Action[]>> = {};
  const kind = tileIdToKind(tile);
  const tileInfo = getTileInfo(tile);

  for (let offset = 1; offset <= 3; offset++) {
    const seat = ((discardSeat + offset) % 4) as SeatIndex;
    const player = state.players[seat];
    const actions: Action[] = [];

    // 1. Hu
    if (
      state.config.winMode === 'allow_discard' &&
      !(state.config.enablePassRestriction && player.passState.cannotHu)
    ) {
      const candidateHand = [...player.hand, tile];
      const evaluation = ruleSet.huEvaluator.evaluateWin({
        hand: candidateHand,
        melds: player.melds,
        winTile: tile,
        hunKind: state.hunKind,
        enableHun: state.config.enableHun,
        enableFourHunWin: state.config.enableFourHunWin,
        allowSevenPairs: player.melds.length === 0,
        isSelfDrawTurn: false,
      });

      if (evaluation.canHu) {
        const ctx = buildWinContext({
          state,
          winnerSeat: seat,
          winType: 'discard_win',
          winTile: tile,
          loserSeat: discardSeat,
          hand: candidateHand,
          melds: player.melds,
          evaluation,
        });
        if (ruleSet.scoreCalculator.meetsMinWinThreshold(ctx, state.config)) {
          actions.push({ type: 'hu', seat });
        }
      }
    }

    const sameKindTiles = player.hand
      .filter((t) => tileIdToKind(t) === kind)
      .slice()
      .sort(compareTileIds);

    // 2. Exposed Kong (requires wall.length > 0)
    if (state.wall.length > 0 && sameKindTiles.length >= 3) {
      const useTiles: readonly [TileId, TileId, TileId] = [
        sameKindTiles[0],
        sameKindTiles[1],
        sameKindTiles[2],
      ];
      if (ruleSet.canMeldWithTiles(state, seat, [tile, ...useTiles])) {
        actions.push({
          type: 'exposed_kong',
          seat,
          targetTile: tile,
          useTiles,
        });
      }
    }

    // 3. Peng
    if (
      !(state.config.enablePassRestriction && player.passState.passedPengKinds.includes(kind)) &&
      sameKindTiles.length >= 2
    ) {
      const useTiles: readonly [TileId, TileId] = [sameKindTiles[0], sameKindTiles[1]];
      if (
        ruleSet.canMeldWithTiles(state, seat, [tile, ...useTiles]) &&
        hasPostMeldDiscardOption(state, seat, useTiles, ruleSet)
      ) {
        actions.push({
          type: 'peng',
          seat,
          targetTile: tile,
          useTiles,
        });
      }
    }

    // 4. Chi (next player only, non-honor/non-flower)
    if (state.config.allowChi && offset === 1 && !tileInfo.isHonor && !tileInfo.isFlower) {
      const suitBase = Math.floor(kind / 9) * 9;
      const rank0 = kind - suitBase; // 0..8
      const patterns: readonly [number, number][] = [
        [rank0 - 2, rank0 - 1],
        [rank0 - 1, rank0 + 1],
        [rank0 + 1, rank0 + 2],
      ];

      for (const [r1, r2] of patterns) {
        if (r1 < 0 || r1 > 8 || r2 < 0 || r2 > 8) continue;
        const k1 = suitBase + r1;
        const k2 = suitBase + r2;
        const t1 = player.hand.filter((t) => tileIdToKind(t) === k1).sort(compareTileIds)[0];
        const t2 = player.hand.filter((t) => tileIdToKind(t) === k2).sort(compareTileIds)[0];
        if (t1 !== undefined && t2 !== undefined) {
          if (
            ruleSet.canMeldWithTiles(state, seat, [tile, t1, t2]) &&
            hasPostMeldDiscardOption(state, seat, [t1, t2], ruleSet)
          ) {
            actions.push({
              type: 'chi',
              seat,
              targetTile: tile,
              useTiles: [t1, t2],
            });
          }
        }
      }
    }

    if (actions.length > 0) {
      actions.push({ type: 'pass', seat });
      eligible[seat] = actions;
    }
  }

  return eligible;
}

export function buildRobKongCandidates(
  state: GameState,
  actorSeat: SeatIndex,
  tile: TileId,
  ruleSet: RuleSet,
): ClaimCandidatesMap {
  if (!state.config.allowRobbingKong) {
    return {};
  }

  const eligible: Partial<Record<SeatIndex, readonly Action[]>> = {};

  for (let offset = 1; offset <= 3; offset++) {
    const seat = ((actorSeat + offset) % 4) as SeatIndex;
    const player = state.players[seat];

    if (state.config.enablePassRestriction && player.passState.cannotHu) {
      continue;
    }

    const candidateHand = [...player.hand, tile];
    const evaluation = ruleSet.huEvaluator.evaluateWin({
      hand: candidateHand,
      melds: player.melds,
      winTile: tile,
      hunKind: state.hunKind,
      enableHun: state.config.enableHun,
      enableFourHunWin: state.config.enableFourHunWin,
      allowSevenPairs: player.melds.length === 0,
      isSelfDrawTurn: false,
    });

    if (evaluation.canHu) {
      const ctx = buildWinContext({
        state,
        winnerSeat: seat,
        winType: 'robbing_kong',
        winTile: tile,
        loserSeat: actorSeat,
        hand: candidateHand,
        melds: player.melds,
        evaluation,
      });
      if (ruleSet.scoreCalculator.meetsMinWinThreshold(ctx, state.config)) {
        eligible[seat] = [
          { type: 'hu', seat },
          { type: 'pass', seat },
        ];
      }
    }
  }

  return eligible;
}

export function resolveClaimWindow(
  pendingClaim: PendingClaimWindow,
  allowMultiWin: boolean,
): ResolveClaimResult {
  const ccwSeats: SeatIndex[] = [];
  for (let offset = 1; offset <= 3; offset++) {
    const seat = ((pendingClaim.sourceSeat + offset) % 4) as SeatIndex;
    const eligible = pendingClaim.eligibleActions[seat];
    if (eligible && eligible.length > 0) {
      ccwSeats.push(seat);
    }
  }

  const unsubmittedSeats = ccwSeats.filter((s) => pendingClaim.submitted[s] === undefined);

  const submittedHu: Extract<Action, { type: 'hu' }>[] = [];
  let submittedMeldMajor: Extract<Action, { type: 'exposed_kong' | 'peng' }> | null = null;
  let submittedChi: Extract<Action, { type: 'chi' }> | null = null;
  let maxSubmittedPriority = 0;

  for (const seat of ccwSeats) {
    const sub = pendingClaim.submitted[seat];
    if (!sub) continue;
    const prio = getActionPriority(sub.type);
    if (prio > maxSubmittedPriority) {
      maxSubmittedPriority = prio;
    }
    if (sub.type === 'hu') {
      submittedHu.push(sub);
    } else if (sub.type === 'exposed_kong' || sub.type === 'peng') {
      submittedMeldMajor = sub;
    } else if (sub.type === 'chi') {
      submittedChi = sub;
    }
  }

  if (unsubmittedSeats.length > 0) {
    if (maxSubmittedPriority === 0) {
      // Only 'pass' submitted so far while some eligible seats have not responded yet.
      return { ready: false };
    }

    if (maxSubmittedPriority === 3) {
      if (allowMultiWin) {
        const anotherCanHu = unsubmittedSeats.some((s) =>
          (pendingClaim.eligibleActions[s] ?? []).some((a) => a.type === 'hu'),
        );
        if (anotherCanHu) return { ready: false };
      } else {
        const closestWinnerSeat = submittedHu[0].seat;
        const closestWinnerIdx = ccwSeats.indexOf(closestWinnerSeat);
        const closerCanHu = unsubmittedSeats.some((s) => {
          const idx = ccwSeats.indexOf(s);
          return (
            idx < closestWinnerIdx &&
            (pendingClaim.eligibleActions[s] ?? []).some((a) => a.type === 'hu')
          );
        });
        if (closerCanHu) return { ready: false };
      }
    } else if (maxSubmittedPriority === 2) {
      // At most one seat can peng/exposed_kong on the same tile; only unsubmitted 'hu' can outrank it.
      const unsubmittedCanHu = unsubmittedSeats.some((s) =>
        (pendingClaim.eligibleActions[s] ?? []).some((a) => a.type === 'hu'),
      );
      if (unsubmittedCanHu) return { ready: false };
    } else if (maxSubmittedPriority === 1) {
      // Chi can be outranked by hu, exposed_kong, or peng.
      const unsubmittedHigher = unsubmittedSeats.some((s) =>
        (pendingClaim.eligibleActions[s] ?? []).some((a) => getActionPriority(a.type) >= 2),
      );
      if (unsubmittedHigher) return { ready: false };
    }
  }

  if (submittedHu.length > 0) {
    return {
      ready: true,
      resolution: {
        kind: 'win',
        actions: allowMultiWin ? submittedHu : [submittedHu[0]],
      },
    };
  }

  if (submittedMeldMajor) {
    return {
      ready: true,
      resolution: {
        kind: 'meld',
        action: submittedMeldMajor,
      },
    };
  }

  if (submittedChi) {
    return {
      ready: true,
      resolution: {
        kind: 'meld',
        action: submittedChi,
      },
    };
  }

  return {
    ready: true,
    resolution: {
      kind: 'all_passed',
    },
  };
}
