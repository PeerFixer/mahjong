import type { AudioCueEvent } from '../protocol';
import { clampVolume, DEFAULT_AUDIO_PREFERENCES } from './preferences';
import type { SfxController } from './types';

export type SfxAudioContextFactory = () => AudioContext | null;

export interface SfxControllerOptions {
  readonly enabled?: boolean;
  readonly volume?: number;
  readonly createAudioContext?: SfxAudioContextFactory;
}

interface ToneSpec {
  readonly type: OscillatorType;
  readonly freq: number;
  readonly endFreq?: number;
  readonly startOffset?: number;
  readonly duration: number;
  readonly peakGain: number;
  readonly attack?: number;
}

interface NoiseBurstSpec {
  readonly startOffset?: number;
  readonly duration: number;
  readonly peakGain: number;
  readonly filterType?: BiquadFilterType;
  readonly filterFreq: number;
  readonly q?: number;
}

function createDefaultAudioContext(): AudioContext | null {
  try {
    if (typeof globalThis === 'undefined') {
      return null;
    }
    const globalAny = globalThis as unknown as {
      AudioContext?: new () => AudioContext;
      webkitAudioContext?: new () => AudioContext;
    };
    const AudioCtx = globalAny.AudioContext ?? globalAny.webkitAudioContext;
    if (typeof AudioCtx !== 'function') {
      return null;
    }
    return new AudioCtx();
  } catch {
    return null;
  }
}

function scheduleTone(
  ctx: AudioContext,
  destination: AudioNode,
  baseTime: number,
  masterVolume: number,
  spec: ToneSpec,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  const startTime = baseTime + (spec.startOffset ?? 0);
  const attack = Math.min(spec.attack ?? 0.008, spec.duration * 0.4);
  const endTime = startTime + spec.duration;
  const peak = Math.max(0.0001, spec.peakGain * masterVolume);

  osc.type = spec.type;
  osc.frequency.setValueAtTime(spec.freq, startTime);
  if (spec.endFreq !== undefined && spec.endFreq > 0) {
    osc.frequency.exponentialRampToValueAtTime(spec.endFreq, endTime);
  }

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peak, startTime + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, endTime);

  osc.connect(gain);
  gain.connect(destination);

  osc.start(startTime);
  osc.stop(endTime + 0.01);
}

function scheduleNoiseBurst(
  ctx: AudioContext,
  destination: AudioNode,
  noiseBuffer: AudioBuffer | null,
  baseTime: number,
  masterVolume: number,
  spec: NoiseBurstSpec,
): void {
  if (
    !noiseBuffer ||
    typeof ctx.createBufferSource !== 'function' ||
    typeof ctx.createBiquadFilter !== 'function'
  ) {
    return;
  }

  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;

  const filter = ctx.createBiquadFilter();
  filter.type = spec.filterType ?? 'bandpass';
  filter.frequency.setValueAtTime(spec.filterFreq, baseTime);
  if (spec.q !== undefined) {
    filter.Q.setValueAtTime(spec.q, baseTime);
  }

  const gain = ctx.createGain();
  const startTime = baseTime + (spec.startOffset ?? 0);
  const endTime = startTime + spec.duration;
  const peak = Math.max(0.0001, spec.peakGain * masterVolume);

  gain.gain.setValueAtTime(peak, startTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, endTime);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(destination);

  source.start(startTime);
  source.stop(endTime + 0.01);
}

function createNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
  try {
    if (typeof ctx.createBuffer !== 'function') {
      return null;
    }
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.max(1, Math.floor(sampleRate * 0.15));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    // Deterministic lightweight PRNG for crisp wooden/bone tile impact texture
    let seed = 0x12345678;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    return buffer;
  } catch {
    return null;
  }
}

