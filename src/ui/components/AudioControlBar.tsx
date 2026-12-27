import React, { useRef, useState } from 'react';
import type { AudioManagerSnapshot, BgmPlaybackState, BgmPlayMode } from '../../audio/types';

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export interface TableMusicControlsProps {
  bgm: BgmPlaybackState;
  onPrevBgm: () => void;
  onToggleBgmPlay: () => void;
  onNextBgm: () => void;
  onSeekBgm: (timeSeconds: number) => void;
  onToggleBgmMute: () => void;
  onChangeBgmVolume: (volume: number) => void;
}

const EQ_BAR_HEIGHTS = [8, 12, 16, 11, 7] as const;

const SpeakerIcon: React.FC<{ volume: number; muted: boolean; className?: string }> = ({
  volume,
  muted,
  className = 'w-4 h-4',
}) => {
  const isMuted = muted || volume <= 0;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
      {isMuted ? (
        <>
          <line x1="22" y1="9" x2="16" y2="15" />
          <line x1="16" y1="9" x2="22" y2="15" />
        </>
      ) : volume < 0.5 ? (
        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      ) : (
        <>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </>
      )}
    </svg>
  );
};

export const TableMusicControls: React.FC<TableMusicControlsProps> = ({
  bgm,
  onPrevBgm,
  onToggleBgmPlay,
  onNextBgm,
  onSeekBgm,
  onToggleBgmMute,
  onChangeBgmVolume,
}) => {
  const disabled = !bgm.hasTracks;
  const trackTitle = bgm.currentTrack?.title ?? '暂无背景音乐';
  const duration = bgm.duration > 0 ? bgm.duration : 0;

  const barRef = useRef<HTMLDivElement | null>(null);
  const volumeBarRef = useRef<HTMLDivElement | null>(null);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [scrubVolume, setScrubVolume] = useState<number | null>(null);

  const displayedTime = scrubTime !== null ? scrubTime : bgm.currentTime;
  const clampedTime = duration > 0 ? Math.min(duration, Math.max(0, displayedTime)) : 0;
  const progressPct = duration > 0 ? (clampedTime / duration) * 100 : 0;
  const remainingTime = duration > 0 ? Math.max(0, duration - clampedTime) : 0;

  const displayedVolume = scrubVolume !== null ? scrubVolume : bgm.muted ? 0 : bgm.volume;
  const clampedVolume = Math.min(1, Math.max(0, displayedVolume));
  const volumePct = Math.round(clampedVolume * 100);

  const computeTimeFromClientX = (clientX: number): number | null => {
    const el = barRef.current;
    if (!el || duration <= 0) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * duration;
  };

  const computeVolumeFromClientX = (clientX: number): number | null => {
    const el = volumeBarRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const applyVolume = (next: number) => {
    if (bgm.muted && next > 0) {
      onToggleBgmMute();
    }
    onChangeBgmVolume(next);
  };

  const handleVolumePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const next = computeVolumeFromClientX(e.clientX);
    if (next !== null) {
      setScrubVolume(next);
      applyVolume(next);
    }
  };

  const handleVolumePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubVolume === null) return;
    const next = computeVolumeFromClientX(e.clientX);
    if (next !== null) {
      setScrubVolume(next);
      applyVolume(next);
    }
  };

  const handleVolumePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubVolume === null) return;
    const next = computeVolumeFromClientX(e.clientX) ?? scrubVolume;
    setScrubVolume(null);
    applyVolume(next);
  };

  const handleVolumeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      applyVolume(Math.max(0, Math.round((clampedVolume - 0.05) * 100) / 100));
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      applyVolume(Math.min(1, Math.round((clampedVolume + 0.05) * 100) / 100));
    }
  };

  const handleMuteClick = () => {
    if (disabled) return;
    if (bgm.muted && bgm.volume <= 0) {
      onChangeBgmVolume(0.45);
    }
    onToggleBgmMute();
  };

  const handleBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || duration <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const next = computeTimeFromClientX(e.clientX);
    if (next !== null) {
      setScrubTime(next);
    }
  };

  const handleBarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubTime === null) return;
    const next = computeTimeFromClientX(e.clientX);
    if (next !== null) {
      setScrubTime(next);
    }
  };

  const handleBarPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubTime === null) return;
    const next = computeTimeFromClientX(e.clientX) ?? scrubTime;
    setScrubTime(null);
    onSeekBgm(next);
  };

  return (
    <div
      className="w-[244px] sm:w-[260px] px-3.5 py-2.5 rounded-2xl bg-neutral-900/90 backdrop-blur-md border border-white/10 shadow-xl select-none flex flex-col gap-2"
      role="group"
      aria-label="对局背景音乐控制"
    >
      {/* Row 1: Title + Equalizer Bars */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span
          className={`text-[13px] font-semibold truncate ${
            disabled ? 'text-neutral-500' : 'text-neutral-100'
          }`}
          title={trackTitle}
        >
          {trackTitle}
        </span>

        <div className="flex items-center gap-[2.5px] h-4 shrink-0" aria-hidden="true">
          {EQ_BAR_HEIGHTS.map((height, idx) => (
            <span
              key={idx}
              style={{
                height: `${height}px`,
                animationDelay: `${idx * 130}ms`,
              }}
              className={`w-[2.5px] rounded-full transition-colors ${
                bgm.isPlaying
                  ? 'bg-rose-400/90 animate-music-eq'
                  : disabled
                    ? 'bg-neutral-700/60 scale-y-50'
                    : 'bg-neutral-500/60 scale-y-50'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Row 2: Elapsed Time | Progress Bar | Remaining Time */}
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-medium tabular-nums text-neutral-400 min-w-[30px]">
          {formatAudioTime(clampedTime)}
        </span>

        <div
          ref={barRef}
          role="slider"
          aria-label="播放进度"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(clampedTime)}
          aria-disabled={disabled || duration <= 0}
          onPointerDown={handleBarPointerDown}
          onPointerMove={handleBarPointerMove}
          onPointerUp={handleBarPointerUp}
          onPointerCancel={() => setScrubTime(null)}
          className={`group relative flex-1 h-4 flex items-center touch-none ${
            disabled || duration <= 0 ? 'cursor-default' : 'cursor-pointer'
          }`}
        >
          <div className="w-full h-1.5 group-hover:h-2 transition-all rounded-full bg-white/15 overflow-hidden">
            <div
              className="h-full rounded-full bg-neutral-300 group-hover:bg-neutral-100 transition-[background-color]"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <span className="text-[11px] font-medium tabular-nums text-neutral-400 min-w-[36px] text-right">
          {duration > 0 ? `-${formatAudioTime(remainingTime)}` : '--:--'}
        </span>
      </div>

      {/* Row 3: Prev / Play-Pause / Next + Volume Toggle */}
      <div className="flex items-center justify-between pt-0.5">
        <div className="w-7 shrink-0" aria-hidden="true" />

        <div className="flex items-center justify-center gap-4">
          <button
            type="button"
            disabled={disabled}
            onClick={onPrevBgm}
            aria-label="上一首"
            title={disabled ? '暂无背景音乐' : '上一首'}
            className={`w-8 h-7 rounded-lg flex items-center justify-center transition ${
              disabled
                ? 'text-neutral-600 cursor-not-allowed'
                : 'text-neutral-400 hover:text-neutral-100 hover:bg-white/8 active:scale-95 cursor-pointer'
            }`}
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5" aria-hidden="true">
              <path d="M11.2 6.8c.53-.34 1.2.04 1.2.67v9.06c0 .63-.67 1.01-1.2.67L4.4 12.67a.8.8 0 0 1 0-1.34l6.8-4.53Z" />
              <path d="M19.2 6.8c.53-.34 1.2.04 1.2.67v9.06c0 .63-.67 1.01-1.2.67l-6.8-4.53a.8.8 0 0 1 0-1.34l6.8-4.53Z" />
            </svg>
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={onToggleBgmPlay}
            aria-label={bgm.isPlaying ? '暂停背景音乐' : '播放背景音乐'}
            title={disabled ? '暂无背景音乐' : bgm.isPlaying ? '暂停' : '播放'}
            className={`w-9 h-7 rounded-lg flex items-center justify-center transition ${
              disabled
                ? 'text-neutral-600 cursor-not-allowed'
                : 'text-neutral-100 hover:text-white hover:bg-white/10 active:scale-95 cursor-pointer'
            }`}
          >
            {bgm.isPlaying ? (
              <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5" aria-hidden="true">
                <rect x="6" y="4.5" width="4.2" height="15" rx="1.4" />
                <rect x="13.8" y="4.5" width="4.2" height="15" rx="1.4" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5" aria-hidden="true">
                <path d="M7.6 5.45c0-.66.72-1.07 1.29-.73l10.2 6.05a.85.85 0 0 1 0 1.46l-10.2 6.05c-.57.34-1.29-.07-1.29-.73V5.45Z" />
              </svg>
            )}
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={onNextBgm}
            aria-label="下一首"
            title={disabled ? '暂无背景音乐' : '下一首'}
            className={`w-8 h-7 rounded-lg flex items-center justify-center transition ${
              disabled
                ? 'text-neutral-600 cursor-not-allowed'
                : 'text-neutral-400 hover:text-neutral-100 hover:bg-white/8 active:scale-95 cursor-pointer'
            }`}
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5" aria-hidden="true">
              <path d="M4.8 6.8c-.53-.34-1.2.04-1.2.67v9.06c0 .63.67 1.01 1.2.67l6.8-4.53a.8.8 0 0 0 0-1.34L4.8 6.8Z" />
              <path d="M12.8 6.8c-.53-.34-1.2.04-1.2.67v9.06c0 .63.67 1.01 1.2.67l6.8-4.53a.8.8 0 0 0 0-1.34L12.8 6.8Z" />
            </svg>
          </button>
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={() => setVolumeOpen((v) => !v)}
          aria-label="调节背景音乐音量"
          aria-expanded={volumeOpen && !disabled}
          title={disabled ? '暂无背景音乐' : volumeOpen ? '收起音量调节' : '调节音量'}
          className={`w-7 h-7 shrink-0 rounded-lg flex items-center justify-center transition ${
            disabled
              ? 'text-neutral-600 cursor-not-allowed'
              : volumeOpen
                ? 'text-neutral-100 bg-white/12 hover:bg-white/15 active:scale-95 cursor-pointer'
                : 'text-neutral-400 hover:text-neutral-100 hover:bg-white/8 active:scale-95 cursor-pointer'
          }`}
        >
          <SpeakerIcon volume={clampedVolume} muted={bgm.muted} className="w-4 h-4" />
        </button>
      </div>

      {/* Row 4 (Expandable): Inline Volume Control */}
      {volumeOpen && !disabled && (
        <div className="pt-2 border-t border-white/10 flex items-center gap-2">
          <button
            type="button"
            onClick={handleMuteClick}
            aria-label={bgm.muted || clampedVolume <= 0 ? '取消静音' : '静音'}
            title={bgm.muted || clampedVolume <= 0 ? '取消静音' : '静音'}
            className="w-6 h-6 shrink-0 rounded-md flex items-center justify-center text-neutral-300 hover:text-neutral-100 hover:bg-white/10 active:scale-95 cursor-pointer transition"
          >
            <SpeakerIcon volume={clampedVolume} muted={bgm.muted} className="w-3.5 h-3.5" />
          </button>

          <div
            ref={volumeBarRef}
            role="slider"
            tabIndex={0}
            aria-label="背景音乐音量"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={volumePct}
            onPointerDown={handleVolumePointerDown}
            onPointerMove={handleVolumePointerMove}
            onPointerUp={handleVolumePointerUp}
            onPointerCancel={() => setScrubVolume(null)}
            onKeyDown={handleVolumeKeyDown}
            className="group relative flex-1 h-4 flex items-center touch-none cursor-pointer focus:outline-none"
          >
            <div className="w-full h-1.5 group-hover:h-2 transition-all rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full rounded-full bg-neutral-300 group-hover:bg-neutral-100 transition-[background-color]"
                style={{ width: `${volumePct}%` }}
              />
            </div>
          </div>

          <span className="text-[11px] font-medium tabular-nums text-neutral-400 min-w-[30px] text-right">
            {volumePct}%
          </span>
        </div>
      )}
    </div>
  );
};

export interface SfxToggleButtonProps {
  enabled: boolean;
  onToggle: () => void;
}

export const SfxToggleButton: React.FC<SfxToggleButtonProps> = ({
  enabled,
  onToggle,
}) => (
  <button
    type="button"
    onClick={onToggle}
    title={enabled ? '关闭对局音效' : '开启对局音效'}
    className={`px-2 py-1 rounded-lg border text-xs font-medium cursor-pointer transition ${
      enabled
        ? 'bg-amber-500/20 border-amber-400/50 text-amber-200 hover:bg-amber-500/30'
        : 'bg-slate-900 border-slate-700 text-slate-400 hover:border-slate-500'
    }`}
  >
    {enabled ? '🔊 音效' : '🔇 静音'}
  </button>
);

export interface AudioControlBarProps {
  snapshot: AudioManagerSnapshot;
  compact?: boolean;
  onToggleBgmPlay: () => void;
  onPrevBgm: () => void;
  onNextBgm: () => void;
  onCycleBgmMode: () => void;
  onToggleBgmMute: () => void;
  onChangeBgmVolume: (volume: number) => void;
  onToggleSfx: () => void;
  onChangeSfxVolume: (volume: number) => void;
  onUnlockAutoplay: () => void;
}

const MODE_LABELS: Readonly<Record<BgmPlayMode, { icon: string; label: string }>> = {
  sequence: { icon: '↻', label: '列表顺序' },
  single: { icon: '↺', label: '单曲循环' },
  shuffle: { icon: '⇄', label: '随机播放' },
};

export const AudioControlBar: React.FC<AudioControlBarProps> = ({
  snapshot,
  compact = false,
  onToggleBgmPlay,
  onPrevBgm,
  onNextBgm,
  onCycleBgmMode,
  onToggleBgmMute,
  onChangeBgmVolume,
  onToggleSfx,
  onChangeSfxVolume,
  onUnlockAutoplay,
}) => {
  const [expanded, setExpanded] = useState(false);
  const { bgm, preferences } = snapshot;
  const modeInfo = MODE_LABELS[bgm.mode];

  if (compact) {
    return (
      <div className="relative flex items-center gap-1.5">
        {bgm.autoplayBlocked && bgm.hasTracks && (
          <button
            type="button"
            onClick={onUnlockAutoplay}
            className="px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-400/60 text-amber-200 text-[11px] font-semibold animate-pulse cursor-pointer hover:bg-amber-500/30 transition"
          >
            点击开启音乐
          </button>
        )}

        <button
          type="button"
          disabled={!bgm.hasTracks}
          onClick={onToggleBgmPlay}
          title={bgm.hasTracks ? (bgm.isPlaying ? '暂停背景音乐' : '播放背景音乐') : '暂无背景音乐'}
          className={`px-2 py-1 rounded-lg border text-xs font-medium transition ${
            !bgm.hasTracks
              ? 'bg-slate-900/60 border-slate-800 text-slate-500 cursor-not-allowed'
              : bgm.isPlaying
                ? 'bg-emerald-600/30 border-emerald-400/60 text-emerald-200 cursor-pointer hover:bg-emerald-600/40'
                : 'bg-slate-900 border-slate-700 text-slate-300 cursor-pointer hover:border-slate-500'
          }`}
        >
          {bgm.hasTracks ? (bgm.isPlaying ? '♫ 播放中' : '♫ 音乐') : '♫ 无曲目'}
        </button>

        <button
          type="button"
          onClick={onToggleSfx}
          title={preferences.sfxEnabled ? '关闭对局音效' : '开启对局音效'}
          className={`px-2 py-1 rounded-lg border text-xs font-medium cursor-pointer transition ${
            preferences.sfxEnabled
              ? 'bg-amber-500/20 border-amber-400/50 text-amber-200 hover:bg-amber-500/30'
              : 'bg-slate-900 border-slate-700 text-slate-400 hover:border-slate-500'
          }`}
        >
          {preferences.sfxEnabled ? '🔊 音效' : '🔇 静音'}
        </button>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs cursor-pointer transition"
          title="展开音频控制面板"
        >
          ⚙
        </button>

        {expanded && (
          <div className="absolute right-0 top-full mt-2 w-80 p-3.5 rounded-2xl bg-slate-950/95 backdrop-blur-md border border-emerald-700/60 shadow-2xl z-50 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-amber-200">背景音乐 & 音效控制</span>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                收起 ✕
              </button>
            </div>
            <FullAudioControls
              snapshot={snapshot}
              onToggleBgmPlay={onToggleBgmPlay}
              onPrevBgm={onPrevBgm}
              onNextBgm={onNextBgm}
              onCycleBgmMode={onCycleBgmMode}
              onToggleBgmMute={onToggleBgmMute}
              onChangeBgmVolume={onChangeBgmVolume}
              onToggleSfx={onToggleSfx}
              onChangeSfxVolume={onChangeSfxVolume}
              onUnlockAutoplay={onUnlockAutoplay}
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3 px-3.5 py-2 rounded-xl bg-slate-950/80 border border-emerald-800/50 text-xs">
      {/* BGM Controls */}
      <div className="flex items-center gap-1.5">
        <span className="text-emerald-300 font-semibold">BGM</span>
        {bgm.hasTracks ? (
          <>
            <button
              type="button"
              onClick={onPrevBgm}
              className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer flex items-center justify-center"
              title="上一首"
            >
              ⏮
            </button>
            <button
              type="button"
              onClick={onToggleBgmPlay}
              className={`px-2 py-1 rounded font-semibold cursor-pointer transition ${
                bgm.isPlaying
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
              title={bgm.isPlaying ? '暂停' : '播放'}
            >
              {bgm.isPlaying ? '⏸' : '▶'}
            </button>
            <button
              type="button"
              onClick={onNextBgm}
              className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer flex items-center justify-center"
              title="下一首"
            >
              ⏭
            </button>
            <button
              type="button"
              onClick={onCycleBgmMode}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              title={`切换播放模式（当前：${modeInfo.label}）`}
            >
              {modeInfo.icon} {modeInfo.label}
            </button>
            <span
              className="max-w-[140px] truncate text-slate-200 font-medium px-1"
              title={bgm.currentTrack?.title ?? ''}
            >
              {bgm.currentTrack?.title ?? '未选择曲目'}
            </span>
            <button
              type="button"
              onClick={onToggleBgmMute}
              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              title={bgm.muted ? '取消静音' : '静音'}
            >
              {bgm.muted ? '🔇' : '🔉'}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(bgm.volume * 100)}
              onChange={(e) => onChangeBgmVolume(Number(e.target.value) / 100)}
              className="w-16 accent-emerald-400 cursor-pointer"
              aria-label="BGM 音量"
            />
          </>
        ) : (
          <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-500">
            暂无背景音乐
          </span>
        )}

        {bgm.autoplayBlocked && bgm.hasTracks && (
          <button
            type="button"
            onClick={onUnlockAutoplay}
            className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 animate-pulse cursor-pointer"
          >
            点击唤醒播放
          </button>
        )}
      </div>

      <div className="h-4 w-px bg-slate-700 hidden sm:block" />

      {/* SFX Controls */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleSfx}
          className={`px-2 py-1 rounded border font-semibold cursor-pointer transition ${
            preferences.sfxEnabled
              ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
              : 'bg-slate-900 border-slate-700 text-slate-400'
          }`}
        >
          {preferences.sfxEnabled ? '🔊 音效开' : '🔇 音效关'}
        </button>
        <input
          type="range"
          min={0}
          max={100}
          disabled={!preferences.sfxEnabled}
          value={Math.round(preferences.sfxVolume * 100)}
          onChange={(e) => onChangeSfxVolume(Number(e.target.value) / 100)}
          className="w-16 accent-amber-400 cursor-pointer disabled:opacity-40"
          aria-label="音效音量"
        />
      </div>
    </div>
  );
};

const FullAudioControls: React.FC<Omit<AudioControlBarProps, 'compact'>> = ({
  snapshot,
  onToggleBgmPlay,
  onPrevBgm,
  onNextBgm,
  onCycleBgmMode,
  onToggleBgmMute,
  onChangeBgmVolume,
  onToggleSfx,
  onChangeSfxVolume,
  onUnlockAutoplay,
}) => {
  const { bgm, preferences } = snapshot;
  const modeInfo = MODE_LABELS[bgm.mode];

  return (
    <div className="space-y-3 text-xs">
      <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-emerald-300">背景音乐 (BGM)</span>
          {bgm.hasTracks ? (
            <button
              type="button"
              onClick={onCycleBgmMode}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
            >
              {modeInfo.icon} {modeInfo.label}
            </button>
          ) : (
            <span className="text-slate-500">暂无背景音乐</span>
          )}
        </div>

        {bgm.hasTracks ? (
          <>
            <div className="text-slate-200 truncate font-medium">
              当前曲目：{bgm.currentTrack?.title ?? '—'}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onPrevBgm}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              >
                ⏮
              </button>
              <button
                type="button"
                onClick={onToggleBgmPlay}
                className="flex-1 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
              >
                {bgm.isPlaying ? '⏸ 暂停' : '▶ 播放'}
              </button>
              <button
                type="button"
                onClick={onNextBgm}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              >
                ⏭
              </button>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onToggleBgmMute}
                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              >
                {bgm.muted ? '🔇' : '🔉'}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(bgm.volume * 100)}
                onChange={(e) => onChangeBgmVolume(Number(e.target.value) / 100)}
                className="flex-1 accent-emerald-400 cursor-pointer"
              />
              <span className="w-8 text-right tabular-nums text-slate-400">
                {Math.round(bgm.volume * 100)}%
              </span>
            </div>
            {bgm.autoplayBlocked && (
              <button
                type="button"
                onClick={onUnlockAutoplay}
                className="w-full py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 font-semibold cursor-pointer"
              >
                浏览器拦截自动播放，点击唤醒
              </button>
            )}
          </>
        ) : (
          <div className="text-[11px] text-slate-500">
            管理员可在 /admin 后台上传 mp3/wav/ogg 背景音乐
          </div>
        )}
      </div>

      <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-amber-300">对局音效 (SFX)</span>
          <button
            type="button"
            onClick={onToggleSfx}
            className={`px-2.5 py-0.5 rounded font-semibold cursor-pointer ${
              preferences.sfxEnabled
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            {preferences.sfxEnabled ? '已开启' : '已关闭'}
          </button>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-slate-400">音量</span>
          <input
            type="range"
            min={0}
            max={100}
            disabled={!preferences.sfxEnabled}
            value={Math.round(preferences.sfxVolume * 100)}
            onChange={(e) => onChangeSfxVolume(Number(e.target.value) / 100)}
            className="flex-1 accent-amber-400 cursor-pointer disabled:opacity-40"
          />
          <span className="w-8 text-right tabular-nums text-slate-400">
            {Math.round(preferences.sfxVolume * 100)}%
          </span>
        </div>
      </div>
    </div>
  );
};
