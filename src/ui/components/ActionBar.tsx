import React from 'react';
import type { Action, TileId, TileKind } from '../../core';
import { formatTileName } from '../utils/format';
import { TileView } from './TileView';

export interface ActionBarProps {
  legalActions: readonly Action[];
  hunKind: TileKind | null;
  onAction: (action: Action) => void;
}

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

export const ActionBar: React.FC<ActionBarProps> = ({
  legalActions,
  hunKind,
  onAction,
}) => {
  const nonDiscardActions = legalActions.filter(
    (a) => a.type !== 'discard' && a.type !== 'select_xiapao' && a.type !== 'replace_flower',
  );

  if (nonDiscardActions.length === 0) return null;

  const huActions = nonDiscardActions.filter((a) => a.type === 'hu');
  const kongActions = nonDiscardActions.filter(
    (a) => a.type === 'exposed_kong' || a.type === 'added_kong' || a.type === 'concealed_kong',
  );
  const pengActions = nonDiscardActions.filter((a) => a.type === 'peng');
  const chiActions = nonDiscardActions.filter((a) => a.type === 'chi');
  const passActions = nonDiscardActions.filter((a) => a.type === 'pass');

  return (
    <div className="pointer-events-auto z-30 flex flex-wrap items-center justify-center gap-2.5 px-4 py-2.5 rounded-2xl bg-slate-950/90 backdrop-blur-md border border-amber-400/40 shadow-2xl">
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
            {previewTile !== null && <TileView tileId={previewTile} size="xs" hunKind={hunKind} />}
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
            {previewTile !== null && <TileView tileId={previewTile} size="xs" hunKind={hunKind} />}
          </button>
        );
      })}

      {chiActions.map((action, idx) => {
        const previewTile = getActionPreviewTile(action);
        return (
          <button
            key={`chi-${idx}`}
            type="button"
            onClick={() => onAction(action)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm shadow-md cursor-pointer transition"
          >
            <span>
              吃{previewTile !== null ? ` · ${formatTileName(previewTile)}` : ''}
            </span>
            {previewTile !== null && <TileView tileId={previewTile} size="xs" hunKind={hunKind} />}
          </button>
        );
      })}

      {passActions.map((action, idx) => (
        <button
          key={`pass-${idx}`}
          type="button"
          onClick={() => onAction(action)}
          className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 font-semibold text-sm cursor-pointer transition"
        >
          过
        </button>
      ))}
    </div>
  );
};
