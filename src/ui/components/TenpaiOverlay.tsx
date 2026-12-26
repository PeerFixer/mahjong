import React from 'react';
import type { TenpaiWaitInfo, TileId, TileKind } from '../../core';
import { formatTileName } from '../utils/format';
import { TileView } from './TileView';

export interface TenpaiOverlayProps {
  waits: readonly TenpaiWaitInfo[];
  hunKind: TileKind | null;
  discardCandidate?: TileId | null;
  mode: 'preview' | 'active';
}

export const TenpaiOverlay: React.FC<TenpaiOverlayProps> = ({
  waits,
  hunKind,
  discardCandidate = null,
  mode,
}) => {
  if (waits.length === 0) return null;

  const totalRemaining = waits.reduce((sum, w) => sum + w.remainingCount, 0);

  return (
    <div className="pointer-events-none z-30 flex flex-col items-center">
      <div className="pointer-events-auto rounded-xl bg-slate-950/92 backdrop-blur-md border border-sky-400/50 shadow-2xl px-4 py-2.5 max-w-[92vw]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-400/40">
              {mode === 'preview' && discardCandidate !== null
                ? `打出【${formatTileName(discardCandidate)}】后听牌`
                : '当前已听牌'}
            </span>
            <span className="text-slate-300">
              可胡 <strong className="text-amber-300">{waits.length}</strong> 种，理论余{' '}
              <strong className="text-emerald-300">{totalRemaining}</strong> 张
            </span>
          </div>
          <span className="text-[10px] text-slate-400">仅扣除公开可见牌，不含他家暗杠</span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {waits.map((wait) => (
            <div
              key={wait.tileKind}
              className="flex flex-col items-center gap-1 bg-slate-900/90 border border-slate-700/80 rounded-lg px-2 py-1.5"
            >
              <TileView tileKind={wait.tileKind} size="sm" hunKind={hunKind} />
              <span
                className={`text-[11px] font-semibold ${
                  wait.remainingCount > 0 ? 'text-emerald-300' : 'text-rose-400'
                }`}
              >
                余 {wait.remainingCount} 张
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
