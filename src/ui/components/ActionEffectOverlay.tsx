import React from 'react';
import type { SeatIndex, TileId, TileKind } from '../../core';
import { formatTileName } from '../utils/format';
import { TileView } from './TileView';

export type ActionEffectKind =
  | 'chi'
  | 'peng'
  | 'exposed_kong'
  | 'added_kong'
  | 'concealed_kong'
  | 'self_draw'
  | 'discard_win'
  | 'robbing_kong'
  | 'draw';

export type ActionEffectPosition = 'top' | 'right' | 'bottom' | 'left' | 'center';

export interface ActionEffectItem {
  readonly id: number;
  readonly kind: ActionEffectKind;
  readonly seat: SeatIndex | null;
  readonly actorName: string | null;
  readonly position: ActionEffectPosition;
  readonly tileId?: TileId;
  readonly meldIndex?: number;
}

export interface ActionEffectOverlayProps {
  effects: readonly ActionEffectItem[];
  hunKind: TileKind | null;
}

interface EffectVisualTheme {
  readonly mainChar: string;
  readonly subLabel: string;
  readonly badgeBg: string;
  readonly badgeBorder: string;
  readonly textGradient: string;
  readonly ringBorder: string;
  readonly glowShadow: string;
  readonly pillBorder: string;
  readonly pillText: string;
}

const EFFECT_THEMES: Readonly<Record<ActionEffectKind, EffectVisualTheme>> = {
  chi: {
    mainChar: '吃',
    subLabel: '吃牌',
    badgeBg: 'from-sky-950/95 via-sky-900/95 to-slate-950/95',
    badgeBorder: 'border-sky-300/90',
    textGradient: 'from-white via-sky-200 to-cyan-400',
    ringBorder: 'border-sky-400/80',
    glowShadow: 'shadow-[0_0_32px_rgba(56,189,248,0.65)]',
    pillBorder: 'border-sky-400/55',
    pillText: 'text-sky-200',
  },
  peng: {
    mainChar: '碰',
    subLabel: '碰牌',
    badgeBg: 'from-emerald-950/95 via-emerald-900/95 to-slate-950/95',
    badgeBorder: 'border-emerald-300/90',
    textGradient: 'from-white via-emerald-200 to-teal-400',
    ringBorder: 'border-emerald-400/80',
    glowShadow: 'shadow-[0_0_32px_rgba(16,185,129,0.65)]',
    pillBorder: 'border-emerald-400/55',
    pillText: 'text-emerald-200',
  },
  exposed_kong: {
    mainChar: '杠',
    subLabel: '明杠',
    badgeBg: 'from-amber-950/95 via-amber-900/95 to-slate-950/95',
    badgeBorder: 'border-amber-300/95',
    textGradient: 'from-white via-amber-200 to-yellow-400',
    ringBorder: 'border-amber-400/85',
    glowShadow: 'shadow-[0_0_36px_rgba(245,158,11,0.75)]',
    pillBorder: 'border-amber-400/60',
    pillText: 'text-amber-200',
  },
  added_kong: {
    mainChar: '杠',
    subLabel: '补杠',
    badgeBg: 'from-orange-950/95 via-amber-900/95 to-slate-950/95',
    badgeBorder: 'border-orange-300/95',
    textGradient: 'from-white via-orange-200 to-amber-400',
    ringBorder: 'border-orange-400/85',
    glowShadow: 'shadow-[0_0_36px_rgba(249,115,22,0.75)]',
    pillBorder: 'border-orange-400/60',
    pillText: 'text-orange-200',
  },
  concealed_kong: {
    mainChar: '杠',
    subLabel: '暗杠',
    badgeBg: 'from-purple-950/95 via-indigo-950/95 to-slate-950/95',
    badgeBorder: 'border-purple-300/95',
    textGradient: 'from-white via-fuchsia-200 to-purple-400',
    ringBorder: 'border-purple-400/85',
    glowShadow: 'shadow-[0_0_36px_rgba(168,85,247,0.75)]',
    pillBorder: 'border-purple-400/60',
    pillText: 'text-purple-200',
  },
  self_draw: {
    mainChar: '胡',
    subLabel: '自摸',
    badgeBg: 'from-rose-950/95 via-red-900/95 to-amber-950/95',
    badgeBorder: 'border-amber-300',
    textGradient: 'from-amber-100 via-yellow-300 to-rose-400',
    ringBorder: 'border-rose-400/90',
    glowShadow: 'shadow-[0_0_44px_rgba(244,63,94,0.85)]',
    pillBorder: 'border-amber-400/70',
    pillText: 'text-amber-200',
  },
  discard_win: {
    mainChar: '胡',
    subLabel: '点炮胡',
    badgeBg: 'from-rose-950/95 via-red-900/95 to-amber-950/95',
    badgeBorder: 'border-amber-300',
    textGradient: 'from-amber-100 via-yellow-300 to-rose-400',
    ringBorder: 'border-rose-400/90',
    glowShadow: 'shadow-[0_0_44px_rgba(244,63,94,0.85)]',
    pillBorder: 'border-amber-400/70',
    pillText: 'text-amber-200',
  },
  robbing_kong: {
    mainChar: '胡',
    subLabel: '抢杠胡',
    badgeBg: 'from-rose-950/95 via-red-900/95 to-amber-950/95',
    badgeBorder: 'border-amber-300',
    textGradient: 'from-amber-100 via-yellow-300 to-rose-400',
    ringBorder: 'border-rose-400/90',
    glowShadow: 'shadow-[0_0_44px_rgba(244,63,94,0.85)]',
    pillBorder: 'border-amber-400/70',
    pillText: 'text-amber-200',
  },
  draw: {
    mainChar: '荒',
    subLabel: '流局',
    badgeBg: 'from-slate-900/95 via-slate-800/95 to-slate-950/95',
    badgeBorder: 'border-slate-400/80',
    textGradient: 'from-white via-slate-200 to-slate-400',
    ringBorder: 'border-slate-400/70',
    glowShadow: 'shadow-[0_0_28px_rgba(148,163,184,0.55)]',
    pillBorder: 'border-slate-400/50',
    pillText: 'text-slate-200',
  },
};

