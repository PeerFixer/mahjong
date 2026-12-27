import { describe, expect, it, vi } from 'vitest';
import type { AudioCueEvent, BgmTrackMeta } from '../../src/protocol';
import {
  AUDIO_PREFERENCES_STORAGE_KEY,
  createAudioManager,
  type AudioManagerSnapshot,
  type HtmlAudioLike,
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

function makeTrack(id: string): BgmTrackMeta {
  return {
    id,
    title: `Song ${id}`,
    originalFilename: `${id}.mp3`,
    format: 'mp3',
    mimeType: 'audio/mpeg',
    sizeBytes: 2048,
    enabled: true,
    order: 0,
    uploadedAt: '2026-01-01T00:00:00.000Z',
    streamUrl: `/api/bgm/${id}/stream`,
  };
}

function createFakeAudio(blockedInitially = false): HtmlAudioLike & {
  unblock(): void;
} {
  let blocked = blockedInitially;
  const listeners = new Map<string, Set<() => void>>();

  const el: HtmlAudioLike & { unblock(): void } = {
    src: '',
    volume: 1,
    muted: false,
    loop: false,
    currentTime: 0,
    paused: true,
    play() {
      if (blocked) {
        return Promise.reject(
          Object.assign(new Error('Autoplay blocked'), { name: 'NotAllowedError' }),
        );
      }
      el.paused = false;
      return Promise.resolve();
    },
    pause() {
      el.paused = true;
    },
    addEventListener(type: string, fn: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
    unblock() {
      blocked = false;
    },
  };
  return el;
}

function createFakeAudioContext() {
  let state: AudioContextState = 'suspended';
  const oscCount = { count: 0 };
  const resumeSpy = vi.fn(async () => {
    state = 'running';
  });
  const closeSpy = vi.fn(async () => {
    state = 'closed';
  });

  const makeParam = () => ({
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  });

  const ctx = {
    get state() {
      return state;
    },
    currentTime: 1,
    sampleRate: 44100,
    destination: {} as AudioDestinationNode,
    resume: resumeSpy,
    close: closeSpy,
    createOscillator: vi.fn(() => {
      oscCount.count++;
      return {
        type: 'sine',
        frequency: makeParam(),
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      } as unknown as OscillatorNode;
    }),
    createGain: vi.fn(() => ({
      gain: makeParam(),
      connect: vi.fn(),
    })) as unknown as AudioContext['createGain'],
  } as unknown as AudioContext;

  return { ctx, oscCount, resumeSpy, closeSpy };
}

const flushMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('audio/audio-manager', () => {
  it('loads persisted preferences on init and persists updates + notifies subscribers', () => {
    const storage = createMemoryStorage({
      [AUDIO_PREFERENCES_STORAGE_KEY]: JSON.stringify({
        bgmEnabled: false,
        bgmMuted: true,
        bgmVolume: 0.3,
        bgmMode: 'single',
        sfxEnabled: true,
        sfxVolume: 0.6,
      }),
    });

    const manager = createAudioManager({
      storage,
      createAudioElement: () => createFakeAudio(),
      createAudioContext: () => createFakeAudioContext().ctx,
    });

    const initial = manager.getSnapshot();
    expect(initial.preferences).toEqual({
      bgmEnabled: false,
      bgmMuted: true,
      bgmVolume: 0.3,
      bgmMode: 'single',
      sfxEnabled: true,
      sfxVolume: 0.6,
    });
    expect(initial.bgm.mode).toBe('single');
    expect(initial.bgm.muted).toBe(true);
    expect(initial.bgm.volume).toBe(0.3);

    const snapshots: AudioManagerSnapshot[] = [];
    const unsubscribe = manager.subscribe((snap) => snapshots.push(snap));

    manager.setBgmMode('shuffle');
    manager.setBgmVolume(0.8);
    manager.setBgmMuted(false);
    manager.setSfxEnabled(false);
    manager.setSfxVolume(0.4);

    expect(snapshots.length).toBe(5);
    expect(manager.getSnapshot().preferences).toEqual({
      bgmEnabled: false,
      bgmMuted: false,
      bgmVolume: 0.8,
      bgmMode: 'shuffle',
      sfxEnabled: false,
      sfxVolume: 0.4,
    });

    const saved = JSON.parse(storage.data.get(AUDIO_PREFERENCES_STORAGE_KEY)!);
    expect(saved).toEqual(manager.getSnapshot().preferences);

    unsubscribe();
    manager.setSfxEnabled(true);
    expect(snapshots.length).toBe(5);
    manager.dispose();
  });

  it('dispatches batch AudioCueEvents to SFX synth', () => {
    const fakeCtx = createFakeAudioContext();
    const manager = createAudioManager({
      storage: createMemoryStorage(),
      createAudioElement: () => createFakeAudio(),
      createAudioContext: () => fakeCtx.ctx,
    });

    const cues: AudioCueEvent[] = [
      { kind: 'tile_discard', seat: 0, tile: 5 },
      { kind: 'turn_attention', reason: 'claim_available' },
    ];

    manager.handleAudioCues(cues);
    expect(fakeCtx.oscCount.count).toBeGreaterThanOrEqual(4);
    manager.dispose();
  });

  it('wakes up both suspended AudioContext and autoplay-blocked BGM on notifyUserInteraction', async () => {
    const fakeAudio = createFakeAudio(true);
    const fakeCtx = createFakeAudioContext();
    const storage = createMemoryStorage({
      [AUDIO_PREFERENCES_STORAGE_KEY]: JSON.stringify({ bgmEnabled: true }),
    });
    const manager = createAudioManager({
      storage,
      createAudioElement: () => fakeAudio,
      createAudioContext: () => fakeCtx.ctx,
    });

    manager.loadBgmTracks([makeTrack('bgm1')]);
    await flushMicrotasks();

    expect(manager.getSnapshot().bgm.autoplayBlocked).toBe(true);
    expect(manager.getSnapshot().bgm.isPlaying).toBe(false);

    fakeAudio.unblock();
    manager.notifyUserInteraction();
    await flushMicrotasks();

    expect(fakeCtx.resumeSpy).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot().bgm.autoplayBlocked).toBe(false);
    expect(manager.getSnapshot().bgm.isPlaying).toBe(true);

    manager.dispose();
    expect(fakeCtx.closeSpy).toHaveBeenCalledTimes(1);
  });
});
