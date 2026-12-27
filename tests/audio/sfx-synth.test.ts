import { describe, expect, it, vi } from 'vitest';
import type { AudioCueEvent } from '../../src/protocol';
import { createSfxController } from '../../src/audio';

interface MockAudioContextHarness {
  ctx: AudioContext;
  oscillators: Array<{
    type: OscillatorType;
    started: number[];
    stopped: number[];
    freqCalls: Array<[string, number, number]>;
  }>;
  bufferSources: Array<{
    started: number[];
    stopped: number[];
  }>;
  resumeSpy: ReturnType<typeof vi.fn>;
  closeSpy: ReturnType<typeof vi.fn>;
  setState(next: AudioContextState): void;
}

function createMockAudioContext(
  initialState: AudioContextState = 'running',
): MockAudioContextHarness {
  let state: AudioContextState = initialState;
  const oscillators: MockAudioContextHarness['oscillators'] = [];
  const bufferSources: MockAudioContextHarness['bufferSources'] = [];

  const resumeSpy = vi.fn(async () => {
    state = 'running';
  });
  const closeSpy = vi.fn(async () => {
    state = 'closed';
  });

  const makeAudioParam = (log?: Array<[string, number, number]>) => ({
    setValueAtTime: vi.fn((val: number, time: number) => {
      log?.push(['setValueAtTime', val, time]);
    }),
    linearRampToValueAtTime: vi.fn((val: number, time: number) => {
      log?.push(['linearRampToValueAtTime', val, time]);
    }),
    exponentialRampToValueAtTime: vi.fn((val: number, time: number) => {
      log?.push(['exponentialRampToValueAtTime', val, time]);
    }),
  });

  const ctx = {
    get state() {
      return state;
    },
    currentTime: 10,
    sampleRate: 44100,
    destination: {} as AudioDestinationNode,
    resume: resumeSpy,
    close: closeSpy,
    createOscillator: vi.fn(() => {
      const freqCalls: Array<[string, number, number]> = [];
      const rec = {
        type: 'sine' as OscillatorType,
        started: [] as number[],
        stopped: [] as number[],
        freqCalls,
      };
      oscillators.push(rec);
      return {
        get type() {
          return rec.type;
        },
        set type(v: OscillatorType) {
          rec.type = v;
        },
        frequency: makeAudioParam(freqCalls),
        connect: vi.fn(),
        start: vi.fn((t = 0) => rec.started.push(t)),
        stop: vi.fn((t = 0) => rec.stopped.push(t)),
      } as unknown as OscillatorNode;
    }),
    createGain: vi.fn(() => ({
      gain: makeAudioParam(),
      connect: vi.fn(),
    })) as unknown as AudioContext['createGain'],
    createBiquadFilter: vi.fn(() => ({
      type: 'bandpass',
      frequency: makeAudioParam(),
      Q: makeAudioParam(),
      connect: vi.fn(),
    })) as unknown as AudioContext['createBiquadFilter'],
    createBuffer: vi.fn((_channels: number, length: number) => {
      const channelData = new Float32Array(length);
      return {
        getChannelData: () => channelData,
      } as unknown as AudioBuffer;
    }),
    createBufferSource: vi.fn(() => {
      const rec = {
        started: [] as number[],
        stopped: [] as number[],
      };
      bufferSources.push(rec);
      return {
        buffer: null,
        connect: vi.fn(),
        start: vi.fn((t = 0) => rec.started.push(t)),
        stop: vi.fn((t = 0) => rec.stopped.push(t)),
      } as unknown as AudioBufferSourceNode;
    }),
  } as unknown as AudioContext;

  return {
    ctx,
    oscillators,
    bufferSources,
    resumeSpy,
    closeSpy,
    setState(next: AudioContextState) {
      state = next;
    },
  };
}

const ALL_CUES: readonly AudioCueEvent[] = [
  { kind: 'round_deal' },
  { kind: 'xiapao_done' },
  { kind: 'tile_draw', seat: 0, fromTail: false },
  { kind: 'tile_draw', seat: 0, fromTail: true },
  { kind: 'tile_discard', seat: 1, tile: 0 },
  { kind: 'meld_peng', seat: 2 },
  { kind: 'meld_kong', seat: 2, kongType: 'exposed_kong' },
  { kind: 'meld_kong', seat: 2, kongType: 'added_kong' },
  { kind: 'meld_kong', seat: 2, kongType: 'concealed_kong' },
  { kind: 'meld_chi', seat: 3 },
  { kind: 'flower_replace', seat: 0, count: 1 },
  { kind: 'turn_attention', reason: 'my_turn' },
  { kind: 'turn_attention', reason: 'claim_available' },
  { kind: 'round_hu', winType: 'self_draw', isFourHun: false, winnerSeats: [0] },
  { kind: 'round_hu', winType: 'discard_win', isFourHun: true, winnerSeats: [1] },
  { kind: 'round_hu', winType: 'robbing_kong', isFourHun: false, winnerSeats: [2] },
  { kind: 'round_draw' },
];