const POSITION_CLASSES: Readonly<Record<ActionEffectPosition, string>> = {
  top: 'top-[15%] left-1/2 -translate-x-1/2',
  bottom: 'bottom-[26%] left-1/2 -translate-x-1/2',
  left: 'left-[16%] sm:left-[22%] top-[46%] -translate-y-1/2',
  right: 'right-[16%] sm:right-[22%] top-[46%] -translate-y-1/2',
  center: 'top-[46%] left-1/2 -translate-x-1/2 -translate-y-1/2',
};

export const ActionEffectOverlay: React.FC<ActionEffectOverlayProps> = ({
  effects,
  hunKind,
}) => {
  if (effects.length === 0) return null;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-40 overflow-hidden select-none"
      aria-live="polite"
    >
      {effects.map((effect) => {
        const theme = EFFECT_THEMES[effect.kind];
        return (
          <div
            key={effect.id}
            className={`absolute ${POSITION_CLASSES[effect.position]}`}
          >
            <div className="animate-action-callout relative flex flex-col items-center gap-1.5">
              {/* Expanding shockwave ring */}
              <div
                className={`animate-action-ring absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-20 h-20 sm:w-24 sm:h-24 rounded-full border-2 ${theme.ringBorder}`}
                aria-hidden="true"
              />

              {/* Main emblem seal */}
              <div
                className={`relative w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-gradient-to-br ${theme.badgeBg} border-2 ${theme.badgeBorder} ${theme.glowShadow} flex items-center justify-center`}
              >
                <div className="absolute inset-1.5 rounded-full border border-white/15" />
                <span
                  className={`bg-gradient-to-b ${theme.textGradient} bg-clip-text text-transparent text-4xl sm:text-5xl font-black tracking-tight drop-shadow-[0_3px_8px_rgba(0,0,0,0.75)] leading-none`}
                >
                  {theme.mainChar}
                </span>
              </div>

              {/* Detail pill: actor name + subtype + optional tile preview */}
              <div
                className={`flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-950/90 backdrop-blur-sm border ${theme.pillBorder} shadow-xl text-xs font-bold whitespace-nowrap`}
              >
                {effect.actorName && (
                  <span className="text-slate-100 max-w-[110px] truncate">
                    {effect.actorName}
                  </span>
                )}
                {effect.actorName && (
                  <span className="text-slate-500">·</span>
                )}
                <span className={theme.pillText}>{theme.subLabel}</span>
                {effect.tileId !== undefined && (
                  <>
                    <span className="text-slate-200">
                      {formatTileName(effect.tileId)}
                    </span>
                    <TileView
                      tileId={effect.tileId}
                      size="xs"
                      hunKind={hunKind}
                    />
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