export function createSfxController(
  options: SfxControllerOptions = {},
): SfxController {
  const createAudioContext =
    options.createAudioContext ?? createDefaultAudioContext;

  let enabled = options.enabled ?? DEFAULT_AUDIO_PREFERENCES.sfxEnabled;
  let volume = clampVolume(
    options.volume ?? DEFAULT_AUDIO_PREFERENCES.sfxVolume,
    DEFAULT_AUDIO_PREFERENCES.sfxVolume,
  );
  let ctx: AudioContext | null = null;
  let noiseBuffer: AudioBuffer | null = null;
  let contextInitFailed = false;
  let disposed = false;

  function ensureContext(): AudioContext | null {
    if (disposed || contextInitFailed) {
      return null;
    }
    if (!ctx) {
      try {
        ctx = createAudioContext();
        if (!ctx) {
          contextInitFailed = true;
          return null;
        }
        noiseBuffer = createNoiseBuffer(ctx);
      } catch {
        contextInitFailed = true;
        ctx = null;
        return null;
      }
    }
    return ctx;
  }

  function synthesizeCue(audioCtx: AudioContext, cue: AudioCueEvent): void {
    const now = audioCtx.currentTime;
    const dest = audioCtx.destination;

    switch (cue.kind) {
      case 'tile_discard': {
        // Crisp mahjong tile slap on table: filtered impact noise + woody click
        scheduleNoiseBurst(audioCtx, dest, noiseBuffer, now, volume, {
          duration: 0.045,
          peakGain: 0.45,
          filterType: 'bandpass',
          filterFreq: 1900,
          q: 2.2,
        });
        scheduleTone(audioCtx, dest, now, volume, {
          type: 'triangle',
          freq: 290,
          endFreq: 95,
          duration: 0.055,
          peakGain: 0.36,
          attack: 0.003,
        });
        scheduleTone(audioCtx, dest, now, volume, {
          type: 'sine',
          freq: 1180,
          endFreq: 520,
          duration: 0.028,
          peakGain: 0.16,
          attack: 0.002,
        });
        break;
      }

      case 'tile_draw': {
        // Soft slide/tap; slightly brighter when drawing from tail (kong replacement)
        const baseFreq = cue.fromTail ? 660 : 500;
        const endFreq = cue.fromTail ? 860 : 620;
        scheduleNoiseBurst(audioCtx, dest, noiseBuffer, now, volume, {
          duration: 0.03,
          peakGain: 0.14,
          filterType: 'highpass',
          filterFreq: 2400,
        });
        scheduleTone(audioCtx, dest, now, volume, {
          type: 'sine',
          freq: baseFreq,
          endFreq,
          duration: 0.055,
          peakGain: 0.18,
          attack: 0.005,
        });
        break;
      }

      case 'meld_peng': {
        // Firm two-note pentatonic chime + crisp tile click
        scheduleNoiseBurst(audioCtx, dest, noiseBuffer, now, volume, {
          duration: 0.04,
          peakGain: 0.32,
          filterType: 'bandpass',
          filterFreq: 1700,
          q: 1.8,
        });
        scheduleTone(audioCtx, dest, now, volume, {
          type: 'triangle',
          freq: 440,
          duration: 0.09,
          peakGain: 0.28,
        });
        scheduleTone(audioCtx, dest, now, volume, {
          type: 'triangle',
          freq: 659.25,
          startOffset: 0.07,
          duration: 0.14,
          peakGain: 0.32,
        });
        break;
      }

      case 'meld_kong': {
        // Distinct rising three-note flourish; concealed kong is deeper/richer
        const notes =
          cue.kongType === 'concealed_kong'
            ? [329.63, 440, 587.33]
            : [392, 523.25, 783.99];
        scheduleNoiseBurst(audioCtx, dest, noiseBuffer, now, volume, {
          duration: 0.05,
          peakGain: 0.35,
          filterType: 'bandpass',
          filterFreq: 1600,
          q: 1.5,
        });
        notes.forEach((freq, idx) => {
          scheduleTone(audioCtx, dest, now, volume, {
            type: 'triangle',
            freq,
            startOffset: idx * 0.065,
            duration: idx === notes.length - 1 ? 0.18 : 0.09,
            peakGain: 0.26 + idx * 0.04,
          });
        });
        break;
      }

      case 'meld_chi': {
        // Light ascending three-note step (reserved for chi)
        const notes = [523.25, 587.33, 659.25];
        notes.forEach((freq, idx) => {
          scheduleTone(audioCtx, dest, now, volume, {
            type: 'sine',
            freq,
            startOffset: idx * 0.05,
            duration: 0.08,
            peakGain: 0.22,
          });
        });
        break;
      }

      case 'turn_attention': {
        if (cue.reason === 'claim_available') {
          // Bright three-tone attention chime for claimable action (peng/kong/hu)
          const notes = [659.25, 880, 1046.5];
          notes.forEach((freq, idx) => {
            scheduleTone(audioCtx, dest, now, volume, {
              type: 'sine',
              freq,
              startOffset: idx * 0.055,
              duration: 0.11,
              peakGain: 0.2,
            });
          });
        } else {
          // Gentle two-tone ding-dong for normal turn start
          scheduleTone(audioCtx, dest, now, volume, {
            type: 'sine',
            freq: 587.33,
            duration: 0.09,
            peakGain: 0.16,
          });
          scheduleTone(audioCtx, dest, now, volume, {
            type: 'sine',
            freq: 880,
            startOffset: 0.075,
            duration: 0.13,
            peakGain: 0.18,
          });
        }
        break;
      }

      case 'round_hu': {
        // Joyful pentatonic celebratory arpeggio
        const arpeggio = cue.isFourHun
          ? [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98]
          : [523.25, 587.33, 659.25, 783.99, 1046.5];
        arpeggio.forEach((freq, idx) => {
          scheduleTone(audioCtx, dest, now, volume, {
            type: idx === arpeggio.length - 1 ? 'triangle' : 'sine',
            freq,
            startOffset: idx * 0.07,
            duration: idx === arpeggio.length - 1 ? 0.38 : 0.15,
            peakGain: 0.24 + (idx === arpeggio.length - 1 ? 0.08 : 0),
          });
        });
        break;
      }

      case 'round_draw': {
        // Low descending ending cadence for荒庄 (draw)
        const notes = [329.63, 246.94, 196];
        notes.forEach((freq, idx) => {
          scheduleTone(audioCtx, dest, now, volume, {
            type: 'triangle',
            freq,
            startOffset: idx * 0.11,
            duration: idx === notes.length - 1 ? 0.3 : 0.14,
            peakGain: 0.22,
          });
        });
        break;
      }

      case 'xiapao_done': {
        // Crisp two-note confirmation pulse
        scheduleTone(audioCtx, dest, now, volume, {
          type: 'sine',
          freq: 493.88,
          duration: 0.07,
          peakGain: 0.2,
        });
        scheduleTone(audioCtx, dest, now, volume, {
          type: 'sine',
          freq: 659.25,
          startOffset: 0.06,
          duration: 0.1,
          peakGain: 0.22,
        });
        break;
      }

      case 'round_deal': {
        // Four-beat light tile dealing cadence
        const freqs = [360, 420, 480, 560];
        freqs.forEach((freq, idx) => {
          scheduleNoiseBurst(audioCtx, dest, noiseBuffer, now, volume, {
            startOffset: idx * 0.055,
            duration: 0.025,
            peakGain: 0.18,
            filterType: 'bandpass',
            filterFreq: 1800 + idx * 150,
            q: 2.0,
          });
          scheduleTone(audioCtx, dest, now, volume, {
            type: 'triangle',
            freq,
            endFreq: freq * 0.65,
            startOffset: idx * 0.055,
            duration: 0.04,
            peakGain: 0.16,
            attack: 0.003,
          });
        });
        break;
      }

      case 'flower_replace': {
        // Crisp wind-chime shimmer with bright harmonic overtones
        const chimeNotes = [1318.51, 1567.98, 2093.0];
        const repeats = Math.max(
          1,
          Math.min(chimeNotes.length, Math.floor(cue.count || 1)),
        );
        for (let idx = 0; idx < repeats; idx++) {
          const fundamental = chimeNotes[idx];
          const offset = idx * 0.065;
          scheduleTone(audioCtx, dest, now, volume, {
            type: 'sine',
            freq: fundamental,
            startOffset: offset,
            duration: 0.22,
            peakGain: 0.18,
            attack: 0.004,
          });
          scheduleTone(audioCtx, dest, now, volume, {
            type: 'triangle',
            freq: fundamental * 2,
            startOffset: offset,
            duration: 0.11,
            peakGain: 0.07,
            attack: 0.002,
          });
        }
        break;
      }

      default: {
        const _exhaustive: never = cue;
        return _exhaustive;
      }
    }
  }

  return {
    isEnabled(): boolean {
      return enabled;
    },

    setEnabled(nextEnabled: boolean): void {
      enabled = Boolean(nextEnabled);
    },

    getVolume(): number {
      return volume;
    },

    setVolume(nextVolume: number): void {
      volume = clampVolume(nextVolume, volume);
    },

    playCue(cue: AudioCueEvent): void {
      if (disposed || !enabled || volume <= 0) {
        return;
      }
      const audioCtx = ensureContext();
      if (!audioCtx || audioCtx.state === 'closed') {
        return;
      }
      try {
        if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
          void Promise.resolve(audioCtx.resume()).catch(() => {});
        }
        synthesizeCue(audioCtx, cue);
      } catch {
        // Gracefully degrade without crashing gameplay
      }
    },

    unlock(): Promise<void> | void {
      if (disposed) {
        return;
      }
      const audioCtx = ensureContext();
      if (!audioCtx || audioCtx.state === 'closed') {
        return;
      }
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        return Promise.resolve(audioCtx.resume()).catch(() => {});
      }
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      const current = ctx;
      ctx = null;
      noiseBuffer = null;
      if (current && current.state !== 'closed' && typeof current.close === 'function') {
        void Promise.resolve(current.close()).catch(() => {});
      }
    },
  };
}
