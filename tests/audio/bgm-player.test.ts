import { describe, expect, it, vi } from 'vitest';
import type { BgmTrackMeta } from '../../src/protocol';
import { createBgmController, type HtmlAudioLike } from '../../src/audio';

function makeTrack(
  id: string,
  order: number,
  enabled = true,
): BgmTrackMeta {
  return {
    id,
    title: `Track ${id}`,
    originalFilename: `${id}.mp3`,
    format: 'mp3',
    mimeType: 'audio/mpeg',
    sizeBytes: 1024,
    enabled,
    order,
    uploadedAt: '2026-01-01T00:00:00.000Z',
    streamUrl: `/api/bgm/${id}/stream`,
  };
}

interface FakeAudioElement extends HtmlAudioLike {
  playSpy: ReturnType<typeof vi.fn>;
  pauseSpy: ReturnType<typeof vi.fn>;
  trigger(type: string): void;
  setPlayBehavior(behavior: () => Promise<void> | void): void;
}

function createFakeAudioElement(
  initialBehavior?: () => Promise<void> | void,
): FakeAudioElement {
  const listeners = new Map<string, Set<() => void>>();
  let playBehavior: () => Promise<void> | void =
    initialBehavior ?? (() => Promise.resolve());

  const audio: FakeAudioElement = {
    src: '',
    volume: 1,
    muted: false,
    loop: false,
    currentTime: 0,
    paused: true,
    playSpy: vi.fn(),
    pauseSpy: vi.fn(),
    play() {
      audio.playSpy();
      const res = playBehavior();
      if (res && typeof (res as Promise<void>).then === 'function') {
        return (res as Promise<void>).then(() => {
          audio.paused = false;
        });
      }
      audio.paused = false;
      return res;
    },
    pause() {
      audio.pauseSpy();
      audio.paused = true;
    },
    addEventListener(type: string, listener: () => void) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
    trigger(type: string) {
      for (const fn of [...(listeners.get(type) ?? [])]) {
        fn();
      }
    },
    setPlayBehavior(behavior: () => Promise<void> | void) {
      playBehavior = behavior;
    },
  };

  return audio;
}

const flushMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('audio/bgm-player', () => {
  it('degrades smoothly with empty track library', async () => {
    const audio = createFakeAudioElement();
    const bgm = createBgmController({
      createAudioElement: () => audio,
    });

    expect(bgm.getState().hasTracks).toBe(false);
    expect(bgm.getState().currentTrack).toBeNull();
    expect(bgm.getState().isPlaying).toBe(false);

    await expect(bgm.play()).resolves.toBeUndefined();
    await expect(bgm.togglePlay()).resolves.toBeUndefined();
    await expect(bgm.next()).resolves.toBeUndefined();
    await expect(bgm.prev()).resolves.toBeUndefined();
    await expect(bgm.selectTrack('missing')).resolves.toBeUndefined();
    expect(audio.playSpy).not.toHaveBeenCalled();
  });

  it('filters disabled tracks and plays in sequence mode with wrap-around', async () => {
    const audio = createFakeAudioElement();
    const bgm = createBgmController({
      mode: 'sequence',
      enabled: true,
      createAudioElement: () => audio,
    });

    bgm.setTracks([
      makeTrack('t1', 0, true),
      makeTrack('disabled', 1, false),
      makeTrack('t2', 2, true),
      makeTrack('t3', 3, true),
    ]);
    await flushMicrotasks();

    expect(bgm.getState().tracks.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    expect(bgm.getState().currentTrackId).toBe('t1');
    expect(bgm.getState().isPlaying).toBe(true);
    expect(audio.src).toBe('/api/bgm/t1/stream');

    // Simulate track ended -> advances to t2
    audio.trigger('ended');
    await flushMicrotasks();
    expect(bgm.getState().currentTrackId).toBe('t2');

    // Next -> t3 -> next wraps to t1
    await bgm.next();
    expect(bgm.getState().currentTrackId).toBe('t3');
    await bgm.next();
    expect(bgm.getState().currentTrackId).toBe('t1');

    // Prev wraps backwards to t3
    await bgm.prev();
    expect(bgm.getState().currentTrackId).toBe('t3');
  });

  it('supports single-track loop mode while still allowing manual next/prev', async () => {
    const audio = createFakeAudioElement();
    const bgm = createBgmController({
      mode: 'single',
      enabled: true,
      createAudioElement: () => audio,
    });

    bgm.setTracks([makeTrack('t1', 0), makeTrack('t2', 1)]);
    await flushMicrotasks();

    expect(audio.loop).toBe(true);
    expect(bgm.getState().currentTrackId).toBe('t1');

    audio.currentTime = 42;
    audio.trigger('ended');
    await flushMicrotasks();
    expect(bgm.getState().currentTrackId).toBe('t1');
    expect(audio.currentTime).toBe(0);

    await bgm.next();
    expect(bgm.getState().currentTrackId).toBe('t2');
    expect(audio.loop).toBe(true);
  });

  it('avoids repeating the same track consecutively in shuffle mode and supports prev history', async () => {
    const audio = createFakeAudioElement();
    const bgm = createBgmController({
      mode: 'shuffle',
      enabled: true,
      random: () => 0, // Always picks first non-current candidate
      createAudioElement: () => audio,
    });

    bgm.setTracks([makeTrack('t1', 0), makeTrack('t2', 1), makeTrack('t3', 2)]);
    await flushMicrotasks();

    expect(bgm.getState().currentTrackId).toBe('t1');

    await bgm.next();
    expect(bgm.getState().currentTrackId).not.toBe('t1');
    const secondId = bgm.getState().currentTrackId;

    await bgm.next();
    expect(bgm.getState().currentTrackId).not.toBe(secondId);

    // prev restores previous shuffle history entry
    await bgm.prev();
    expect(bgm.getState().currentTrackId).toBe(secondId);
  });

  it('handles browser Autoplay block and wakes up on first user interaction', async () => {
    const notAllowedError = Object.assign(new Error('Autoplay prevented'), {
      name: 'NotAllowedError',
    });
    const audio = createFakeAudioElement(() => Promise.reject(notAllowedError));
    const bgm = createBgmController({
      enabled: true,
      createAudioElement: () => audio,
    });

    bgm.setTracks([makeTrack('t1', 0)]);
    await flushMicrotasks();

    expect(bgm.getState().isPlaying).toBe(false);
    expect(bgm.getState().autoplayBlocked).toBe(true);

    // Browser now allows playback after user gesture
    audio.setPlayBehavior(() => Promise.resolve());
    bgm.handleUserInteraction();
    await flushMicrotasks();

    expect(bgm.getState().isPlaying).toBe(true);
    expect(bgm.getState().autoplayBlocked).toBe(false);
  });

  it('supports play, pause, togglePlay, selectTrack, setEnabled, setMuted, setVolume, and dispose', async () => {
    const audio = createFakeAudioElement();
    const bgm = createBgmController({
      enabled: false,
      volume: 0.5,
      muted: false,
      createAudioElement: () => audio,
    });

    bgm.setTracks([makeTrack('t1', 0), makeTrack('t2', 1)]);
    expect(bgm.getState().isPlaying).toBe(false);

    await bgm.togglePlay();
    expect(bgm.getState().enabled).toBe(true);
    expect(bgm.getState().isPlaying).toBe(true);

    await bgm.selectTrack('t2');
    expect(bgm.getState().currentTrackId).toBe('t2');
    expect(audio.src).toBe('/api/bgm/t2/stream');

    bgm.setMuted(true);
    expect(audio.muted).toBe(true);
    bgm.setVolume(0.2);
    expect(audio.volume).toBe(0.2);

    bgm.pause();
    expect(bgm.getState().isPlaying).toBe(false);

    bgm.setEnabled(false);
    expect(bgm.getState().enabled).toBe(false);

    bgm.dispose();
    expect(audio.src).toBe('');
  });

  it('tracks currentTime and duration from audio events and clamps seek()', async () => {
    const audio = createFakeAudioElement() as FakeAudioElement & { duration: number };
    audio.duration = 218;
    const states: Array<{ currentTime: number; duration: number }> = [];

    const bgm = createBgmController({
      enabled: true,
      createAudioElement: () => audio,
      onStateChange: (s) => {
        states.push({ currentTime: s.currentTime, duration: s.duration });
      },
    });

    bgm.setTracks([makeTrack('t1', 0)]);
    await flushMicrotasks();

    audio.trigger('loadedmetadata');
    expect(bgm.getState().duration).toBe(218);
    expect(bgm.getState().currentTime).toBe(0);

    audio.currentTime = 17.4;
    audio.trigger('timeupdate');
    expect(bgm.getState().currentTime).toBeCloseTo(17.4);

    bgm.seek(95);
    expect(audio.currentTime).toBe(95);
    expect(bgm.getState().currentTime).toBe(95);

    bgm.seek(999);
    expect(audio.currentTime).toBe(218);
    expect(bgm.getState().currentTime).toBe(218);

    bgm.seek(-10);
    expect(audio.currentTime).toBe(0);
    expect(bgm.getState().currentTime).toBe(0);
    expect(states.length).toBeGreaterThan(0);
  });
});
