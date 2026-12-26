import type { AudioCueEvent, BgmTrackMeta } from '../protocol';

export type BgmPlayMode = 'sequence' | 'single' | 'shuffle';

export interface AudioPreferences {
  readonly bgmEnabled: boolean;
  readonly bgmMuted: boolean;
  /** Normalized volume in [0, 1] */
  readonly bgmVolume: number;
  readonly bgmMode: BgmPlayMode;
  readonly sfxEnabled: boolean;
  /** Normalized volume in [0, 1] */
  readonly sfxVolume: number;
}

export interface BgmPlaybackState {
  readonly tracks: readonly BgmTrackMeta[];
  readonly currentTrackId: string | null;
  readonly currentTrack: BgmTrackMeta | null;
  readonly hasTracks: boolean;
  readonly isPlaying: boolean;
  readonly autoplayBlocked: boolean;
  readonly mode: BgmPlayMode;
  readonly enabled: boolean;
  readonly muted: boolean;
  readonly volume: number;
  readonly currentTime: number;
  readonly duration: number;
}

export interface AudioManagerSnapshot {
  readonly bgm: BgmPlaybackState;
  readonly preferences: AudioPreferences;
}

export type AudioListener = (snapshot: AudioManagerSnapshot) => void;

export type SfxSoundKind = AudioCueEvent['kind'];

export interface SfxController {
  isEnabled(): boolean;
  setEnabled(enabled: boolean): void;
  getVolume(): number;
  setVolume(volume: number): void;
  playCue(cue: AudioCueEvent): void;
  unlock(): Promise<void> | void;
  dispose(): void;
}

export interface BgmController {
  setTracks(tracks: readonly BgmTrackMeta[]): void;
  getState(): BgmPlaybackState;
  play(): Promise<void>;
  pause(): void;
  togglePlay(): Promise<void>;
  next(): Promise<void>;
  prev(): Promise<void>;
  selectTrack(trackId: string): Promise<void>;
  setMode(mode: BgmPlayMode): void;
  setEnabled(enabled: boolean): void;
  setMuted(muted: boolean): void;
  setVolume(volume: number): void;
  seek(timeSeconds: number): void;
  handleUserInteraction(): void;
  dispose(): void;
}

export interface AudioManager {
  readonly bgm: BgmController;
  readonly sfx: SfxController;

  getSnapshot(): AudioManagerSnapshot;
  subscribe(listener: AudioListener): () => void;

  loadBgmTracks(tracks: readonly BgmTrackMeta[]): void;
  handleAudioCues(cues: readonly AudioCueEvent[]): void;

  setBgmEnabled(enabled: boolean): void;
  setBgmMuted(muted: boolean): void;
  setBgmVolume(volume: number): void;
  setBgmMode(mode: BgmPlayMode): void;
  setSfxEnabled(enabled: boolean): void;
  setSfxVolume(volume: number): void;

  notifyUserInteraction(): void;
  dispose(): void;
}
