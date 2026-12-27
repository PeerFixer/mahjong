import type { AudioPreferences, BgmPlayMode } from './types';

export const AUDIO_PREFERENCES_STORAGE_KEY = 'mahjong.audio.preferences.v1';

export const DEFAULT_AUDIO_PREFERENCES: AudioPreferences = Object.freeze({
  bgmEnabled: false,
  bgmMuted: false,
  bgmVolume: 0.45,
  bgmMode: 'sequence',
  sfxEnabled: true,
  sfxVolume: 0.75,
});

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const VALID_BGM_MODES: ReadonlySet<BgmPlayMode> = new Set([
  'sequence',
  'single',
  'shuffle',
]);

export function clampVolume(value: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function isValidBgmPlayMode(value: unknown): value is BgmPlayMode {
  return typeof value === 'string' && VALID_BGM_MODES.has(value as BgmPlayMode);
}

export function normalizeAudioPreferences(input: unknown): AudioPreferences {
  if (!input || typeof input !== 'object') {
    return { ...DEFAULT_AUDIO_PREFERENCES };
  }

  const raw = input as Partial<Record<keyof AudioPreferences, unknown>>;

  return {
    bgmEnabled:
      typeof raw.bgmEnabled === 'boolean'
        ? raw.bgmEnabled
        : DEFAULT_AUDIO_PREFERENCES.bgmEnabled,
    bgmMuted:
      typeof raw.bgmMuted === 'boolean'
        ? raw.bgmMuted
        : DEFAULT_AUDIO_PREFERENCES.bgmMuted,
    bgmVolume: clampVolume(
      raw.bgmVolume as number,
      DEFAULT_AUDIO_PREFERENCES.bgmVolume,
    ),
    bgmMode: isValidBgmPlayMode(raw.bgmMode)
      ? raw.bgmMode
      : DEFAULT_AUDIO_PREFERENCES.bgmMode,
    sfxEnabled:
      typeof raw.sfxEnabled === 'boolean'
        ? raw.sfxEnabled
        : DEFAULT_AUDIO_PREFERENCES.sfxEnabled,
    sfxVolume: clampVolume(
      raw.sfxVolume as number,
      DEFAULT_AUDIO_PREFERENCES.sfxVolume,
    ),
  };
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis === 'undefined') {
      return null;
    }
    const candidate = (globalThis as { localStorage?: StorageLike }).localStorage;
    if (
      candidate &&
      typeof candidate.getItem === 'function' &&
      typeof candidate.setItem === 'function'
    ) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

export function loadAudioPreferences(
  storage?: StorageLike | null,
  storageKey: string = AUDIO_PREFERENCES_STORAGE_KEY,
): AudioPreferences {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) {
    return { ...DEFAULT_AUDIO_PREFERENCES };
  }

  try {
    const raw = target.getItem(storageKey);
    if (!raw) {
      return { ...DEFAULT_AUDIO_PREFERENCES };
    }
    const parsed: unknown = JSON.parse(raw);
    return normalizeAudioPreferences(parsed);
  } catch {
    return { ...DEFAULT_AUDIO_PREFERENCES };
  }
}

export function saveAudioPreferences(
  preferences: AudioPreferences,
  storage?: StorageLike | null,
  storageKey: string = AUDIO_PREFERENCES_STORAGE_KEY,
): boolean {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) {
    return false;
  }

  try {
    const normalized = normalizeAudioPreferences(preferences);
    target.setItem(storageKey, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}
