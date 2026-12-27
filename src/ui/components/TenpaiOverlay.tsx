import React, { useState } from 'react';
import {
  resolveMinFan,
  type RuleConfig,
  type TenpaiWaitInfo,
  type TileId,
  type TileKind,
} from '../../core';
import { formatTileName } from '../utils/format';
import { TileView } from './TileView';

export interface TenpaiOverlayProps {
  waits: readonly TenpaiWaitInfo[];
  hunKind: TileKind | null;
  config?: RuleConfig;
  discardCandidate?: TileId | null;
  mode: 'preview' | 'active';
}

export const TenpaiOverlay: React.FC<TenpaiOverlayProps> = ({
  waits,
  hunKind,
  config,
  discardCandidate = null,
  mode,
}) => {
  const [showUnqualified, setShowUnqualified] = useState(false);

  if (waits.length === 0) return null;

  const isMcr = config?.ruleSetId === 'mcr';

  // Henan mode: preserve exact v1/v2 layout with zero regression
  if (!isMcr) {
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
  }

  // MCR mode: distinguish qualified waits vs unqualified (< minFan) waits with fan estimates
  const minFan = resolveMinFan(config);
  const qualifiedWaits = waits.filter((w) => w.meetsMinFan !== false);
  const unqualifiedWaits = waits.filter((w) => w.meetsMinFan === false);
  const qualifiedRemaining = qualifiedWaits.reduce((sum, w) => sum + w.remainingCount, 0);
  const isUnqualifiedExpanded = showUnqualified || qualifiedWaits.length === 0;

  return (
    <div className="pointer-events-none z-30 flex flex-col items-center">
      <div className="pointer-events-auto rounded-xl bg-slate-950/94 backdrop-blur-md border border-sky-400/55 shadow-2xl px-4 py-2.5 max-w-[94vw] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-400/40">
              {mode === 'preview' && discardCandidate !== null
                ? `打出【${formatTileName(discardCandidate)}】后听牌`
                : '当前听牌'}
            </span>
            {qualifiedWaits.length > 0 ? (
              <span className="text-slate-200">
                达标可胡 <strong className="text-amber-300">{qualifiedWaits.length}</strong> 种，理论余{' '}
                <strong className="text-emerald-300">{qualifiedRemaining}</strong> 张
              </span>
            ) : (
              <span className="text-rose-300">
                牌型已听，但所有待胡张均不足 {minFan} 番起胡门槛
              </span>
            )}
            <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] text-amber-200">
              起胡 {minFan} 番（不含花）
            </span>
          </div>
          <span className="text-[10px] text-slate-400">仅扣除公开可见牌，不含他家暗杠</span>
        </div>

        {/* Qualified Waits */}
        {qualifiedWaits.length > 0 && (
          <div className="flex flex-wrap items-stretch gap-2">
            {qualifiedWaits.map((wait) => {
              const hasSelf = wait.selfDrawFan !== undefined;
              const hasDiscard = wait.discardWinFan !== undefined;
              const selfOnly =
                wait.selfDrawMeetsMinFan === true && wait.discardWinMeetsMinFan === false;
              const discardOnly =
                wait.selfDrawMeetsMinFan === false && wait.discardWinMeetsMinFan === true;

              return (
                <div
                  key={wait.tileKind}
                  className="flex flex-col items-center justify-between gap-1 bg-slate-900/95 border border-emerald-500/45 rounded-lg px-2.5 py-1.5 min-w-[78px]"
                >
                  <TileView tileKind={wait.tileKind} size="sm" hunKind={hunKind} />
                  <span
                    className={`text-[11px] font-semibold ${
                      wait.remainingCount > 0 ? 'text-emerald-300' : 'text-rose-400'
                    }`}
                  >
                    余 {wait.remainingCount} 张
                  </span>

                  {(hasSelf || hasDiscard) && (
                    <div className="flex flex-col items-center gap-0.5 text-[10px] leading-tight text-center">
                      {selfOnly ? (
                        <>
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/25 border border-amber-400/50 text-amber-200 font-bold">
                            仅自摸达标
                          </span>
                          <span className="text-amber-300 font-semibold">
                            自摸 {wait.selfDrawFan} 番
                          </span>
                        </>
                      ) : discardOnly ? (
                        <>
                          <span className="px-1.5 py-0.5 rounded bg-sky-500/25 border border-sky-400/50 text-sky-200 font-bold">
                            仅点炮达标
                          </span>
                          <span className="text-sky-300 font-semibold">
                            点炮 {wait.discardWinFan} 番
                          </span>
                        </>
                      ) : hasSelf && hasDiscard && wait.selfDrawFan !== wait.discardWinFan ? (
                        <span className="text-amber-200 font-semibold whitespace-nowrap">
                          自摸 {wait.selfDrawFan}番 / 点炮 {wait.discardWinFan}番
                        </span>
                      ) : (
                        <span className="text-amber-300 font-bold">
                          {wait.selfDrawFan ?? wait.discardWinFan} 番
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Unqualified Waits (< minFan) */}
        {unqualifiedWaits.length > 0 && (
          <div className="pt-1.5 border-t border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">
                不足起胡番（不可胡 · {unqualifiedWaits.length} 种）
              </span>
              {qualifiedWaits.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowUnqualified((prev) => !prev)}
                  className="text-[11px] text-sky-300 hover:text-sky-200 underline cursor-pointer"
                >
                  {isUnqualifiedExpanded ? '收起' : '展开查看'}
                </button>
              )}
            </div>

            {isUnqualifiedExpanded && (
              <div className="flex flex-wrap items-stretch gap-2">
                {unqualifiedWaits.map((wait) => (
                  <div
                    key={wait.tileKind}
                    className="flex flex-col items-center gap-1 bg-slate-900/60 border border-slate-800 rounded-lg px-2 py-1.5 opacity-60 grayscale-[35%] min-w-[74px]"
                  >
                    <TileView tileKind={wait.tileKind} size="sm" hunKind={hunKind} />
                    <span className="text-[10px] text-slate-400">余 {wait.remainingCount} 张</span>
                    <span className="text-[10px] text-rose-300/90 font-medium text-center leading-tight">
                      {wait.selfDrawFan !== undefined && wait.discardWinFan !== undefined
                        ? wait.selfDrawFan === wait.discardWinFan
                          ? `${wait.selfDrawFan}番 不足`
                          : `摸${wait.selfDrawFan}/炮${wait.discardWinFan}番`
                        : '不足起胡番'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
