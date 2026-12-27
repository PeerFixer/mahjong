import {
  tileIdToKind,
  tileKindToId,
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
  type WinType,
} from '../core';
import type { VisibleTilePoolInput } from '../algo/types';
import type { RuleSet, WinContext } from '../rules/types';
import { countVisibleTableCopies, getLegalActions } from './action-validator';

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

function removeOneTile(tiles: readonly TileId[], target: TileId): TileId[] {
  const idx = tiles.indexOf(target);
  if (idx === -1) return tiles.slice();
  return [...tiles.slice(0, idx), ...tiles.slice(idx + 1)];
}

function pickSyntheticWinTile(
  kind: TileKind,
  usedTileIds: ReadonlySet<TileId>,
  ownHandAndMeldIds: ReadonlySet<TileId>,
): TileId {
  for (let copy = 0; copy < 4; copy++) {
    const candidate = tileKindToId(kind, copy);
    if (!usedTileIds.has(candidate)) {
      return candidate;
    }
  }
  for (let copy = 0; copy < 4; copy++) {
    const candidate = tileKindToId(kind, copy);
    if (!ownHandAndMeldIds.has(candidate)) {
      return candidate;
    }
  }
  return tileKindToId(kind, 0);
}

function compareEnrichedWaits(a: TenpaiWaitInfo, b: TenpaiWaitInfo): number {
  const aMeets = a.meetsMinFan ? 1 : 0;
  const bMeets = b.meetsMinFan ? 1 : 0;
  if (aMeets !== bMeets) return bMeets - aMeets;
  if (a.remainingCount !== b.remainingCount) return b.remainingCount - a.remainingCount;
  const aMaxFan = Math.max(a.selfDrawFan ?? 0, a.discardWinFan ?? 0);
  const bMaxFan = Math.max(b.selfDrawFan ?? 0, b.discardWinFan ?? 0);
  if (aMaxFan !== bMaxFan) return bMaxFan - aMaxFan;
  return a.tileKind - b.tileKind;
}

