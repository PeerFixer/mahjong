export * from './types';
export {
  AUDIO_PREFERENCES_STORAGE_KEY,
  DEFAULT_AUDIO_PREFERENCES,
  clampVolume,
  isValidBgmPlayMode,
  normalizeAudioPreferences,
  loadAudioPreferences,
  saveAudioPreferences,
  type StorageLike,
} from './preferences';
export {
  createSfxController,
  type SfxAudioContextFactory,
  type SfxControllerOptions,
} from './sfx-synth';
export {
  createBgmController,
  type HtmlAudioLike,
  type BgmControllerOptions,
} from './bgm-player';
export {
  createAudioManager,
  type CreateAudioManagerOptions,
} from './audio-manager';
