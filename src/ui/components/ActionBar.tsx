import React, { useEffect, useState } from 'react';
import type { Action, TileId, TileKind } from '../../core';
import { getTileRank, getTileSuit, tileIdToKind } from '../../core';
import { formatTileName } from '../utils/format';
import { TileView } from './TileView';

export interface ActionBarProps {
  legalActions: readonly Action[];
  hunKind: TileKind | null;
  onAction: (action: Action) => void;
}

type ChiAction = Extract<Action, { readonly type: 'chi' }>;

const CHINESE_NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

function getActionPreviewTile(action: Action): TileId | null {
  switch (action.type) {
    case 'peng':
    case 'exposed_kong':
    case 'chi':
      return action.targetTile;
    case 'added_kong':
      return action.tile;
    case 'concealed_kong':
      return action.tiles[0];
    default:
      return null;
  }
}

function formatChiSequenceLabel(action: ChiAction): string {
  const tiles = [...action.useTiles, action.targetTile].sort(
    (a, b) => tileIdToKind(a) - tileIdToKind(b),
  );
  const firstKind = tileIdToKind(tiles[0]);
  const suit = getTileSuit(firstKind);
  const suitChar = suit === 'wan' ? '万' : suit === 'tiao' ? '条' : suit === 'tong' ? '筒' : '';
  const nums = tiles.map((tid) => CHINESE_NUMERALS[getTileRank(tileIdToKind(tid)) - 1] ?? '').join('');
  return `${nums}${suitChar}`;
}