function enrichWaitsWithFanEstimates(params: {
  readonly state: GameState;
  readonly viewerSeat: SeatIndex;
  readonly ruleSet: RuleSet;
  readonly hand13: readonly TileId[];
  readonly waits: readonly TenpaiWaitInfo[];
  readonly visiblePool: VisibleTilePoolInput;
  readonly pendingDiscardTile?: TileId;
}): readonly TenpaiWaitInfo[] {
  const { state, viewerSeat, ruleSet, hand13, waits, visiblePool, pendingDiscardTile } = params;
  const rawEstimateWaitFan = ruleSet.scoreCalculator.estimateWaitFan;
  if (!rawEstimateWaitFan || waits.length === 0) {
    return waits;
  }
  const estimateWaitFan = rawEstimateWaitFan.bind(ruleSet.scoreCalculator);

  const viewer = state.players[viewerSeat];
  const ownHandAndMeldIds = new Set<TileId>(hand13);
  for (const m of viewer.melds) {
    for (const t of m.tiles) ownHandAndMeldIds.add(t);
  }

  const usedTileIds = new Set<TileId>(ownHandAndMeldIds);
  for (const t of visiblePool.allDiscards) usedTileIds.add(t);
  for (const m of visiblePool.otherPublicMelds) {
    if (m.isConcealed) continue;
    for (const t of m.tiles) usedTileIds.add(t);
  }
  if (visiblePool.hunIndicator !== null) {
    usedTileIds.add(visiblePool.hunIndicator);
  }
  if (pendingDiscardTile !== undefined) {
    usedTileIds.add(pendingDiscardTile);
  }

  const isConcealedHand = viewer.melds.every((m) => m.isConcealed);
  const isDealer = viewerSeat === state.dealerSeat;
  const seatWind = state.seatWinds[viewerSeat];
  const flowerCount = viewer.flowers.length;
  const isLastWallTile = state.wall.length === 0;
  const defaultLoserSeat = ((viewerSeat + 3) % 4) as SeatIndex;

  const enriched = waits.map((wait): TenpaiWaitInfo => {
    const winTile = pickSyntheticWinTile(wait.tileKind, usedTileIds, ownHandAndMeldIds);
    const candidateHand = [...hand13, winTile];

    // Strictly count only publicly visible table copies (discards + non-concealed melds + hunIndicator)
    const baseVisibleTableCopies = countVisibleTableCopies(state, wait.tileKind);
    const extraFromPendingDiscard =
      pendingDiscardTile !== undefined && tileIdToKind(pendingDiscardTile) === wait.tileKind
        ? 1
        : 0;
    const isLastAvailableCopy = baseVisibleTableCopies + extraFromPendingDiscard === 3;

    const buildTempCtx = (winType: WinType): WinContext => {
      const isSelfDraw = winType === 'self_draw';
      const evaluation = ruleSet.huEvaluator.evaluateWin({
        hand: candidateHand,
        melds: viewer.melds,
        winTile,
        hunKind: state.hunKind,
        enableHun: state.config.enableHun,
        enableFourHunWin: state.config.enableFourHunWin,
        allowSevenPairs: viewer.melds.length === 0,
        isSelfDrawTurn: isSelfDraw,
      });

      return {
        winnerSeat: viewerSeat,
        winType,
        winTile,
        loserSeat: isSelfDraw ? undefined : defaultLoserSeat,
        hand: candidateHand,
        melds: viewer.melds,
        evaluation,
        isDealer,
        dealerSeat: state.dealerSeat,
        prevalentWind: state.prevalentWind,
        seatWind,
        isTianHu: false,
        isGangKai: false,
        isRobbingKong: false,
        isLastWallTile,
        isLastAvailableCopy,
        isConcealedHand,
        flowerCount,
      };
    };

    const selfDrawEst = estimateWaitFan(buildTempCtx('self_draw'), state.config);
    const discardWinEst = estimateWaitFan(buildTempCtx('discard_win'), state.config);
    const meetsMinFan = selfDrawEst.meetsMinFan || discardWinEst.meetsMinFan;

    return {
      ...wait,
      meetsMinFan,
      selfDrawFan: selfDrawEst.baseFan,
      discardWinFan: discardWinEst.baseFan,
      selfDrawMeetsMinFan: selfDrawEst.meetsMinFan,
      discardWinMeetsMinFan: discardWinEst.meetsMinFan,
    };
  });

  return enriched.sort(compareEnrichedWaits);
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
    const hasFanEstimator = ruleSet.scoreCalculator.estimateWaitFan !== undefined;

    if (
      state.phase === 'playing_turn' &&
      state.turnSeat === viewerSeat &&
      viewer.hand.length === expected14Count
    ) {
      const rawHints = ruleSet.huEvaluator.analyzeDiscardTenpai(
        viewer.hand,
        viewer.melds,
        state.config,
        state.hunKind,
        visiblePool,
      );

      if (hasFanEstimator) {
        const filteredHints: DiscardTenpaiHint[] = [];
        for (const hint of rawHints) {
          const hand13 = removeOneTile(viewer.hand, hint.discardTile);
          const enrichedWaits = enrichWaitsWithFanEstimates({
            state,
            viewerSeat,
            ruleSet,
            hand13,
            waits: hint.waits,
            visiblePool,
            pendingDiscardTile: hint.discardTile,
          });
          if (enrichedWaits.some((w) => w.meetsMinFan === true)) {
            filteredHints.push({
              ...hint,
              waits: enrichedWaits,
            });
          }
        }
        discardTenpaiHints = filteredHints;
      } else {
        discardTenpaiHints = rawHints;
      }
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
        const rawWaits: TenpaiWaitInfo[] = waitKinds.map((tileKind) => ({
          tileKind,
          remainingCount: Math.max(0, 4 - (visibleCounts.get(tileKind) ?? 0)),
        }));

        currentTenpaiWaits = hasFanEstimator
          ? enrichWaitsWithFanEstimates({
              state,
              viewerSeat,
              ruleSet,
              hand13: viewer.hand,
              waits: rawWaits,
              visiblePool,
            })
          : rawWaits;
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
