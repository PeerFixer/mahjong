import type { BgmTrackMeta } from '../protocol';
import {
  clampVolume,
  DEFAULT_AUDIO_PREFERENCES,
  isValidBgmPlayMode,
} from './preferences';
import type { BgmController, BgmPlaybackState, BgmPlayMode } from './types';

export interface HtmlAudioLike {
  src: string;
  volume: number;
  muted: boolean;
  loop: boolean;
  currentTime: number;
  readonly duration?: number;
  paused: boolean;
  play(): Promise<void> | void;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface BgmControllerOptions {
  readonly enabled?: boolean;
  readonly muted?: boolean;
  readonly volume?: number;
  readonly mode?: BgmPlayMode;
  readonly createAudioElement?: () => HtmlAudioLike | null;
  readonly random?: () => number;
  readonly onStateChange?: (state: BgmPlaybackState) => void;
}

function createDefaultAudioElement(): HtmlAudioLike | null {
  try {
    if (typeof globalThis === 'undefined') {
      return null;
    }
    const AudioCtor = (globalThis as { Audio?: new () => HtmlAudioLike }).Audio;
    if (typeof AudioCtor !== 'function') {
      return null;
    }
    const element = new AudioCtor();
    return element;
  } catch {
    return null;
  }
}

export function createBgmController(
  options: BgmControllerOptions = {},
): BgmController {
  const createAudioElement =
    options.createAudioElement ?? createDefaultAudioElement;
  const random = options.random ?? Math.random;
  const onStateChange = options.onStateChange;

  let tracks: readonly BgmTrackMeta[] = [];
  let currentIndex = -1;
  let enabled = options.enabled ?? DEFAULT_AUDIO_PREFERENCES.bgmEnabled;
  let muted = options.muted ?? DEFAULT_AUDIO_PREFERENCES.bgmMuted;
  let volume = clampVolume(
    options.volume ?? DEFAULT_AUDIO_PREFERENCES.bgmVolume,
    DEFAULT_AUDIO_PREFERENCES.bgmVolume,
  );
  let mode: BgmPlayMode = isValidBgmPlayMode(options.mode)
    ? options.mode
    : DEFAULT_AUDIO_PREFERENCES.bgmMode;

  let isPlaying = false;
  let autoplayBlocked = false;
  let wantPlay = false;
  let disposed = false;
  let currentTime = 0;
  let duration = 0;

  let audio: HtmlAudioLike | null = null;
  let loadedTrackId: string | null = null;
  let playRequestSeq = 0;
  const shuffleHistory: string[] = [];

  function getCurrentTrack(): BgmTrackMeta | null {
    if (currentIndex < 0 || currentIndex >= tracks.length) {
      return null;
    }
    return tracks[currentIndex] ?? null;
  }

  function buildState(): BgmPlaybackState {
    const currentTrack = getCurrentTrack();
    return {
      tracks,
      currentTrackId: currentTrack ? currentTrack.id : null,
      currentTrack,
      hasTracks: tracks.length > 0,
      isPlaying,
      autoplayBlocked,
      mode,
      enabled,
      muted,
      volume,
      currentTime,
      duration,
    };
  }

  function emitState(): void {
    if (!disposed && onStateChange) {
      onStateChange(buildState());
    }
  }

  function handleTrackEnded(): void {
    if (disposed || !enabled || tracks.length === 0) {
      return;
    }
    if (mode === 'single') {
      if (audio) {
        audio.currentTime = 0;
      }
      void attemptPlay();
      return;
    }
    void advanceTrack(1, true);
  }

  function handleTrackError(): void {
    if (disposed) {
      return;
    }
    isPlaying = false;
    emitState();
  }

  function normalizeSeconds(val: number | undefined): number {
    return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : 0;
  }

  function handleTimeOrDurationChange(): void {
    if (disposed || !audio) {
      return;
    }
    const nextDuration = normalizeSeconds(audio.duration);
    const nextTime = normalizeSeconds(audio.currentTime);
    const durationChanged = nextDuration !== duration;
    const timeChanged =
      Math.floor(nextTime) !== Math.floor(currentTime) ||
      Math.abs(nextTime - currentTime) >= 0.25;

    if (!durationChanged && !timeChanged) {
      return;
    }
    duration = nextDuration;
    currentTime = nextDuration > 0 ? Math.min(nextTime, nextDuration) : nextTime;
    emitState();
  }

  function ensureAudioElement(): HtmlAudioLike | null {
    if (disposed) {
      return null;
    }
    if (!audio) {
      try {
        audio = createAudioElement();
      } catch {
        audio = null;
      }
      if (audio) {
        audio.volume = volume;
        audio.muted = muted;
        audio.loop = mode === 'single';
        audio.addEventListener('ended', handleTrackEnded);
        audio.addEventListener('error', handleTrackError);
        audio.addEventListener('timeupdate', handleTimeOrDurationChange);
        audio.addEventListener('loadedmetadata', handleTimeOrDurationChange);
        audio.addEventListener('durationchange', handleTimeOrDurationChange);
      }
    }
    return audio;
  }

  function syncAudioTrack(resetPosition: boolean): HtmlAudioLike | null {
    const currentTrack = getCurrentTrack();
    if (!currentTrack) {
      return null;
    }
    const el = ensureAudioElement();
    if (!el) {
      return null;
    }

    el.volume = volume;
    el.muted = muted;
    el.loop = mode === 'single';

    if (loadedTrackId !== currentTrack.id || el.src !== currentTrack.streamUrl) {
      el.src = currentTrack.streamUrl;
      loadedTrackId = currentTrack.id;
      el.currentTime = 0;
      currentTime = 0;
      duration = normalizeSeconds(el.duration);
    } else if (resetPosition) {
      el.currentTime = 0;
      currentTime = 0;
    }

    return el;
  }

  async function attemptPlay(resetPosition = false): Promise<void> {
    if (disposed || tracks.length === 0) {
      isPlaying = false;
      autoplayBlocked = false;
      wantPlay = false;
      emitState();
      return;
    }

    if (!enabled) {
      isPlaying = false;
      autoplayBlocked = false;
      wantPlay = false;
      emitState();
      return;
    }

    if (currentIndex < 0) {
      currentIndex = 0;
    }

    const el = syncAudioTrack(resetPosition);
    if (!el) {
      isPlaying = false;
      autoplayBlocked = false;
      emitState();
      return;
    }

    wantPlay = true;
    const reqId = ++playRequestSeq;

    try {
      const result = el.play();
      if (result && typeof (result as Promise<void>).then === 'function') {
        await result;
      }
      if (disposed || reqId !== playRequestSeq) {
        return;
      }
      isPlaying = true;
      autoplayBlocked = false;
      emitState();
    } catch {
      if (disposed || reqId !== playRequestSeq) {
        return;
      }
      isPlaying = false;
      autoplayBlocked = true;
      emitState();
    }
  }

  function stopPlayback(clearWantPlay: boolean): void {
    playRequestSeq++;
    if (audio) {
      try {
        audio.pause();
      } catch {
        // ignore
      }
    }
    isPlaying = false;
    if (clearWantPlay) {
      wantPlay = false;
      autoplayBlocked = false;
    }
  }

  function pickShuffleIndex(excludeIndex: number): number {
    if (tracks.length <= 1) {
      return tracks.length === 1 ? 0 : -1;
    }
    const raw = random();
    const clamped = Number.isFinite(raw) ? Math.min(0.9999999, Math.max(0, raw)) : 0;
    let candidate = Math.floor(clamped * (tracks.length - 1));
    if (candidate >= excludeIndex) {
      candidate += 1;
    }
    return candidate;
  }

  async function advanceTrack(direction: 1 | -1, autoPlay: boolean): Promise<void> {
    if (disposed || tracks.length === 0) {
      return;
    }

    const prevTrack = getCurrentTrack();

    if (mode === 'shuffle' && tracks.length > 1) {
      if (direction === -1) {
        // Pop valid previous track from shuffle history if available
        let restoredIndex = -1;
        while (shuffleHistory.length > 0 && restoredIndex === -1) {
          const prevId = shuffleHistory.pop()!;
          const idx = tracks.findIndex((t) => t.id === prevId);
          if (idx !== -1 && idx !== currentIndex) {
            restoredIndex = idx;
          }
        }
        currentIndex =
          restoredIndex !== -1 ? restoredIndex : pickShuffleIndex(currentIndex);
      } else {
        if (prevTrack) {
          shuffleHistory.push(prevTrack.id);
          if (shuffleHistory.length > 50) {
            shuffleHistory.shift();
          }
        }
        currentIndex = pickShuffleIndex(currentIndex);
      }
    } else {
      const len = tracks.length;
      const base = currentIndex < 0 ? 0 : currentIndex;
      currentIndex = (base + direction + len) % len;
    }

    if (autoPlay && enabled) {
      await attemptPlay(true);
    } else {
      syncAudioTrack(true);
      emitState();
    }
  }

  return {
    setTracks(nextTracks: readonly BgmTrackMeta[]): void {
      if (disposed) {
        return;
      }

      const prevTrackId = getCurrentTrack()?.id ?? null;
      const wasActive = isPlaying || autoplayBlocked || (enabled && wantPlay);
      const hadTracks = tracks.length > 0;

      const enabledTracks = nextTracks.filter((track) => track.enabled);
      tracks = [...enabledTracks];

      if (tracks.length === 0) {
        currentIndex = -1;
        loadedTrackId = null;
        currentTime = 0;
        duration = 0;
        shuffleHistory.length = 0;
        stopPlayback(true);
        if (audio) {
          audio.src = '';
        }
        emitState();
        return;
      }

      const preservedIndex = prevTrackId
        ? tracks.findIndex((t) => t.id === prevTrackId)
        : -1;

      if (preservedIndex !== -1) {
        currentIndex = preservedIndex;
      } else {
        currentIndex = 0;
        loadedTrackId = null;
      }

      // If BGM is enabled and either we just received tracks for the first time
      // or playback was already active, start/resume playback (auto-handles autoplay block).
      if (enabled && (!hadTracks || wasActive || preservedIndex === -1)) {
        void attemptPlay(preservedIndex === -1);
      } else {
        emitState();
      }
    },

    getState(): BgmPlaybackState {
      return buildState();
    },

    async play(): Promise<void> {
      if (disposed || tracks.length === 0) {
        return;
      }
      if (!enabled) {
        enabled = true;
      }
      await attemptPlay(false);
    },

    pause(): void {
      if (disposed) {
        return;
      }
      stopPlayback(true);
      emitState();
    },

    async togglePlay(): Promise<void> {
      if (disposed || tracks.length === 0) {
        return;
      }
      if (isPlaying) {
        stopPlayback(true);
        emitState();
      } else {
        if (!enabled) {
          enabled = true;
        }
        await attemptPlay(false);
      }
    },

    async next(): Promise<void> {
      const shouldPlay = isPlaying || enabled;
      await advanceTrack(1, shouldPlay);
    },

    async prev(): Promise<void> {
      const shouldPlay = isPlaying || enabled;
      await advanceTrack(-1, shouldPlay);
    },

    async selectTrack(trackId: string): Promise<void> {
      if (disposed || tracks.length === 0) {
        return;
      }
      const idx = tracks.findIndex((t) => t.id === trackId);
      if (idx === -1) {
        return;
      }
      const prevTrack = getCurrentTrack();
      if (mode === 'shuffle' && prevTrack && prevTrack.id !== trackId) {
        shuffleHistory.push(prevTrack.id);
      }
      currentIndex = idx;
      if (enabled) {
        await attemptPlay(true);
      } else {
        syncAudioTrack(true);
        emitState();
      }
    },

    setMode(nextMode: BgmPlayMode): void {
      if (disposed || !isValidBgmPlayMode(nextMode)) {
        return;
      }
      mode = nextMode;
      if (audio) {
        audio.loop = mode === 'single';
      }
      emitState();
    },

    setEnabled(nextEnabled: boolean): void {
      if (disposed) {
        return;
      }
      const normalized = Boolean(nextEnabled);
      if (enabled === normalized) {
        return;
      }
      enabled = normalized;
      if (!enabled) {
        stopPlayback(true);
        emitState();
      } else if (tracks.length > 0) {
        void attemptPlay(false);
      } else {
        emitState();
      }
    },

    setMuted(nextMuted: boolean): void {
      if (disposed) {
        return;
      }
      muted = Boolean(nextMuted);
      if (audio) {
        audio.muted = muted;
      }
      emitState();
    },

    setVolume(nextVolume: number): void {
      if (disposed) {
        return;
      }
      volume = clampVolume(nextVolume, volume);
      if (audio) {
        audio.volume = volume;
      }
      emitState();
    },

    seek(timeSeconds: number): void {
      if (disposed || tracks.length === 0 || !Number.isFinite(timeSeconds)) {
        return;
      }
      const maxDuration =
        duration > 0 ? duration : normalizeSeconds(audio?.duration);
      const clamped =
        maxDuration > 0
          ? Math.min(maxDuration, Math.max(0, timeSeconds))
          : Math.max(0, timeSeconds);
      currentTime = clamped;
      if (audio) {
        try {
          audio.currentTime = clamped;
        } catch {
          // ignore
        }
      }
      emitState();
    },

    handleUserInteraction(): void {
      if (disposed || !enabled || tracks.length === 0) {
        return;
      }
      if (autoplayBlocked || (wantPlay && !isPlaying)) {
        void attemptPlay(false);
      }
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      playRequestSeq++;
      isPlaying = false;
      autoplayBlocked = false;
      wantPlay = false;
      if (audio) {
        try {
          audio.pause();
        } catch {
          // ignore
        }
        audio.removeEventListener('ended', handleTrackEnded);
        audio.removeEventListener('error', handleTrackError);
        audio.removeEventListener('timeupdate', handleTimeOrDurationChange);
        audio.removeEventListener('loadedmetadata', handleTimeOrDurationChange);
        audio.removeEventListener('durationchange', handleTimeOrDurationChange);
        audio.src = '';
        audio = null;
      }
      currentTime = 0;
      duration = 0;
      loadedTrackId = null;
      tracks = [];
      currentIndex = -1;
      shuffleHistory.length = 0;
    },
  };
}