export const ActionBar: React.FC<ActionBarProps> = ({
  legalActions,
  hunKind,
  onAction,
}) => {
  const [chiPickerOpen, setChiPickerOpen] = useState(false);

  const nonDiscardActions = legalActions.filter(
    (a) => a.type !== 'discard' && a.type !== 'select_xiapao' && a.type !== 'replace_flower',
  );

  // Close chi picker whenever legalActions changes
  useEffect(() => {
    setChiPickerOpen(false);
  }, [legalActions]);

  if (nonDiscardActions.length === 0) return null;

  const huActions = nonDiscardActions.filter((a) => a.type === 'hu');
  const kongActions = nonDiscardActions.filter(
    (a) => a.type === 'exposed_kong' || a.type === 'added_kong' || a.type === 'concealed_kong',
  );
  const pengActions = nonDiscardActions.filter((a) => a.type === 'peng');
  const chiActions = nonDiscardActions.filter((a): a is ChiAction => a.type === 'chi');
  const passActions = nonDiscardActions.filter((a) => a.type === 'pass');

  const sortedChiActions = [...chiActions].sort((a, b) => {
    const minA = Math.min(tileIdToKind(a.useTiles[0]), tileIdToKind(a.useTiles[1]), tileIdToKind(a.targetTile));
    const minB = Math.min(tileIdToKind(b.useTiles[0]), tileIdToKind(b.useTiles[1]), tileIdToKind(b.targetTile));
    return minA - minB;
  });

  const handleChiButtonClick = () => {
    if (sortedChiActions.length === 1) {
      onAction(sortedChiActions[0]);
    } else if (sortedChiActions.length > 1) {
      setChiPickerOpen((prev) => !prev);
    }
  };

  return (
    <div className="pointer-events-auto z-30 flex flex-col items-center gap-2">
      {/* Graphical Chi Multi-Combination Picker */}
      {chiPickerOpen && sortedChiActions.length > 1 && (
        <div
          className="rounded-2xl bg-slate-950/95 backdrop-blur-md border border-sky-400/70 shadow-2xl px-4 py-3 flex flex-col items-center gap-2.5"
          role="dialog"
          aria-label="选择吃牌组合"
        >
          <div className="w-full flex items-center justify-between gap-4">
            <span className="text-xs font-bold text-sky-200">
              请选择吃牌顺子组合（共 {sortedChiActions.length} 种）
            </span>
            <button
              type="button"
              onClick={() => setChiPickerOpen(false)}
              className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 text-[11px] font-semibold cursor-pointer transition"
            >
              取消
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {sortedChiActions.map((action, idx) => {
              const seqTiles = [...action.useTiles, action.targetTile].sort(
                (a, b) => tileIdToKind(a) - tileIdToKind(b),
              );
              return (
                <button
                  key={`chi-opt-${idx}-${action.useTiles[0]}-${action.useTiles[1]}`}
                  type="button"
                  onClick={() => {
                    setChiPickerOpen(false);
                    onAction(action);
                  }}
                  className="group flex flex-col items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900/90 hover:bg-sky-900/55 border border-slate-700 hover:border-sky-400 shadow transition cursor-pointer"
                >
                  <div className="flex items-center gap-1">
                    {seqTiles.map((tid) => (
                      <TileView
                        key={tid}
                        tileId={tid}
                        size="sm"
                        hunKind={hunKind}
                        isHighlighted={tid === action.targetTile}
                      />
                    ))}
                  </div>
                  <span className="text-xs font-bold text-sky-200 group-hover:text-white">
                    {formatChiSequenceLabel(action)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Action Buttons */}
      <div className="flex flex-wrap items-center justify-center gap-2.5 px-4 py-2.5 rounded-2xl bg-slate-950/90 backdrop-blur-md border border-amber-400/40 shadow-2xl">
        {huActions.map((action, idx) => (
          <button
            key={`hu-${idx}`}
            type="button"
            onClick={() => onAction(action)}
            className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 via-red-500 to-amber-500 hover:from-rose-500 hover:to-amber-400 text-white font-extrabold text-base tracking-wider shadow-lg shadow-rose-600/40 ring-2 ring-amber-300/80 animate-pulse cursor-pointer transition"
          >
            胡牌！
          </button>
        ))}

        {kongActions.map((action, idx) => {
          const previewTile = getActionPreviewTile(action);
          const label =
            action.type === 'concealed_kong'
              ? '暗杠'
              : action.type === 'added_kong'
                ? '补杠'
                : '明杠';
          return (
            <button
              key={`kong-${idx}`}
              type="button"
              onClick={() => onAction(action)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm shadow-md shadow-amber-500/25 cursor-pointer transition"
            >
              <span>
                {label}
                {previewTile !== null ? ` · ${formatTileName(previewTile)}` : ''}
              </span>
              {previewTile !== null && (
                <TileView tileId={previewTile} size="xs" hunKind={hunKind} />
              )}
            </button>
          );
        })}

        {pengActions.map((action, idx) => {
          const previewTile = getActionPreviewTile(action);
          return (
            <button
              key={`peng-${idx}`}
              type="button"
              onClick={() => onAction(action)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm shadow-md shadow-emerald-500/25 cursor-pointer transition"
            >
              <span>
                碰{previewTile !== null ? ` · ${formatTileName(previewTile)}` : ''}
              </span>
              {previewTile !== null && (
                <TileView tileId={previewTile} size="xs" hunKind={hunKind} />
              )}
            </button>
          );
        })}

        {sortedChiActions.length > 0 && (
          <button
            type="button"
            onClick={handleChiButtonClick}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl font-bold text-sm shadow-md cursor-pointer transition ${
              chiPickerOpen
                ? 'bg-sky-400 text-slate-950 ring-2 ring-white'
                : 'bg-sky-500 hover:bg-sky-400 text-slate-950 shadow-sky-500/25'
            }`}
          >
            <span>
              吃 · {formatTileName(sortedChiActions[0].targetTile)}
              {sortedChiActions.length > 1 ? ` (${sortedChiActions.length}种)` : ''}
            </span>
            <TileView tileId={sortedChiActions[0].targetTile} size="xs" hunKind={hunKind} />
          </button>
        )}

        {passActions.map((action, idx) => (
          <button
            key={`pass-${idx}`}
            type="button"
            onClick={() => {
              setChiPickerOpen(false);
              onAction(action);
            }}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 font-semibold text-sm cursor-pointer transition"
          >
            过
          </button>
        ))}
      </div>
    </div>
  );
};
