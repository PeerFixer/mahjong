import React from 'react';
import type { TileId, TileKind, TileSuit } from '../../core';
import { getTileRank, getTileSuit, tileIdToKind } from '../../core';

export type TileSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface TileViewProps {
  tileId?: TileId;
  tileKind?: TileKind;
  faceDown?: boolean;
  orientation?: 'vertical' | 'horizontal';
  size?: TileSize;
  hunKind?: TileKind | null;
  disabled?: boolean;
  selected?: boolean;
  isTenpaiCandidate?: boolean;
  isHighlighted?: boolean;
  isWinTile?: boolean;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  className?: string;
  title?: string;
}

const CHINESE_NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;
const WIND_CHARS = ['东', '南', '西', '北'] as const;
const DRAGON_CHARS = ['中', '发', '白'] as const;
const FLOWER_CHARS = ['春', '夏', '秋', '冬', '梅', '兰', '竹', '菊'] as const;

const SIZE_CLASSES: Readonly<Record<TileSize, string>> = {
  xs: 'w-7 h-9 rounded-[4px] text-[11px]',
  sm: 'w-[34px] h-[46px] rounded-[5px] text-xs',
  md: 'w-11 h-[60px] rounded-[6px] text-sm',
  lg: 'w-[54px] h-[74px] rounded-[8px] text-base',
  xl: 'w-[54px] h-[76px] sm:w-[62px] sm:h-[86px] lg:w-[70px] lg:h-[98px] rounded-[9px] text-lg',
};

const RANK_CLASSES: Readonly<Record<TileSize, string>> = {
  xs: 'text-[11px] leading-none',
  sm: 'text-[14px] leading-none',
  md: 'text-[17px] leading-none',
  lg: 'text-[22px] leading-none',
  xl: 'text-[24px] sm:text-[28px] lg:text-[32px] leading-none',
};

const SUIT_LABEL_CLASSES: Readonly<Record<TileSize, string>> = {
  xs: 'text-[9px] leading-none',
  sm: 'text-[11px] leading-none',
  md: 'text-[12px] leading-none',
  lg: 'text-[14px] leading-none',
  xl: 'text-[15px] sm:text-[16px] lg:text-[18px] leading-none',
};

const HONOR_CLASSES: Readonly<Record<TileSize, string>> = {
  xs: 'text-[15px] leading-none',
  sm: 'text-[20px] leading-none',
  md: 'text-[24px] leading-none',
  lg: 'text-[30px] leading-none',
  xl: 'text-[30px] sm:text-[36px] lg:text-[40px] leading-none',
};

function getSuitLabel(suit: TileSuit): string {
  switch (suit) {
    case 'wan':
      return '万';
    case 'tiao':
      return '条';
    case 'tong':
      return '筒';
    default:
      return '';
  }
}

