import {
  tileIdToKind,
  type Action,
  type DiscardTenpaiHint,
  type GameState,
  type PlayerPublicView,
  type PlayerView,
  type PublicMeldView,
  type SeatIndex,
  type TenpaiWaitInfo,
  type TileId,
  type TileKind,
} from '../core';
import type { VisibleTilePoolInput } from '../algo/types';
import type { RuleSet } from '../rules/types';
import { getLegalActions } from './action-validator';

export interface ProjectPlayerViewOptions {
  readonly ruleSet?: RuleSet;
  readonly godMode?: boolean;
}

function isRuleSet(value: ProjectPlayerViewOptions | RuleSet): value is RuleSet {
  return 'huEvaluator' in value && 'scoreCalculator' in value;
}

function buildVisibleCountByKind(visiblePool: VisibleTilePoolInput): Map<TileKind, number> {
  const seenTileIds = new Set<TileId>();

  for (const t of visiblePool.ownHand) {
    seenTileIds.add(t);
  }
  for (const m of visiblePool.ownMelds) {
    for (const t of m.tiles) {
      seenTileIds.add(t);
    }
  }
  for (const t of visiblePool.allDiscards) {
    seenTileIds.add(t);
  }
  for (const m of visiblePool.otherPublicMelds) {
    // Strictly never deduct opponent concealed kongs even if caller somehow passed one
    if (m.isConcealed) continue;
    for (const t of m.tiles) {
      seenTileIds.add(t);
    }
  }
  if (visiblePool.hunIndicator !== null) {
    seenTileIds.add(visiblePool.hunIndicator);
  }

  const counts = new Map<TileKind, number>();
  for (const id of seenTileIds) {
    const kind = tileIdToKind(id);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return counts;
}

export function projectPlayerView(
  state: GameState,
  viewerSeat: SeatIndex,
  ruleSetOrOptions: ProjectPlayerViewOptions | RuleSet,
): PlayerView {
  const opts: ProjectPlayerViewOptions = isRuleSet(ruleSetOrOptions)
    ? { ruleSet: ruleSetOrOptions, godMode: false }
    : ruleSetOrOptions;

  const ruleSet = opts.ruleSet;
  const godMode = opts.godMode ?? false;

  const players = state.players.map((player) => {
    const isSelf = player.seat === viewerSeat;
    const melds: PublicMeldView[] = player.melds.map((m) => ({
      type: m.type,
      tiles: !m.isConcealed || isSelf || godMode ? m.tiles.slice() : null,
      tileCount: m.tiles.length,
      claimedTile: m.claimedTile,
      fromSeat: m.fromSeat,
      isConcealed: m.isConcealed,
    }));

    return {
      seat: player.seat,
      wind: state.seatWinds[player.seat],
      isDealer: player.seat === state.dealerSeat,
      handCount: player.hand.length,
      hand: isSelf || godMode ? player.hand.slice() : null,
      melds,
      discards: player.discards.slice(),
      flowers: player.flowers.slice(),
      xiapao: player.xiapao,
      score: player.score,
    } satisfies PlayerPublicView;
  }) as unknown as readonly [
    PlayerPublicView,
    PlayerPublicView,
    PlayerPublicView,
    PlayerPublicView,
  ];

  const legalActions: readonly Action[] = ruleSet
    ? getLegalActions(state, viewerSeat, ruleSet)
    : [];

  let discardTenpaiHints: readonly DiscardTenpaiHint[] = [];
  let currentTenpaiWaits: readonly TenpaiWaitInfo[] = [];

  if (ruleSet && state.phase !== 'xiapao' && state.phase !== 'round_over') {
    const viewer = state.players[viewerSeat];
    const allDiscards = state.players.flatMap((p) => p.discards);
    // Strictly exclude other players' concealed kongs even in godMode (SPEC §2.3 / §4.8 #9)
    const otherPublicMelds = state.players
      .filter((p) => p.seat !== viewerSeat)
      .flatMap((p) => p.melds.filter((m) => !m.isConcealed));

    const visiblePool: VisibleTilePoolInput = {
      ownHand: viewer.hand,
      ownMelds: viewer.melds,
      allDiscards,
      otherPublicMelds,
      hunIndicator: state.hunIndicator,
    };

    const expected14Count = 14 - 3 * viewer.melds.length;
    const expected13Count = 13 - 3 * viewer.melds.length;

    if (
      state.phase === 'playing_turn' &&
      state.turnSeat === viewerSeat &&
      viewer.hand.length === expected14Count
    ) {
      discardTenpaiHints = ruleSet.huEvaluator.analyzeDiscardTenpai(
        viewer.hand,
        viewer.melds,
        state.config,
        state.hunKind,
        visiblePool,
      );
    }

    if (viewer.hand.length === expected13Count) {
      const waitKinds = ruleSet.huEvaluator.findTenpaiWaits(
        viewer.hand,
        viewer.melds,
        state.config,
        state.hunKind,
      );
      if (waitKinds.length > 0) {
        const visibleCounts = buildVisibleCountByKind(visiblePool);
        currentTenpaiWaits = waitKinds.map((tileKind) => ({
          tileKind,
          remainingCount: Math.max(0, 4 - (visibleCounts.get(tileKind) ?? 0)),
        }));
      }
    }
  }

  return {
    viewerSeat,
    godMode,
    roundIndex: state.roundIndex,
    config: state.config,
    phase: state.phase,
    dealerSeat: state.dealerSeat,
    prevalentWind: state.prevalentWind,
    turnSeat: state.turnSeat,
    remainingWallCount: state.wall.length,
    hunIndicator: state.hunIndicator,
    hunKind: state.hunKind,
    players,
    lastDiscard: state.turnContext.lastDiscard ? { ...state.turnContext.lastDiscard } : null,
    pendingAddedKong: state.turnContext.pendingAddedKong
      ? { ...state.turnContext.pendingAddedKong }
      : null,
    legalActions,
    discardTenpaiHints,
    currentTenpaiWaits,
    settlement: state.settlement,
  };
}
