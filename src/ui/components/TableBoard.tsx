import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  resolveMinFan,
  type Action,
  type PlayerPublicView,
  type PlayerView,
  type SeatIndex,
  type TileId,
} from '../../core';
import type { RoomStateView } from '../../protocol';
import {
  formatPrevalentWind,
  formatSeatLabel,
  formatTileKindName,
  formatTileName,
  formatWind,
  sortHandTiles,
} from '../utils/format';
import { ActionBar } from './ActionBar';
import {
  ActionEffectOverlay,
  type ActionEffectItem,
  type ActionEffectKind,
  type ActionEffectPosition,
} from './ActionEffectOverlay';
import { TenpaiOverlay } from './TenpaiOverlay';
import { TileView } from './TileView';

export interface TableBoardProps {
  view: PlayerView;
  roomState?: RoomStateView | null;
  mySeat?: SeatIndex | null;
  godModeAllowed?: boolean;
  isAiThinking?: boolean;
  isReplayMode?: boolean;
  selectedTile: TileId | null;
  hoveredTile: TileId | null;
  audioControlSlot?: React.ReactNode;
  musicControlSlot?: React.ReactNode;
  onSelectTile?: (tile: TileId | null) => void;
  onHoverTile?: (tile: TileId | null) => void;
  onDiscardTile?: (tile: TileId) => void;
  onAction?: (action: Action) => void;
  onToggleGodMode?: () => void;
  onTakeoverSeat?: (seat: SeatIndex) => void;
  onResetToSetup?: () => void;
  onLeaveRoom?: () => void;
  onOpenSettlement?: () => void;
}

