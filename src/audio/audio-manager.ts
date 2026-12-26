import type { AudioCueEvent, BgmTrackMeta } from '../protocol';
import { createBgmController, type HtmlAudioLike } from './bgm-player';
import {
  AUDIO_PREFERENCES_STORAGE_KEY,
  loadAudioPreferences,
  saveAudioPreferences,
  type StorageLike,
} from './preferences';
import {
  createSfxController,
  type SfxAudioContextFactory,
} from './sfx-synth';
import type {
  AudioListener,
  AudioManager,
  AudioManagerSnapshot,
  AudioPreferences,
  BgmPlaybackState,
  BgmPlayMode,
} from './types';

export interface CreateAudioManagerOptions {
  readonly storage?: StorageLike | null;
  readonly storageKey?: string;
  readonly createAudioContext?: SfxAudioContextFactory;
  readonly createAudioElement?: () => HtmlAudioLike | null;
  readonly random?: () => number;
  readonly initialTracks?: readonly BgmTrackMeta[];
}

export function createAudioManager(
  options: CreateAudioManagerOptions = {},
): AudioManager {
  const storage = options.storage;
  const storageKey = options.storageKey ?? AUDIO_PREFERENCES_STORAGE_KEY;
  const listeners = new Set<AudioListener>();
  let disposed = false;

  let preferences: AudioPreferences = loadAudioPreferences(storage, storageKey);

  const sfx = createSfxController({
    enabled: preferences.sfxEnabled,
    volume: preferences.sfxVolume,
    createAudioContext: options.createAudioContext,
  });

  function persistIfChanged(nextPrefs: AudioPreferences): void {
    const changed =
      nextPrefs.bgmEnabled !== preferences.bgmEnabled ||
      nextPrefs.bgmMuted !== preferences.bgmMuted ||
      nextPrefs.bgmVolume !== preferences.bgmVolume ||
      nextPrefs.bgmMode !== preferences.bgmMode ||
      nextPrefs.sfxEnabled !== preferences.sfxEnabled ||
      nextPrefs.sfxVolume !== preferences.sfxVolume;

    if (changed) {
      preferences = nextPrefs;
      saveAudioPreferences(preferences, storage, storageKey);
    }
  }

  function notifyListeners(bgmState: BgmPlaybackState): void {
    if (disposed || listeners.size === 0) {
      return;
    }
    const snapshot: AudioManagerSnapshot = {
      bgm: bgmState,
      preferences: { ...preferences },
    };
    for (const listener of [...listeners]) {
      listener(snapshot);
    }
  }

  const bgm = createBgmController({
    enabled: preferences.bgmEnabled,
    muted: preferences.bgmMuted,
    volume: preferences.bgmVolume,
    mode: preferences.bgmMode,
    createAudioElement: options.createAudioElement,
    random: options.random,
    onStateChange: (bgmState) => {
      if (disposed) {
        return;
      }
      persistIfChanged({
        ...preferences,
        bgmEnabled: bgmState.enabled,
        bgmMuted: bgmState.muted,
        bgmVolume: bgmState.volume,
        bgmMode: bgmState.mode,
      });
      notifyListeners(bgmState);
    },
  });

  if (options.initialTracks && options.initialTracks.length > 0) {
    bgm.setTracks(options.initialTracks);
  }

  return {
    bgm,
    sfx,

    getSnapshot(): AudioManagerSnapshot {
      return {
        bgm: bgm.getState(),
        preferences: { ...preferences },
      };
    },

    subscribe(listener: AudioListener): () => void {
      if (disposed) {
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    loadBgmTracks(tracks: readonly BgmTrackMeta[]): void {
      if (disposed) {
        return;
      }
      bgm.setTracks(tracks);
    },

    handleAudioCues(cues: readonly AudioCueEvent[]): void {
      if (disposed || cues.length === 0) {
        return;
      }
      for (const cue of cues) {
        sfx.playCue(cue);
      }
    },

    setBgmEnabled(enabled: boolean): void {
      if (disposed) {
        return;
      }
      bgm.setEnabled(enabled);
    },

    setBgmMuted(muted: boolean): void {
      if (disposed) {
        return;
      }
      bgm.setMuted(muted);
    },

    setBgmVolume(volume: number): void {
      if (disposed) {
        return;
      }
      bgm.setVolume(volume);
    },

    setBgmMode(mode: BgmPlayMode): void {
      if (disposed) {
        return;
      }
      bgm.setMode(mode);
    },

    setSfxEnabled(enabled: boolean): void {
      if (disposed) {
        return;
      }
      sfx.setEnabled(enabled);
      const nextEnabled = sfx.isEnabled();
      if (nextEnabled !== preferences.sfxEnabled) {
        persistIfChanged({
          ...preferences,
          sfxEnabled: nextEnabled,
        });
        notifyListeners(bgm.getState());
      }
    },

    setSfxVolume(volume: number): void {
      if (disposed) {
        return;
      }
      sfx.setVolume(volume);
      const nextVolume = sfx.getVolume();
      if (nextVolume !== preferences.sfxVolume) {
        persistIfChanged({
          ...preferences,
          sfxVolume: nextVolume,
        });
        notifyListeners(bgm.getState());
      }
    },

    notifyUserInteraction(): void {
      if (disposed) {
        return;
      }
      void sfx.unlock();
      bgm.handleUserInteraction();
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      listeners.clear();
      bgm.dispose();
      sfx.dispose();
    },
  };
}
