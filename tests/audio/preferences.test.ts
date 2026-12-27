import { describe, expect, it } from 'vitest';
import {
  AUDIO_PREFERENCES_STORAGE_KEY,
  clampVolume,
  DEFAULT_AUDIO_PREFERENCES,
  isValidBgmPlayMode,
  loadAudioPreferences,
  normalizeAudioPreferences,
  saveAudioPreferences,
  type StorageLike,
} from '../../src/audio';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

describe('audio/preferences', () => {
  it('clamps volume within [0, 1] and falls back on non-finite values', () => {
    expect(clampVolume(-0.5, 0.5)).toBe(0);
    expect(clampVolume(0, 0.5)).toBe(0);
    expect(clampVolume(0.35, 0.5)).toBe(0.35);
    expect(clampVolume(1, 0.5)).toBe(1);
    expect(clampVolume(2.5, 0.5)).toBe(1);
    expect(clampVolume(Number.NaN, 0.45)).toBe(0.45);
    expect(clampVolume(Number.POSITIVE_INFINITY, 0.45)).toBe(0.45);
  });

  it('validates BGM play modes', () => {
    expect(isValidBgmPlayMode('sequence')).toBe(true);
    expect(isValidBgmPlayMode('single')).toBe(true);
    expect(isValidBgmPlayMode('shuffle')).toBe(true);
    expect(isValidBgmPlayMode('random')).toBe(false);
    expect(isValidBgmPlayMode(null)).toBe(false);
  });

  it('normalizes partial and invalid preference objects safely', () => {
    const normalized = normalizeAudioPreferences({
      bgmEnabled: false,
      bgmMuted: true,
      bgmVolume: 1.8,
      bgmMode: 'invalid-mode',
      sfxEnabled: 'yes',
      sfxVolume: -1,
    });

    expect(normalized).toEqual({
      bgmEnabled: false,
      bgmMuted: true,
      bgmVolume: 1,
      bgmMode: DEFAULT_AUDIO_PREFERENCES.bgmMode,
      sfxEnabled: DEFAULT_AUDIO_PREFERENCES.sfxEnabled,
      sfxVolume: 0,
    });
  });

  it('persists and reloads preferences via storage', () => {
    const storage = createMemoryStorage();
    const prefs = {
      bgmEnabled: false,
      bgmMuted: true,
      bgmVolume: 0.25,
      bgmMode: 'shuffle' as const,
      sfxEnabled: true,
      sfxVolume: 0.9,
    };

    expect(saveAudioPreferences(prefs, storage)).toBe(true);
    expect(storage.data.has(AUDIO_PREFERENCES_STORAGE_KEY)).toBe(true);
    expect(loadAudioPreferences(storage)).toEqual(prefs);
  });

  it('defaults to BGM disabled and SFX enabled', () => {
    expect(DEFAULT_AUDIO_PREFERENCES.bgmEnabled).toBe(false);
    expect(DEFAULT_AUDIO_PREFERENCES.sfxEnabled).toBe(true);
  });

  it('falls back to defaults when storage is null, empty, or contains corrupted JSON', () => {
    expect(loadAudioPreferences(null)).toEqual(DEFAULT_AUDIO_PREFERENCES);

    const emptyStorage = createMemoryStorage();
    expect(loadAudioPreferences(emptyStorage)).toEqual(DEFAULT_AUDIO_PREFERENCES);

    const brokenStorage = createMemoryStorage({
      [AUDIO_PREFERENCES_STORAGE_KEY]: '{not valid json',
    });
    expect(loadAudioPreferences(brokenStorage)).toEqual(DEFAULT_AUDIO_PREFERENCES);
  });

  it('handles storage exceptions gracefully without throwing', () => {
    const throwingStorage: StorageLike = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };

    expect(loadAudioPreferences(throwingStorage)).toEqual(DEFAULT_AUDIO_PREFERENCES);
    expect(saveAudioPreferences(DEFAULT_AUDIO_PREFERENCES, throwingStorage)).toBe(false);
  });
});