describe('audio/sfx-synth', () => {
  it('synthesizes every AudioCueEvent variant without throwing', () => {
    const harness = createMockAudioContext('running');
    const sfx = createSfxController({
      enabled: true,
      volume: 0.8,
      createAudioContext: () => harness.ctx,
    });

    for (const cue of ALL_CUES) {
      const beforeOsc = harness.oscillators.length;
      sfx.playCue(cue);
      expect(harness.oscillators.length).toBeGreaterThan(beforeOsc);
    }

    // Verify all started oscillators also scheduled stop
    for (const osc of harness.oscillators) {
      expect(osc.started.length).toBe(1);
      expect(osc.stopped.length).toBe(1);
      expect(osc.stopped[0]).toBeGreaterThan(osc.started[0]);
    }

    // Percussive cues (discard/draw/peng/kong/deal) also trigger filtered noise bursts
    expect(harness.bufferSources.length).toBeGreaterThan(0);
  });

  it('skips synthesis when disabled or volume is zero', () => {
    const harness = createMockAudioContext('running');
    const sfx = createSfxController({
      enabled: false,
      volume: 0.7,
      createAudioContext: () => harness.ctx,
    });

    sfx.playCue({ kind: 'tile_discard', seat: 0, tile: 0 });
    expect(harness.oscillators.length).toBe(0);

    sfx.setEnabled(true);
    sfx.setVolume(0);
    sfx.playCue({ kind: 'tile_discard', seat: 0, tile: 0 });
    expect(harness.oscillators.length).toBe(0);

    sfx.setVolume(0.5);
    expect(sfx.getVolume()).toBe(0.5);
    sfx.playCue({ kind: 'tile_discard', seat: 0, tile: 0 });
    expect(harness.oscillators.length).toBeGreaterThan(0);
  });

  it('clamps volume and resumes suspended AudioContext on unlock and playCue', async () => {
    const harness = createMockAudioContext('suspended');
    const sfx = createSfxController({
      enabled: true,
      volume: 2,
      createAudioContext: () => harness.ctx,
    });

    expect(sfx.getVolume()).toBe(1);
    await sfx.unlock();
    expect(harness.resumeSpy).toHaveBeenCalledTimes(1);

    harness.setState('suspended');
    sfx.playCue({ kind: 'xiapao_done' });
    expect(harness.resumeSpy).toHaveBeenCalledTimes(2);
  });

  it('degrades gracefully when AudioContext is unavailable or throws', async () => {
    const nullSfx = createSfxController({
      createAudioContext: () => null,
    });
    expect(() => nullSfx.playCue({ kind: 'round_hu', winType: 'self_draw', isFourHun: false, winnerSeats: [0] })).not.toThrow();
    await expect(Promise.resolve(nullSfx.unlock())).resolves.toBeUndefined();

    const throwingSfx = createSfxController({
      createAudioContext: () => {
        throw new Error('AudioContext not supported');
      },
    });
    expect(() => throwingSfx.playCue({ kind: 'round_deal' })).not.toThrow();
  });

  it('synthesizes crisp wind-chime harmonics for flower_replace scaled by count and ascending notes for meld_chi', () => {
    const harness = createMockAudioContext('running');
    const sfx = createSfxController({
      enabled: true,
      volume: 0.75,
      createAudioContext: () => harness.ctx,
    });

    // Single flower -> 1 chime strike (fundamental + 2x harmonic overtone = 2 oscillators)
    sfx.playCue({ kind: 'flower_replace', seat: 0, count: 1 });
    expect(harness.oscillators.length).toBe(2);
    expect(harness.oscillators[0].type).toBe('sine');
    expect(harness.oscillators[1].type).toBe('triangle');
    expect(harness.oscillators[1].freqCalls[0]?.[1]).toBeCloseTo(
      (harness.oscillators[0].freqCalls[0]?.[1] ?? 0) * 2,
      2,
    );

    // 2 flowers -> 2 cascading strikes (4 oscillators)
    const beforeTwo = harness.oscillators.length;
    sfx.playCue({ kind: 'flower_replace', seat: 1, count: 2 });
    expect(harness.oscillators.length - beforeTwo).toBe(4);

    // 5 flowers -> capped at 3 cascading strikes (6 oscillators)
    const beforeFive = harness.oscillators.length;
    sfx.playCue({ kind: 'flower_replace', seat: 2, count: 5 });
    expect(harness.oscillators.length - beforeFive).toBe(6);

    // Defensive count <= 0 -> falls back to 1 strike (2 oscillators)
    const beforeZero = harness.oscillators.length;
    sfx.playCue({ kind: 'flower_replace', seat: 3, count: 0 });
    expect(harness.oscillators.length - beforeZero).toBe(2);

    // meld_chi -> 3 ascending sine tones
    const beforeChi = harness.oscillators.length;
    sfx.playCue({ kind: 'meld_chi', seat: 1 });
    const chiOscs = harness.oscillators.slice(beforeChi);
    expect(chiOscs.length).toBe(3);
    expect(chiOscs.every((o) => o.type === 'sine')).toBe(true);
    const chiFreqs = chiOscs.map((o) => o.freqCalls[0]?.[1] ?? 0);
    expect(chiFreqs[0]).toBeLessThan(chiFreqs[1]);
    expect(chiFreqs[1]).toBeLessThan(chiFreqs[2]);
  });

  it('closes AudioContext on dispose and ignores subsequent cues', () => {
    const harness = createMockAudioContext('running');
    const sfx = createSfxController({
      createAudioContext: () => harness.ctx,
    });

    sfx.playCue({ kind: 'meld_peng', seat: 0 });
    const countBeforeDispose = harness.oscillators.length;

    sfx.dispose();
    expect(harness.closeSpy).toHaveBeenCalledTimes(1);

    sfx.playCue({ kind: 'meld_peng', seat: 0 });
    expect(harness.oscillators.length).toBe(countBeforeDispose);
  });
});
