import React from 'react';
import type { ReplayKeyFrame, SeatIndex } from '../../core';
import { formatSeatLabel } from '../utils/format';

export interface ReplayControlsProps {
  currentStep: number;
  totalSteps: number;
  isPlaying: boolean;
  godMode: boolean;
  viewerSeat: SeatIndex;
  seatNames?: readonly [string, string, string, string];
  keyFrames: readonly ReplayKeyFrame[];
  onStepBackward: () => void;
  onStepForward: () => void;
  onTogglePlay: () => void;
  onJumpToStep: (step: number) => void;
  onJumpToKeyFrame: (index: number) => void;
  onToggleGodMode: () => void;
  onChangeViewerSeat: (seat: SeatIndex) => void;
  onExitReplay: () => void;
}

const SEATS: readonly SeatIndex[] = [0, 1, 2, 3];

export const ReplayControls: React.FC<ReplayControlsProps> = ({
  currentStep,
  totalSteps,
  isPlaying,
  godMode,
  viewerSeat,
  seatNames,
  keyFrames,
  onStepBackward,
  onStepForward,
  onTogglePlay,
  onJumpToStep,
  onJumpToKeyFrame,
  onToggleGodMode,
  onChangeViewerSeat,
  onExitReplay,
}) => {
  return (
    <div className="shrink-0 bg-slate-950/95 border-t border-sky-500/40 px-4 py-2.5 flex flex-col gap-2 z-30">
      {/* Main playback row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-md bg-sky-500/20 border border-sky-400/50 text-sky-200 text-xs font-bold">
            牌谱回放模式
          </span>

          <button
            type="button"
            disabled={currentStep <= 0}
            onClick={onStepBackward}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-600 text-slate-100 text-xs font-semibold cursor-pointer transition"
          >
            ◀ 上一步
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            className={`px-4 py-1.5 rounded-lg font-bold text-xs cursor-pointer transition ${
              isPlaying
                ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            {isPlaying ? '⏸ 暂停' : '▶ 自动播放'}
          </button>

          <button
            type="button"
            disabled={currentStep >= totalSteps}
            onClick={onStepForward}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-600 text-slate-100 text-xs font-semibold cursor-pointer transition"
          >
            下一步 ▶
          </button>
        </div>

        {/* Progress Scrubber */}
        <div className="flex-1 min-w-[180px] max-w-md flex items-center gap-3">
          <input
            type="range"
            min={0}
            max={totalSteps}
            value={currentStep}
            onChange={(e) => onJumpToStep(Number(e.target.value))}
            className="w-full accent-sky-400 cursor-pointer"
          />
          <span className="text-xs font-mono text-slate-300 whitespace-nowrap tabular-nums">
            {currentStep} / {totalSteps}
          </span>
        </div>

        {/* Perspective & Exit Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-slate-900 border border-slate-700 rounded-lg p-0.5 text-[11px]">
            <span className="px-1.5 text-slate-400">视角:</span>
            {SEATS.map((seat) => (
              <button
                key={seat}
                type="button"
                onClick={() => onChangeViewerSeat(seat)}
                className={`px-2 py-1 rounded transition cursor-pointer ${
                  viewerSeat === seat
                    ? 'bg-sky-600 text-white font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {seatNames?.[seat] ?? formatSeatLabel(seat, 0)}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleGodMode}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition ${
              godMode
                ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                : 'bg-slate-800 border-slate-600 text-slate-300'
            }`}
          >
            {godMode ? '明牌视角（全亮）' : '暗牌视角'}
          </button>

          <button
            type="button"
            onClick={onExitReplay}
            className="px-3.5 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer transition"
          >
            退出回放
          </button>
        </div>
      </div>

      {/* Key Frames row */}
      {keyFrames.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <span className="text-[11px] text-slate-400 shrink-0 mr-1">关键节点跳转：</span>
          {keyFrames.map((kf, idx) => {
            const isAtOrNear = currentStep === kf.eventIndex + 1;
            const badgeColor =
              kf.kind === 'hu'
                ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                : kf.kind === 'kong'
                  ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                  : kf.kind === 'chi'
                    ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                    : kf.kind === 'draw'
                      ? 'border-slate-500/60 bg-slate-700/50 text-slate-200'
                      : 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200';
            return (
              <button
                key={`${kf.eventIndex}-${idx}`}
                type="button"
                onClick={() => onJumpToKeyFrame(idx)}
                className={`px-2 py-0.5 rounded border text-[11px] font-medium shrink-0 cursor-pointer transition ${badgeColor} ${
                  isAtOrNear ? 'ring-2 ring-white' : 'hover:brightness-125'
                }`}
              >
                {kf.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