export const TileView: React.FC<TileViewProps> = ({
  tileId,
  tileKind,
  faceDown = false,
  orientation = 'vertical',
  size = 'md',
  hunKind = null,
  disabled = false,
  selected = false,
  isTenpaiCandidate = false,
  isHighlighted = false,
  isWinTile = false,
  onClick,
  onMouseEnter,
  onMouseLeave,
  className = '',
  title,
}) => {
  const sizeCls = SIZE_CLASSES[size];
  const shadowCls =
    size === 'xs' || size === 'sm'
      ? 'tile-shadow-sm'
      : size === 'xl' || size === 'lg'
        ? 'tile-shadow-lg'
        : 'tile-shadow';

  if (faceDown || (tileId === undefined && tileKind === undefined)) {
    const faceDownSizeCls =
      orientation === 'horizontal'
        ? 'w-11 h-[22px] sm:w-14 sm:h-[24px] rounded-[4px]'
        : sizeCls;
    return (
      <div
        className={`relative inline-flex items-center justify-center border border-emerald-950/80 bg-gradient-to-br from-emerald-600 via-emerald-700 to-emerald-800 tile-back-shadow select-none shrink-0 ${faceDownSizeCls} ${className}`}
        title={title ?? '暗牌'}
      >
        <div className="w-[76%] h-[72%] rounded-[2px] border border-emerald-300/35 bg-emerald-700/40" />
      </div>
    );
  }

  const resolvedKind = tileKind !== undefined ? tileKind : tileIdToKind(tileId!);
  const suit = getTileSuit(resolvedKind);
  const rank = getTileRank(resolvedKind);
  const isHun = hunKind !== null && resolvedKind === hunKind;
  const interactive = Boolean(onClick) && !disabled;

  const renderFace = () => {
    if (suit === 'wan') {
      return (
        <div className="flex flex-col items-center justify-center gap-0.5 font-bold text-red-700">
          <span className={RANK_CLASSES[size]}>{CHINESE_NUMERALS[rank - 1]}</span>
          <span className={SUIT_LABEL_CLASSES[size]}>{getSuitLabel(suit)}</span>
        </div>
      );
    }

    if (suit === 'tiao') {
      return (
        <div className="flex flex-col items-center justify-center gap-0.5 font-bold text-emerald-700">
          <span className={RANK_CLASSES[size]}>{CHINESE_NUMERALS[rank - 1]}</span>
          <div className="flex items-center gap-[1px]">
            <span className={`${SUIT_LABEL_CLASSES[size]} tracking-tight`}>条</span>
          </div>
          {size === 'xl' || size === 'lg' || size === 'md' ? (
            <div className="flex gap-[2px] mt-[2px]" aria-hidden="true">
              {Array.from({ length: Math.min(rank, 4) }).map((_, i) => (
                <span
                  key={i}
                  className={`${size === 'xl' ? 'w-[3px] h-[7px]' : 'w-[2px] h-[5px]'} rounded-full bg-emerald-600/80`}
                />
              ))}
            </div>
          ) : null}
        </div>
      );
    }

    if (suit === 'tong') {
      return (
        <div className="flex flex-col items-center justify-center gap-0.5 font-bold text-blue-700">
          <span className={RANK_CLASSES[size]}>{CHINESE_NUMERALS[rank - 1]}</span>
          <span className={SUIT_LABEL_CLASSES[size]}>{getSuitLabel(suit)}</span>
          {size === 'xl' || size === 'lg' || size === 'md' ? (
            <div className="flex gap-[3px] mt-[2px]" aria-hidden="true">
              {Array.from({ length: Math.min(rank, 3) }).map((_, i) => (
                <span
                  key={i}
                  className={`${size === 'xl' ? 'w-[6px] h-[6px]' : 'w-[5px] h-[5px]'} rounded-full border border-blue-600 bg-blue-400/40`}
                />
              ))}
            </div>
          ) : null}
        </div>
      );
    }

    if (suit === 'wind') {
      return (
        <span className={`font-extrabold text-slate-800 ${HONOR_CLASSES[size]}`}>
          {WIND_CHARS[rank - 1]}
        </span>
      );
    }

    if (suit === 'dragon') {
      const char = DRAGON_CHARS[rank - 1];
      if (rank === 1) {
        return <span className={`font-extrabold text-red-700 ${HONOR_CLASSES[size]}`}>{char}</span>;
      }
      if (rank === 2) {
        return (
          <span className={`font-extrabold text-emerald-700 ${HONOR_CLASSES[size]}`}>{char}</span>
        );
      }
      return (
        <div
          className={`flex items-center justify-center border-2 border-sky-700/75 rounded-[3px] bg-sky-50/60 ${
            size === 'xs'
              ? 'w-4 h-5'
              : size === 'sm'
                ? 'w-5 h-7'
                : size === 'md'
                  ? 'w-6 h-8'
                  : size === 'lg'
                    ? 'w-8 h-11'
                    : 'w-9 h-12 sm:w-10 sm:h-14'
          }`}
          title="白板"
        >
          <span
            className={`font-bold text-sky-800/75 ${
              size === 'xl' ? 'text-sm' : size === 'lg' ? 'text-xs' : 'text-[10px]'
            }`}
          >
            白
          </span>
        </div>
      );
    }

    // Flower tiles: 1..4 = 春夏秋冬 (Seasons, crimson/amber), 5..8 = 梅兰竹菊 (Gentlemen, plum/indigo)
    const isSeason = rank <= 4;
    const flowerNum = isSeason ? rank : rank - 4;
    return (
      <div className="relative w-full h-full flex flex-col items-center justify-center">
        <span
          className={`absolute top-0.5 right-1 font-mono font-bold leading-none ${
            size === 'xs' ? 'text-[7px]' : size === 'sm' ? 'text-[8px]' : 'text-[10px]'
          } ${isSeason ? 'text-rose-600/90' : 'text-indigo-600/90'}`}
        >
          {flowerNum}
        </span>
        <span
          className={`font-extrabold ${HONOR_CLASSES[size]} ${
            isSeason ? 'text-rose-700' : 'text-purple-800'
          }`}
        >
          {FLOWER_CHARS[rank - 1]}
        </span>
        {size !== 'xs' && (
          <span
            className={`leading-none font-semibold mt-0.5 ${
              size === 'sm' ? 'text-[7px]' : 'text-[9px]'
            } ${isSeason ? 'text-amber-700/80' : 'text-emerald-700/80'}`}
          >
            {isSeason ? '季' : '花'}
          </span>
        )}
      </div>
    );
  };

  const stateClasses = [
    disabled
      ? 'bg-[#dedad0] opacity-60 cursor-not-allowed grayscale-[35%]'
      : 'bg-gradient-to-b from-[#fffdf7] to-[#f4eedc]',
    selected ? '-translate-y-3.5 ring-2 ring-amber-400 shadow-lg shadow-amber-500/35' : '',
    !selected && interactive
      ? 'cursor-pointer hover:-translate-y-2 hover:ring-2 hover:ring-amber-300/80 transition-transform duration-150'
      : 'transition-transform duration-150',
    isHighlighted ? 'ring-2 ring-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.65)]' : '',
    isWinTile ? 'ring-2 ring-rose-500 shadow-[0_0_14px_rgba(244,63,94,0.7)]' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const content = (
    <>
      {renderFace()}

      {isHun && (
        <span
          className={`absolute -top-1 -left-1 rounded bg-gradient-to-br from-amber-400 to-orange-600 text-white font-extrabold shadow-sm border border-amber-200 flex items-center justify-center leading-none ${
            size === 'xs'
              ? 'text-[8px] px-0.5 py-[1px]'
              : size === 'sm'
                ? 'text-[9px] px-1 py-[1px]'
                : 'text-[10px] px-1 py-[2px]'
          }`}
        >
          混
        </span>
      )}

      {isTenpaiCandidate && !disabled && (
        <span
          className={`absolute -top-1.5 -right-1 rounded-full bg-sky-500 text-white font-bold shadow border border-white flex items-center justify-center leading-none ${
            size === 'xs' || size === 'sm' ? 'text-[8px] w-3.5 h-3.5' : 'text-[10px] w-4 h-4'
          }`}
          title="打出可听牌"
        >
          听
        </span>
      )}
    </>
  );

  const baseClassName = `relative inline-flex items-center justify-center border border-[#cfc6b0] select-none shrink-0 ${sizeCls} ${shadowCls} ${stateClasses} ${className}`;

  if (interactive) {
    return (
      <button
        type="button"
        onClick={onClick}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        title={title}
        className={baseClassName}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      aria-disabled={disabled || undefined}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      title={title}
      className={baseClassName}
    >
      {content}
    </div>
  );
};