export const TableBoard: React.FC<TableBoardProps> = ({
  view,
  roomState = null,
  mySeat = null,
  godModeAllowed = false,
  isAiThinking = false,
  isReplayMode = false,
  selectedTile,
  hoveredTile,
  audioControlSlot,
  musicControlSlot,
  onSelectTile,
  onHoverTile,
  onDiscardTile,
  onAction,
  onToggleGodMode,
  onTakeoverSeat,
  onResetToSetup,
  onLeaveRoom,
  onOpenSettlement,
}) => {
  const legalDiscardSet = useMemo(() => {
    const set = new Set<TileId>();
    for (const action of view.legalActions) {
      if (action.type === 'discard') {
        set.add(action.tile);
      }
    }
    return set;
  }, [view.legalActions]);

  const discardTenpaiMap = useMemo(() => {
    const map = new Map<TileId, (typeof view.discardTenpaiHints)[number]>();
    for (const hint of view.discardTenpaiHints) {
      map.set(hint.discardTile, hint);
    }
    return map;
  }, [view.discardTenpaiHints]);

  const canHumanDiscard = !isReplayMode && legalDiscardSet.size > 0;

  // Determine Tenpai overlay data (hovered/selected discard candidate takes priority over currentTenpaiWaits)
  const previewTile = hoveredTile ?? selectedTile;
  const previewHint =
    canHumanDiscard && previewTile !== null ? discardTenpaiMap.get(previewTile) : undefined;

  const activeTenpaiWaits = previewHint
    ? previewHint.waits
    : view.currentTenpaiWaits;
  const activeTenpaiMode = previewHint ? 'preview' : 'active';

  const bottomSeat = view.viewerSeat;
  const rightSeat = ((view.viewerSeat + 1) % 4) as SeatIndex;
  const topSeat = ((view.viewerSeat + 2) % 4) as SeatIndex;
  const leftSeat = ((view.viewerSeat + 3) % 4) as SeatIndex;

  const p0 = view.players[bottomSeat];
  const p1 = view.players[rightSeat];
  const p2 = view.players[topSeat];
  const p3 = view.players[leftSeat];

  const getDisplayName = (seat: SeatIndex): string => {
    const seatInfo = roomState?.seats[seat];
    if (seatInfo?.name) {
      return !isReplayMode && seat === view.viewerSeat
        ? `${seatInfo.name} (我)`
        : seatInfo.name;
    }
    return seat === view.viewerSeat
      ? `玩家${seat + 1} (我)`
      : formatSeatLabel(seat, view.viewerSeat);
  };

  // Custom hand ordering & long-press drag state for the bottom player
  const LONG_PRESS_MS = 220;
  const MOVE_CANCEL_PX = 8;
  const TURN_COUNTDOWN_SECONDS = 15;

  const [customHandOrder, setCustomHandOrder] = useState<TileId[] | null>(null);
  const [mergedDrawnTileId, setMergedDrawnTileId] = useState<TileId | null>(null);
  const [justSorted, setJustSorted] = useState(false);
  const [turnCountdown, setTurnCountdown] = useState<number>(TURN_COUNTDOWN_SECONDS);
  const [dragState, setDragState] = useState<{
    tileId: TileId;
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  const shouldSeparateDrawn =
    p0.hand !== null &&
    p0.hand.length % 3 === 2 &&
    view.turnSeat === p0.seat &&
    view.phase === 'playing_turn';
  const freshDrawnId =
    shouldSeparateDrawn && p0.hand !== null ? p0.hand[p0.hand.length - 1] : null;

  const handleAutoSort = useCallback(() => {
    setCustomHandOrder(null);
    setMergedDrawnTileId(freshDrawnId);
    setJustSorted(true);
    window.setTimeout(() => setJustSorted(false), 600);
  }, [freshDrawnId]);

  const tileRefs = useRef<Map<TileId, HTMLDivElement>>(new Map());
  const pressTimerRef = useRef<number | null>(null);
  const pendingPressRef = useRef<{
    tileId: TileId;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const clearPendingPress = useCallback(() => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    pendingPressRef.current = null;
  }, []);

  // Reset custom hand order on new round or replay mode switch
  useEffect(() => {
    setCustomHandOrder(null);
    setMergedDrawnTileId(null);
    setDragState(null);
    clearPendingPress();
  }, [view.roundIndex, isReplayMode, clearPendingPress]);

  // Reset merged drawn tile state whenever a new tile is drawn or discarded
  useEffect(() => {
    setMergedDrawnTileId((prev) => (prev !== null && prev === freshDrawnId ? prev : null));
  }, [freshDrawnId]);

  // Cancel active drag if the dragged tile is no longer in hand
  useEffect(() => {
    if (dragState && (!p0.hand || !p0.hand.includes(dragState.tileId))) {
      setDragState(null);
    }
  }, [dragState, p0.hand]);

  const totalDiscards =
    p0.discards.length + p1.discards.length + p2.discards.length + p3.discards.length;

  // Action callout visual effects (吃 / 碰 / 杠 / 胡 / 流局) & lightweight flower replacement toasts
  const ACTION_EFFECT_DURATION_MS = 1480;
  const FLOWER_TOAST_DURATION_MS = 1900;
  const [activeEffects, setActiveEffects] = useState<ActionEffectItem[]>([]);
  const [flowerToasts, setFlowerToasts] = useState<
    Array<{
      readonly id: number;
      readonly seat: SeatIndex;
      readonly actorName: string;
      readonly newFlowers: readonly TileId[];
      readonly totalCount: number;
    }>
  >([]);
  const prevViewRef = useRef<PlayerView | null>(null);
  const effectSeqRef = useRef(0);
  const effectTimersRef = useRef<Map<number, number>>(new Map());
  const flowerToastTimersRef = useRef<Map<number, number>>(new Map());
  const announcedPendingKongRef = useRef<string | null>(null);

  const clearAllActionEffects = useCallback(() => {
    for (const timer of effectTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    effectTimersRef.current.clear();
    for (const timer of flowerToastTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    flowerToastTimersRef.current.clear();
    announcedPendingKongRef.current = null;
    setActiveEffects([]);
    setFlowerToasts([]);
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of effectTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      effectTimersRef.current.clear();
      for (const timer of flowerToastTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      flowerToastTimersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const prev = prevViewRef.current;
    prevViewRef.current = view;

    const resolveSeatName = (seat: SeatIndex): string => {
      const seatInfo = roomState?.seats[seat];
      if (seatInfo?.name) {
        return !isReplayMode && seat === view.viewerSeat
          ? `${seatInfo.name} (我)`
          : seatInfo.name;
      }
      return seat === view.viewerSeat
        ? `玩家${seat + 1} (我)`
        : formatSeatLabel(seat, view.viewerSeat);
    };

    // Detect opening auto-replaced flowers on initial render or new round start
    const isNewRoundOrFirst = !prev || prev.roundIndex !== view.roundIndex;
    const prevFlowerTotal = prev
      ? prev.players.reduce((sum, p) => sum + p.flowers.length, 0)
      : 0;
    const nextFlowerTotal = view.players.reduce((sum, p) => sum + p.flowers.length, 0);

    if (prev) {
      const prevMeldTotal = prev.players.reduce((sum, p) => sum + p.melds.length, 0);
      const nextMeldTotal = view.players.reduce((sum, p) => sum + p.melds.length, 0);
      if (
        prev.roundIndex !== view.roundIndex ||
        view.remainingWallCount > prev.remainingWallCount ||
        nextMeldTotal < prevMeldTotal ||
        nextFlowerTotal < prevFlowerTotal
      ) {
        clearAllActionEffects();
        if (prev.roundIndex === view.roundIndex) {
          return;
        }
      }
    }

    // Spawn lightweight flower replacement toasts (both opening auto-flowers and in-turn flowers)
    const spawnedFlowers: Array<{
      readonly id: number;
      readonly seat: SeatIndex;
      readonly actorName: string;
      readonly newFlowers: readonly TileId[];
      readonly totalCount: number;
    }> = [];
    for (let s = 0; s < 4; s += 1) {
      const seat = s as SeatIndex;
      const prevLen = isNewRoundOrFirst ? 0 : prev.players[seat].flowers.length;
      const nextFlowers = view.players[seat].flowers;
      if (nextFlowers.length > prevLen) {
        effectSeqRef.current += 1;
        spawnedFlowers.push({
          id: effectSeqRef.current,
          seat,
          actorName: resolveSeatName(seat),
          newFlowers: nextFlowers.slice(prevLen),
          totalCount: nextFlowers.length,
        });
      }
    }

    if (spawnedFlowers.length > 0) {
      setFlowerToasts((current) => [...current, ...spawnedFlowers].slice(-4));
      for (const toast of spawnedFlowers) {
        const timer = window.setTimeout(() => {
          flowerToastTimersRef.current.delete(toast.id);
          setFlowerToasts((current) => current.filter((t) => t.id !== toast.id));
        }, FLOWER_TOAST_DURATION_MS);
        flowerToastTimersRef.current.set(toast.id, timer);
      }
    }

    if (!prev || prev.roundIndex !== view.roundIndex) return;

    const resolveSeatPosition = (seat: SeatIndex): ActionEffectPosition => {
      if (seat === view.viewerSeat) return 'bottom';
      if (seat === ((view.viewerSeat + 1) % 4)) return 'right';
      if (seat === ((view.viewerSeat + 2) % 4)) return 'top';
      return 'left';
    };

    const spawned: ActionEffectItem[] = [];
    const pushEffect = (
      kind: ActionEffectKind,
      seat: SeatIndex | null,
      tileId?: TileId,
      meldIndex?: number,
    ) => {
      effectSeqRef.current += 1;
      spawned.push({
        id: effectSeqRef.current,
        kind,
        seat,
        actorName: seat !== null ? resolveSeatName(seat) : null,
        position: seat !== null ? resolveSeatPosition(seat) : 'center',
        tileId,
        meldIndex,
      });
    };

    // 1. Detect newly declared pending added kong (补杠宣告)
    if (
      view.pendingAddedKong &&
      (!prev.pendingAddedKong ||
        prev.pendingAddedKong.seat !== view.pendingAddedKong.seat ||
        prev.pendingAddedKong.tile !== view.pendingAddedKong.tile)
    ) {
      const key = `${view.pendingAddedKong.seat}:${view.pendingAddedKong.tile}`;
      announcedPendingKongRef.current = key;
      const pengIdx = view.players[view.pendingAddedKong.seat].melds.findIndex(
        (m) => m.type === 'peng' && m.tiles !== null && m.tiles.some((t) => Math.floor(t / 4) === Math.floor(view.pendingAddedKong!.tile / 4)),
      );
      pushEffect(
        'added_kong',
        view.pendingAddedKong.seat,
        view.pendingAddedKong.tile,
        pengIdx >= 0 ? pengIdx : undefined,
      );
    }

    // 2. Detect newly added melds or peng -> added_kong upgrades
    for (let s = 0; s < 4; s += 1) {
      const seat = s as SeatIndex;
      const prevMelds = prev.players[seat].melds;
      const nextMelds = view.players[seat].melds;

      // Check existing melds upgraded from peng to added_kong
      const sharedLen = Math.min(prevMelds.length, nextMelds.length);
      for (let i = 0; i < sharedLen; i += 1) {
        if (prevMelds[i].type === 'peng' && nextMelds[i].type === 'added_kong') {
          const tileId = nextMelds[i].claimedTile ?? nextMelds[i].tiles?.[0];
          const pendingKey = tileId !== undefined ? `${seat}:${tileId}` : null;
          if (pendingKey && announcedPendingKongRef.current === pendingKey) {
            announcedPendingKongRef.current = null;
          } else {
            pushEffect('added_kong', seat, tileId, i);
          }
        }
      }

      // Check newly appended melds
      for (let i = prevMelds.length; i < nextMelds.length; i += 1) {
        const meld = nextMelds[i];
        const tileId =
          meld.type === 'concealed_kong'
            ? meld.tiles?.[0]
            : (meld.claimedTile ?? meld.tiles?.[0]);
        pushEffect(meld.type, seat, tileId, i);
      }
    }

    // 3. Detect round win / draw (胡 / 自摸 / 抢杠胡 / 流局)
    if (prev.phase !== 'round_over' && view.phase === 'round_over' && view.settlement) {
      announcedPendingKongRef.current = null;
      if (view.settlement.outcome === 'win' && view.settlement.winners.length > 0) {
        const winKind: ActionEffectKind =
          view.settlement.winType === 'self_draw'
            ? 'self_draw'
            : view.settlement.winType === 'robbing_kong'
              ? 'robbing_kong'
              : 'discard_win';
        for (const winner of view.settlement.winners) {
          pushEffect(winKind, winner.seat, winner.winTile);
        }
      } else if (view.settlement.outcome === 'draw') {
        pushEffect('draw', null);
      }
    }

    if (spawned.length === 0) return;

    setActiveEffects((current) => {
      const replacedSeats = new Set(spawned.map((e) => e.seat));
      const kept = current.filter((item) => !replacedSeats.has(item.seat));
      return [...kept, ...spawned];
    });

    for (const item of spawned) {
      const timer = window.setTimeout(() => {
        effectTimersRef.current.delete(item.id);
        setActiveEffects((current) => current.filter((e) => e.id !== item.id));
      }, ACTION_EFFECT_DURATION_MS);
      effectTimersRef.current.set(item.id, timer);
    }
  }, [view, roomState, isReplayMode, clearAllActionEffects]);

  // Reset & tick turn countdown timer for center compass
  useEffect(() => {
    setTurnCountdown(TURN_COUNTDOWN_SECONDS);
    if (isReplayMode || view.phase === 'round_over') return;
    const timer = window.setInterval(() => {
      setTurnCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [view.turnSeat, view.phase, view.roundIndex, totalDiscards, isReplayMode]);

  const effectiveLastId =
    freshDrawnId !== null && freshDrawnId !== mergedDrawnTileId ? freshDrawnId : null;

  const bottomHandLayout = useMemo(() => {
    if (p0.hand === null) {
      return { sorted: [] as TileId[], drawnTile: null as TileId | null };
    }

    if (customHandOrder === null) {
      return sortHandTiles(p0.hand, view.hunKind, effectiveLastId);
    }

    const handSet = new Set(p0.hand);
    const hasFreshDrawnTile =
      effectiveLastId !== null && !customHandOrder.includes(effectiveLastId);
    const drawnTile = hasFreshDrawnTile ? effectiveLastId : null;

    const ordered = customHandOrder.filter(
      (tid) => handSet.has(tid) && tid !== drawnTile,
    );
    const orderedSet = new Set(ordered);
    for (const tid of p0.hand) {
      if (tid !== drawnTile && !orderedSet.has(tid)) {
        ordered.push(tid);
      }
    }

    return { sorted: ordered, drawnTile };
  }, [p0.hand, view.hunKind, customHandOrder, effectiveLastId]);

  const hasUnsortedOrUnmerged =
    customHandOrder !== null || effectiveLastId !== null;

  const bottomHandOrderRef = useRef<TileId[]>([]);
  bottomHandOrderRef.current =
    bottomHandLayout.drawnTile !== null
      ? [...bottomHandLayout.sorted, bottomHandLayout.drawnTile]
      : [...bottomHandLayout.sorted];

  const handleTileClick = (tile: TileId) => {
    if (suppressClickRef.current) return;
    if (!canHumanDiscard || !legalDiscardSet.has(tile)) return;
    if (selectedTile === tile) {
      onDiscardTile?.(tile);
      onSelectTile?.(null);
    } else {
      onSelectTile?.(tile);
    }
  };

  const handleTilePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    tid: TileId,
  ) => {
    if (isReplayMode || e.button !== 0 || p0.hand === null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;

    clearPendingPress();
    pendingPressRef.current = {
      tileId: tid,
      startX: e.clientX,
      startY: e.clientY,
      offsetX,
      offsetY,
    };

    pressTimerRef.current = window.setTimeout(() => {
      const pending = pendingPressRef.current;
      if (!pending) return;
      pressTimerRef.current = null;
      pendingPressRef.current = null;
      suppressClickRef.current = true;

      // Snapshot current visual order so dragging works seamlessly across all tiles
      setCustomHandOrder([...bottomHandOrderRef.current]);
      onSelectTile?.(null);
      onHoverTile?.(null);
      setDragState({
        tileId: pending.tileId,
        x: pending.startX,
        y: pending.startY,
        offsetX: pending.offsetX,
        offsetY: pending.offsetY,
      });
    }, LONG_PRESS_MS);
  };

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (pendingPressRef.current) {
        const dx = e.clientX - pendingPressRef.current.startX;
        const dy = e.clientY - pendingPressRef.current.startY;
        if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) {
          clearPendingPress();
        }
        return;
      }

      if (!dragState) return;

      setDragState((prev) =>
        prev ? { ...prev, x: e.clientX, y: e.clientY } : null,
      );

      const currentOrder = bottomHandOrderRef.current;
      const currentIdx = currentOrder.indexOf(dragState.tileId);
      if (currentIdx === -1) return;

      // Find which tile slot the pointer is currently over
      let targetIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < currentOrder.length; i++) {
        const el = tileRefs.current.get(currentOrder[i]);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const inX = e.clientX >= rect.left - 3 && e.clientX <= rect.right + 3;
        const inY = e.clientY >= rect.top - 24 && e.clientY <= rect.bottom + 24;
        if (inX && inY) {
          targetIdx = i;
          break;
        }
        // Fallback: closest tile on the same horizontal band if dragged slightly outside
        const midX = rect.left + rect.width / 2;
        const midY = rect.top + rect.height / 2;
        const dist = Math.hypot(e.clientX - midX, (e.clientY - midY) * 2);
        if (dist < bestDist) {
          bestDist = dist;
          targetIdx = i;
        }
      }

      if (targetIdx !== -1 && targetIdx !== currentIdx) {
        setCustomHandOrder((prev) => {
          const base = prev ? [...bottomHandOrderRef.current] : [...currentOrder];
          const from = base.indexOf(dragState.tileId);
          if (from === -1 || from === targetIdx) return prev;
          const [moved] = base.splice(from, 1);
          base.splice(targetIdx, 0, moved);
          return base;
        });
      }
    };

    const handlePointerEnd = () => {
      clearPendingPress();
      if (dragState) {
        setDragState(null);
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
    };
  }, [dragState, clearPendingPress]);

  const renderPlayerHeader = (player: PlayerPublicView, compact = false) => {
    const isTurn = view.turnSeat === player.seat && view.phase !== 'round_over';
    const isViewed = view.viewerSeat === player.seat;
    const seatInfo = roomState?.seats[player.seat];
    const isOfflineHuman = seatInfo?.kind === 'human' && !seatInfo.isOnline;
    const canTakeover =
      !isReplayMode &&
      isOfflineHuman &&
      !seatInfo.isBotTakeover &&
      roomState !== null &&
      mySeat !== null &&
      roomState.takeoverAuthoritySeat === mySeat &&
      onTakeoverSeat !== undefined;

    return (
      <div
        className={`flex items-center gap-2 flex-wrap px-3 py-1.5 rounded-xl border transition ${
          isTurn
            ? 'bg-amber-500/20 border-amber-400 text-amber-100 shadow-sm shadow-amber-500/20'
            : 'bg-slate-950/75 border-slate-700/80 text-slate-100'
        }`}
      >
        <span
          className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-slate-800 border border-slate-600 text-sm font-extrabold text-emerald-300 shrink-0"
          title={`门风：${formatWind(player.wind)}风`}
        >
          {formatWind(player.wind)}
        </span>
        <span
          className={`font-bold truncate ${
            compact ? 'text-sm max-w-[130px]' : 'text-base max-w-[160px]'
          }`}
        >
          {getDisplayName(player.seat)}
        </span>
        {seatInfo?.isHost && (
          <span className="px-2 py-0.5 rounded bg-amber-500/25 border border-amber-400/50 text-amber-200 text-xs font-bold">
            房主
          </span>
        )}
        {seatInfo?.kind === 'bot' && (
          <span className="px-2 py-0.5 rounded bg-purple-500/20 border border-purple-400/40 text-purple-200 text-xs font-semibold">
            AI
          </span>
        )}
        {isOfflineHuman && !seatInfo.isBotTakeover && (
          <span className="px-2 py-0.5 rounded bg-rose-600/30 border border-rose-400/60 text-rose-200 text-xs font-bold">
            断线中
          </span>
        )}
        {isOfflineHuman && seatInfo.isBotTakeover && (
          <span className="px-2 py-0.5 rounded bg-amber-600/30 border border-amber-400/60 text-amber-200 text-xs font-bold">
            机器人接管中
          </span>
        )}
        {canTakeover && (
          <button
            type="button"
            onClick={() => onTakeoverSeat(player.seat)}
            className="px-2.5 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer transition shadow"
          >
            由机器人接管
          </button>
        )}
        {isReplayMode && isViewed && (
          <span className="px-2 py-0.5 rounded bg-sky-500/25 border border-sky-400/50 text-sky-200 text-xs font-semibold">
            视角
          </span>
        )}
        {player.isDealer && (
          <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-xs font-extrabold shadow-xs">
            庄
          </span>
        )}
        {player.xiapao !== null && (
          <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs font-semibold">
            {player.xiapao}跑
          </span>
        )}
        <span
          className={`ml-auto font-extrabold tabular-nums ${
            compact ? 'text-sm' : 'text-base'
          } ${
            player.score > 0
              ? 'text-emerald-300'
              : player.score < 0
                ? 'text-rose-300'
                : 'text-slate-100'
          }`}
        >
          {player.score > 0 ? `+${player.score}` : player.score} 分
        </span>
      </div>
    );
  };

  const renderFlowers = (player: PlayerPublicView, tileSize: 'xs' | 'sm') => {
    const shouldShow = view.config.includeFlowers || player.flowers.length > 0;
    if (!shouldShow) return null;

    return (
      <div
        className="flex items-center gap-1 flex-wrap px-2 py-1 rounded-lg bg-rose-950/35 border border-rose-400/30"
        title={`${getDisplayName(player.seat)} 已亮出花牌 ${player.flowers.length} 张`}
      >
        <span className="px-1.5 py-0.5 rounded bg-rose-500/25 border border-rose-400/50 text-rose-200 text-[10px] font-extrabold shrink-0">
          花 ×{player.flowers.length}
        </span>
        {player.flowers.map((fid) => (
          <TileView
            key={fid}
            tileId={fid}
            size={tileSize}
            title={`花牌：${formatTileName(fid)}`}
          />
        ))}
      </div>
    );
  };

  const renderMelds = (player: PlayerPublicView, tileSize: 'xs' | 'sm') => {
    if (player.melds.length === 0) return null;
    return (
      <div className="flex items-center gap-1.5 flex-wrap">
        {player.melds.map((meld, mIdx) => {
          const isHidden = meld.tiles === null;
          const isNewlyFormed = activeEffects.some(
            (e) => e.seat === player.seat && e.meldIndex === mIdx,
          );
          return (
            <div
              key={mIdx}
              className={`relative flex items-center gap-[2px] p-1 rounded-md bg-black/25 border border-white/10 ${
                isNewlyFormed ? 'animate-meld-flash' : ''
              }`}
            >
              {isHidden
                ? Array.from({ length: meld.tileCount }).map((_, tIdx) => (
                    <TileView key={tIdx} faceDown size={tileSize} />
                  ))
                : meld.tiles!.map((tid) => (
                    <TileView
                      key={tid}
                      tileId={tid}
                      size={tileSize}
                      hunKind={view.hunKind}
                    />
                  ))}
              {meld.isConcealed && (
                <span className="absolute -bottom-1.5 right-0.5 px-1 rounded bg-slate-900/90 border border-slate-600 text-[8px] text-slate-300 leading-tight">
                  暗杠
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderDiscards = (player: PlayerPublicView, align: 'start' | 'end' = 'start') => {
    const isLastSeat = view.lastDiscard?.seat === player.seat;
    return (
      <div
        className={`flex flex-wrap gap-1 content-start ${
          align === 'end' ? 'justify-end' : 'justify-start'
        }`}
      >
        {player.discards.map((tid, idx) => {
          const isLatest =
            isLastSeat &&
            idx === player.discards.length - 1 &&
            view.lastDiscard?.tile === tid;
          return (
            <TileView
              key={`${tid}-${idx}`}
              tileId={tid}
              size="sm"
              hunKind={view.hunKind}
              isHighlighted={isLatest}
              title={formatTileName(tid)}
            />
          );
        })}
        {player.discards.length === 0 && (
          <span className="text-[11px] text-emerald-200/30 italic">暂无弃牌</span>
        )}
      </div>
    );
  };

  const renderOpponentHand = (
    player: PlayerPublicView,
    layout: 'horizontal' | 'vertical' = 'horizontal',
  ) => {
    if (player.hand === null) {
      if (layout === 'vertical') {
        return (
          <div className="flex flex-col items-center gap-[2px]">
            {Array.from({ length: player.handCount }).map((_, idx) => (
              <TileView key={idx} faceDown orientation="horizontal" size="xs" />
            ))}
          </div>
        );
      }
      return (
        <div className="flex items-center justify-center flex-wrap gap-1">
          {Array.from({ length: player.handCount }).map((_, idx) => (
            <TileView key={idx} faceDown size="sm" />
          ))}
        </div>
      );
    }

    const shouldSeparate =
      player.hand.length % 3 === 2 &&
      view.turnSeat === player.seat &&
      view.phase === 'playing_turn';
    const lastId = shouldSeparate ? player.hand[player.hand.length - 1] : null;
    const { sorted, drawnTile } = sortHandTiles(player.hand, view.hunKind, lastId);

    return (
      <div className="flex items-center flex-wrap gap-[2px]">
        {sorted.map((tid) => (
          <TileView
            key={tid}
            tileId={tid}
            size="xs"
            hunKind={view.hunKind}
            title={formatTileName(tid)}
          />
        ))}
        {drawnTile !== null && (
          <div className="ml-1.5">
            <TileView
              tileId={drawnTile}
              size="xs"
              hunKind={view.hunKind}
              isHighlighted
              title={formatTileName(drawnTile)}
            />
          </div>
        )}
      </div>
    );
  };

  const renderBottomHand = (player: PlayerPublicView) => {
    if (player.hand === null) {
      return (
        <div className="flex items-center justify-center flex-wrap gap-1.5">
          {Array.from({ length: player.handCount }).map((_, idx) => (
            <TileView key={idx} faceDown size="xl" />
          ))}
        </div>
      );
    }

    const { sorted, drawnTile } = bottomHandLayout;

    const renderInteractiveTile = (tid: TileId, isDrawn = false) => {
      const isAllowedDiscard = legalDiscardSet.has(tid);
      const isDisabled = canHumanDiscard && !isAllowedDiscard;
      const isCandidate = canHumanDiscard && discardTenpaiMap.has(tid);
      const isSelected = canHumanDiscard && selectedTile === tid;
      const isBeingDragged = dragState?.tileId === tid;

      return (
        <div
          key={tid}
          ref={(el) => {
            if (el) {
              tileRefs.current.set(tid, el);
            } else {
              tileRefs.current.delete(tid);
            }
          }}
          onPointerDown={(e) => handleTilePointerDown(e, tid)}
          className={`touch-none transition-opacity duration-100 ${
            isBeingDragged ? 'opacity-25 scale-95' : ''
          }`}
        >
          <TileView
            tileId={tid}
            size="xl"
            hunKind={view.hunKind}
            disabled={isDisabled}
            selected={isSelected}
            isTenpaiCandidate={isCandidate}
            isHighlighted={isDrawn && !isSelected}
            onClick={
              canHumanDiscard && isAllowedDiscard ? () => handleTileClick(tid) : undefined
            }
            onMouseEnter={
              canHumanDiscard && !dragState ? () => onHoverTile?.(tid) : undefined
            }
            onMouseLeave={
              canHumanDiscard && !dragState ? () => onHoverTile?.(null) : undefined
            }
            title={
              isDisabled
                ? `${formatTileName(tid)}（${view.config.enableHun ? '混儿牌不可打出' : '当前不可打出'} · 长按可拖动调序）`
                : canHumanDiscard
                  ? `${formatTileName(tid)}${isCandidate ? '（打出可听牌）' : ''} · 点击选牌/再点打出 · 长按拖动调序`
                  : `${formatTileName(tid)} · 长按拖动调序`
            }
          />
        </div>
      );
    };

    return (
      <div className="flex items-end justify-center flex-wrap gap-1 sm:gap-1.5">
        {sorted.map((tid) => renderInteractiveTile(tid, false))}
        {drawnTile !== null && (
          <div className="ml-3 sm:ml-4 flex items-end">{renderInteractiveTile(drawnTile, true)}</div>
        )}
      </div>
    );
  };

  const spotlight = view.pendingAddedKong
    ? {
        seat: view.pendingAddedKong.seat,
        tile: view.pendingAddedKong.tile,
        kind: 'kong' as const,
      }
    : view.lastDiscard
      ? {
          seat: view.lastDiscard.seat,
          tile: view.lastDiscard.tile,
          kind: 'discard' as const,
        }
      : null;

  const getRelativeDirection = (seat: SeatIndex): 'top' | 'right' | 'bottom' | 'left' => {
    if (seat === topSeat) return 'top';
    if (seat === rightSeat) return 'right';
    if (seat === leftSeat) return 'left';
    return 'bottom';
  };

  const turnDirection = getRelativeDirection(view.turnSeat);
  const pointerRotationDeg =
    turnDirection === 'top'
      ? 0
      : turnDirection === 'right'
        ? 90
        : turnDirection === 'bottom'
          ? 180
          : 270;

  const renderFrontSpotlight = (seat: SeatIndex) => {
    if (!spotlight || spotlight.seat !== seat) return null;
    const isKong = spotlight.kind === 'kong';
    return (
      <div
        key={`${spotlight.kind}-${spotlight.seat}-${spotlight.tile}-${totalDiscards}`}
        className="animate-discard-pop flex flex-col items-center gap-1"
      >
        <TileView
          tileId={spotlight.tile}
          size="lg"
          hunKind={view.hunKind}
          isHighlighted={!isKong}
          isWinTile={isKong}
          title={`${getDisplayName(spotlight.seat)} ${isKong ? '补杠' : '打出'} ${formatTileName(spotlight.tile)}`}
        />
        <span
          className={`px-2 py-0.5 rounded-full text-[11px] font-bold shadow ${
            isKong
              ? 'bg-rose-600/90 text-white border border-rose-300/60'
              : 'bg-slate-950/85 text-amber-200 border border-amber-400/50'
          }`}
        >
          {isKong ? '补杠' : formatTileName(spotlight.tile)}
        </span>
      </div>
    );
  };

  const renderCenterCompass = () => {
    const isActiveTurn = view.phase !== 'round_over';
    const isUrgent = isActiveTurn && !isReplayMode && turnCountdown <= 5;
    const windTextCls = (seat: SeatIndex) =>
      view.turnSeat === seat && isActiveTurn
        ? 'text-cyan-200 font-extrabold drop-shadow-[0_0_6px_rgba(34,211,238,0.85)]'
        : 'text-emerald-200/45 font-bold';

    return (
      <div className="shrink-0 flex flex-col items-center gap-1.5 select-none">
        <div className="relative w-[148px] h-[148px] sm:w-[168px] sm:h-[168px] rounded-full bg-emerald-950/35 border border-emerald-200/20 flex items-center justify-center shadow-[0_10px_30px_rgba(0,0,0,0.4)]">
          {/* Inner dark circular dial */}
          <div className="relative w-[116px] h-[116px] sm:w-[132px] sm:h-[132px] rounded-full bg-slate-950/92 border-2 border-emerald-500/40 flex items-center justify-center shadow-inner">
            {/* Rotating directional pointer wedge pointing to current turnSeat */}
            {isActiveTurn && (
              <svg
                viewBox="0 0 120 120"
                className="absolute inset-0 w-full h-full transition-transform duration-300 ease-out pointer-events-none"
                style={{ transform: `rotate(${pointerRotationDeg}deg)` }}
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="turnPointerGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.95" />
                    <stop offset="100%" stopColor="#0891b2" stopOpacity="0.35" />
                  </linearGradient>
                </defs>
                {/* Glowing sector arc + outward pointer triangle pointing UP (0deg = top) */}
                <path
                  d="M60 4 L72 22 L48 22 Z"
                  fill="#67e8f9"
                  stroke="#cffafe"
                  strokeWidth="1.5"
                />
                <path
                  d="M36 27 A 36 36 0 0 1 84 27 L 75 40 A 24 24 0 0 0 45 40 Z"
                  fill="url(#turnPointerGrad)"
                />
              </svg>
            )}

            {/* 4 Winds positioned around the inner dial */}
            <span className={`absolute top-2 left-1/2 -translate-x-1/2 text-xs sm:text-sm ${windTextCls(topSeat)}`}>
              {formatWind(p2.wind)}
            </span>
            <span className={`absolute right-2.5 top-1/2 -translate-y-1/2 text-xs sm:text-sm ${windTextCls(rightSeat)}`}>
              {formatWind(p1.wind)}
            </span>
            <span className={`absolute bottom-2 left-1/2 -translate-x-1/2 text-xs sm:text-sm ${windTextCls(bottomSeat)}`}>
              {formatWind(p0.wind)}
            </span>
            <span className={`absolute left-2.5 top-1/2 -translate-y-1/2 text-xs sm:text-sm ${windTextCls(leftSeat)}`}>
              {formatWind(p3.wind)}
            </span>

            {/* Center Countdown Clock */}
            <div
              className={`relative z-10 w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-slate-900 border-2 flex items-center justify-center shadow-inner ${
                isUrgent
                  ? 'border-rose-400/80 shadow-[0_0_12px_rgba(251,113,133,0.45)]'
                  : 'border-emerald-500/45'
              }`}
              title={`当前回合：${getDisplayName(view.turnSeat)}`}
            >
              <span
                className={`font-mono text-xl sm:text-2xl font-extrabold tabular-nums tracking-tight ${
                  !isActiveTurn
                    ? 'text-slate-500'
                    : isUrgent
                      ? 'text-rose-400 animate-pulse'
                      : 'text-amber-300'
                }`}
              >
                {isReplayMode || !isActiveTurn
                  ? '--'
                  : String(turnCountdown).padStart(2, '0')}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap justify-center">
          <div className="px-2.5 py-0.5 rounded-full bg-slate-950/80 border border-sky-400/40 text-[11px] text-sky-200 font-bold">
            {formatPrevalentWind(view.prevalentWind)} 第 {view.roundIndex} 局
          </div>
          <div className="px-2.5 py-0.5 rounded-full bg-slate-950/70 border border-emerald-500/30 text-[11px] text-emerald-200 font-semibold tabular-nums">
            余 <strong className="text-emerald-300">{view.remainingWallCount}</strong> 张
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="h-full w-full mahjong-felt flex flex-col overflow-hidden">
      {/* Top HUD Bar */}
      <header className="shrink-0 px-4 py-2 bg-slate-950/85 border-b border-emerald-800/60 flex flex-wrap items-center justify-between gap-3 z-20">
        <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm">
          {roomState && (
            <span className="px-2 py-0.5 rounded bg-slate-900 border border-amber-400/40 text-amber-200 font-mono text-xs font-bold">
              房 {roomState.roomCode}
            </span>
          )}
          <div className="flex items-center gap-2 font-bold text-amber-200">
            <span className="px-2 py-0.5 rounded bg-emerald-900/70 border border-emerald-700/60 text-emerald-200 text-xs">
              {formatPrevalentWind(view.prevalentWind)}
            </span>
            <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs">
              {view.config.matchMode === 'fixed'
                ? `第 ${view.roundIndex} / ${view.config.totalRounds} 局`
                : `第 ${view.roundIndex} 局 · 自由局`}
            </span>
          </div>

          <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-xs">
            <span className="text-slate-400">牌墙剩余</span>
            <strong className="text-emerald-300 text-sm tabular-nums">
              {view.remainingWallCount}
            </strong>
            <span className="text-slate-400">张</span>
          </div>

          {view.config.ruleSetId === 'mcr' ? (
            <span className="px-2.5 py-0.5 rounded bg-sky-500/15 text-sky-200 text-xs font-semibold border border-sky-400/40">
              国标麻将 · {resolveMinFan(view.config)} 番起胡
              {view.config.includeFlowers ? ' · 带花' : ''}
            </span>
          ) : view.config.enableHun ? (
            view.hunIndicator !== null && view.hunKind !== null ? (
              <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-amber-500/40 text-xs">
                <div className="flex items-center gap-1">
                  <span className="text-slate-400">翻混</span>
                  <TileView tileId={view.hunIndicator} size="xs" />
                </div>
                <span className="text-amber-400 font-bold">→</span>
                <div className="flex items-center gap-1">
                  <span className="text-amber-300 font-semibold">混儿</span>
                  <TileView tileKind={view.hunKind} size="xs" hunKind={view.hunKind} />
                  <span className="text-amber-200 font-bold hidden sm:inline">
                    {formatTileKindName(view.hunKind)}
                  </span>
                </div>
              </div>
            ) : (
              <span className="text-xs text-slate-400">等待翻混...</span>
            )
          ) : (
            <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-xs border border-slate-700">
              纯素无混
            </span>
          )}

          {isAiThinking && !isReplayMode && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-400/40 text-sky-200 text-xs font-medium">
              <span className="w-2 h-2 rounded-full bg-sky-400 animate-ping" />
              <span>AI 思考中...</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {audioControlSlot}

          {view.phase === 'round_over' && view.settlement && onOpenSettlement && (
            <button
              type="button"
              onClick={onOpenSettlement}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer transition"
            >
              查看本局结算
            </button>
          )}

          {!isReplayMode && godModeAllowed && onToggleGodMode && (
            <button
              type="button"
              onClick={onToggleGodMode}
              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition ${
                view.godMode
                  ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                  : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
              }`}
            >
              {view.godMode ? '上帝视角：开启' : '上帝视角：关闭'}
            </button>
          )}

          {!isReplayMode && (onLeaveRoom || onResetToSetup) && (
            <button
              type="button"
              onClick={onLeaveRoom ?? onResetToSetup}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-900/70 border border-slate-700 hover:border-rose-500/60 text-slate-300 hover:text-rose-100 text-xs font-medium cursor-pointer transition"
            >
              {onLeaveRoom ? '离开房间' : '返回配置 / 重置'}
            </button>
          )}
        </div>
      </header>

      {/* Main 4-Player Table Area */}
      <main className="relative flex-1 min-h-0 flex flex-col justify-between gap-2 px-3 sm:px-5 pt-2.5 pb-3 sm:pb-5 overflow-hidden">
        <ActionEffectOverlay effects={activeEffects} hunKind={view.hunKind} />

        {/* Lightweight Flower Replacement Toasts */}
        {flowerToasts.length > 0 && (
          <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-35 flex flex-col items-center gap-1.5">
            {flowerToasts.map((toast) => (
              <div
                key={toast.id}
                className="animate-discard-pop flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950/92 border border-rose-400/60 shadow-xl text-xs"
              >
                <span className="px-1.5 py-0.5 rounded-full bg-rose-500/25 text-rose-200 font-extrabold text-[10px]">
                  补花
                </span>
                <span className="text-slate-100 font-semibold">{toast.actorName}</span>
                <div className="flex items-center gap-1">
                  {toast.newFlowers.map((fid) => (
                    <TileView key={fid} tileId={fid} size="xs" />
                  ))}
                </div>
                <span className="text-rose-300 font-bold">花 ×{toast.totalCount}</span>
              </div>
            ))}
          </div>
        )}

        {musicControlSlot && (
          <div className="absolute top-2.5 right-3 sm:right-5 z-20">
            {musicControlSlot}
          </div>
        )}
        {/* Top Player (Seat 2) */}
        <div className="shrink-0 flex justify-center">
          <div className="w-full max-w-3xl flex flex-col items-center gap-2 bg-black/22 border border-white/12 rounded-2xl px-4 py-2.5">
            <div className="w-full flex flex-wrap items-center justify-between gap-2">
              {renderPlayerHeader(p2, true)}
              <div className="flex items-center gap-2 flex-wrap">
                {renderMelds(p2, 'sm')}
                {renderFlowers(p2, 'xs')}
              </div>
            </div>
            {renderOpponentHand(p2, 'horizontal')}
          </div>
        </div>

        {/* Middle Arena: Left Opponent | Left Front Slot | Central Rivers + Countdown Dial | Right Front Slot | Right Opponent */}
        <div className="flex-1 min-h-0 flex items-center justify-between gap-2 sm:gap-3">
          {/* Left Player (Seat 3) */}
          <div
            className={`shrink-0 max-h-full flex flex-col items-center gap-2.5 bg-black/22 border border-white/12 rounded-2xl p-3 overflow-y-auto ${
              p3.hand === null ? 'w-[188px] sm:w-[224px]' : 'w-[244px] sm:w-[280px]'
            }`}
          >
            <div className="w-full">{renderPlayerHeader(p3, true)}</div>
            {renderOpponentHand(p3, p3.hand === null ? 'vertical' : 'horizontal')}
            {renderMelds(p3, 'xs')}
            {renderFlowers(p3, 'xs')}
          </div>

          {/* Left Player Front Discard Spotlight */}
          <div className="w-[74px] sm:w-[88px] shrink-0 flex items-center justify-center">
            {renderFrontSpotlight(leftSeat)}
          </div>

          {/* Center Table Stage: Top Front Slot + 4 Rivers around Circular Countdown Compass + Bottom Front Slot */}
          <div className="flex-1 min-w-0 h-full max-w-[820px] mx-auto flex flex-col items-center justify-between gap-1.5 py-0.5">
            {/* Top Player Front Discard Spotlight */}
            <div className="h-[74px] sm:h-[88px] shrink-0 flex items-center justify-center">
              {renderFrontSpotlight(topSeat)}
            </div>

            {/* 4 Rivers surrounding Central Countdown Compass */}
            <div className="w-full flex-1 min-h-0 flex flex-col items-center justify-center gap-2">
              {/* Top River (对家牌河) */}
              <div className="w-full max-w-[520px] rounded-xl bg-black/15 border border-emerald-200/12 px-3 py-1.5 min-h-[54px] max-h-[104px] overflow-y-auto">
                <div className="text-[11px] text-emerald-200/55 mb-1">对家牌河</div>
                {renderDiscards(p2)}
              </div>

              {/* Middle Band: Left River | Circular Countdown Compass | Right River */}
              <div className="w-full flex items-center justify-center gap-2 sm:gap-3 min-h-0">
                {/* Left River (左家牌河) */}
                <div className="flex-1 min-w-0 max-w-[240px] rounded-xl bg-black/15 border border-emerald-200/12 px-2.5 py-2 min-h-[118px] max-h-[186px] overflow-y-auto">
                  <div className="text-[11px] text-emerald-200/55 mb-1 text-right">左家牌河</div>
                  {renderDiscards(p3, 'end')}
                </div>

                {/* Circular Countdown Compass pointing to active turn player */}
                {renderCenterCompass()}

                {/* Right River (右家牌河) */}
                <div className="flex-1 min-w-0 max-w-[240px] rounded-xl bg-black/15 border border-emerald-200/12 px-2.5 py-2 min-h-[118px] max-h-[186px] overflow-y-auto">
                  <div className="text-[11px] text-emerald-200/55 mb-1">右家牌河</div>
                  {renderDiscards(p1)}
                </div>
              </div>

              {/* Bottom River (我的牌河) */}
              <div className="w-full max-w-[520px] rounded-xl bg-black/15 border border-emerald-200/12 px-3 py-1.5 min-h-[54px] max-h-[104px] overflow-y-auto">
                <div className="text-[11px] text-emerald-200/55 mb-1">我的牌河</div>
                {renderDiscards(p0)}
              </div>
            </div>

            {/* Bottom Player Front Discard Spotlight */}
            <div className="h-[74px] sm:h-[88px] shrink-0 flex items-center justify-center">
              {renderFrontSpotlight(bottomSeat)}
            </div>
          </div>

          {/* Right Player Front Discard Spotlight */}
          <div className="w-[74px] sm:w-[88px] shrink-0 flex items-center justify-center">
            {renderFrontSpotlight(rightSeat)}
          </div>

          {/* Right Player (Seat 1) */}
          <div
            className={`shrink-0 max-h-full flex flex-col items-center gap-2.5 bg-black/22 border border-white/12 rounded-2xl p-3 overflow-y-auto ${
              p1.hand === null ? 'w-[188px] sm:w-[224px]' : 'w-[244px] sm:w-[280px]'
            }`}
          >
            <div className="w-full">{renderPlayerHeader(p1, true)}</div>
            {renderOpponentHand(p1, p1.hand === null ? 'vertical' : 'horizontal')}
            {renderMelds(p1, 'xs')}
            {renderFlowers(p1, 'xs')}
          </div>
        </div>

        {/* Bottom Player (Seat 0 - Human): Larger Area, Larger Font, Permanent Auto-Sort */}
        <div className="relative shrink-0 mx-auto w-full max-w-[1380px] bg-black/35 border border-emerald-500/35 rounded-2xl px-5 sm:px-7 pt-3 pb-4 sm:pb-5 shadow-2xl">
          {/* Floating TenpaiOverlay & ActionBar positioned cleanly above the player's hand */}
          <div className="pointer-events-none absolute bottom-full inset-x-0 mb-2.5 flex flex-col items-center gap-2 z-30">
            {activeTenpaiWaits.length > 0 && (
              <TenpaiOverlay
                waits={activeTenpaiWaits}
                hunKind={view.hunKind}
                config={view.config}
                discardCandidate={previewHint ? previewHint.discardTile : null}
                mode={activeTenpaiMode}
              />
            )}
            {!isReplayMode && onAction && (
              <ActionBar
                legalActions={view.legalActions}
                hunKind={view.hunKind}
                onAction={onAction}
              />
            )}
          </div>

          <div className="flex flex-col gap-3">
            {/* Player Info + Turn Prompt + Permanent Auto-Sort Button */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                {renderPlayerHeader(p0)}
                {canHumanDiscard && (
                  <span className="text-sm text-amber-200 font-semibold px-3 py-1 rounded-lg bg-amber-500/15 border border-amber-400/35">
                    轮到你出牌 · 单击选牌看听，再点打出，长按拖动理牌
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {!isReplayMode && p0.hand !== null && (
                  <button
                    type="button"
                    onClick={handleAutoSort}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border text-sm font-bold cursor-pointer transition ${
                      hasUnsortedOrUnmerged
                        ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/65 text-amber-200 shadow-sm'
                        : justSorted
                          ? 'bg-emerald-500/25 border-emerald-400/65 text-emerald-200'
                          : 'bg-slate-900/90 hover:bg-slate-800 border-slate-600/80 text-slate-200'
                    }`}
                    title="按花色与牌面整理手牌，并将刚摸的新牌归入对应位置"
                  >
                    <svg
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="w-4 h-4"
                      aria-hidden="true"
                    >
                      <path
                        fillRule="evenodd"
                        d="M2 4.75A.75.75 0 012.75 4h14.5a.75.75 0 010 1.5H2.75A.75.75 0 012 4.75zm2 5A.75.75 0 014.75 9h10.5a.75.75 0 010 1.5H4.75A.75.75 0 014 9.75zm3 5a.75.75 0 01.75-.75h4.5a.75.75 0 010 1.5h-4.5a.75.75 0 01-.75-.75z"
                        clipRule="evenodd"
                      />
                    </svg>
                    <span>{justSorted ? '已整理' : '自动整理'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Bottom Hand + Melds + Flowers Centered */}
            <div className="flex items-end justify-center flex-wrap gap-4 pt-1 pb-0.5">
              {renderBottomHand(p0)}
              {(p0.melds.length > 0 || view.config.includeFlowers || p0.flowers.length > 0) && (
                <div className="flex items-center gap-2.5 flex-wrap pl-3 border-l border-white/15">
                  {renderMelds(p0, 'sm')}
                  {renderFlowers(p0, 'xs')}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Floating ghost tile while long-press dragging */}
      {dragState && (
        <div
          className="fixed pointer-events-none z-50 scale-105 drop-shadow-2xl"
          style={{
            left: dragState.x - dragState.offsetX,
            top: dragState.y - dragState.offsetY,
          }}
        >
          <TileView
            tileId={dragState.tileId}
            size="xl"
            hunKind={view.hunKind}
            isHighlighted
          />
        </div>
      )}
    </div>
  );
};
