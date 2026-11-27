import { EQ_BANDS } from '../data/tracks';
import { GainMode, SynthPreset, Track } from '../types/audio';
import {
  computeAutoGainTrimDb,
  dbToLinear,
  MAX_AUTO_GAIN_BOOST_DB,
  MAX_AUTO_GAIN_CUT_DB,
  TARGET_LUFS,
} from '../utils/loudnessAnalyzer';

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const GAIN_MULTIPLIER: Record<GainMode, number> = {
  LOW: 0.65,
  HIGH: 1.0,
  TURBO: 1.35,
};

const DEFAULT_CROSSFADE_SECONDS = 2.0;
const CURVE_STEPS = 32;

/** How often the synth scheduler looks ahead (ms). */
const SYNTH_TICK_MS = 25;
/** Steps are queued this far ahead of the audio clock (seconds). */
const SYNTH_LOOKAHEAD_SECONDS = 0.12;

export function createEqualPowerFadeInCurve(): Float32Array {
  const curve = new Float32Array(CURVE_STEPS);
  for (let i = 0; i < CURVE_STEPS; i++) {
    const t = i / (CURVE_STEPS - 1);
    curve[i] = Math.sin(t * Math.PI * 0.5);
  }
  return curve;
}

export function createEqualPowerFadeOutCurve(startGain = 1.0): Float32Array {
  const curve = new Float32Array(CURVE_STEPS);
  for (let i = 0; i < CURVE_STEPS; i++) {
    const t = i / (CURVE_STEPS - 1);
    curve[i] = startGain * Math.cos(t * Math.PI * 0.5);
  }
  return curve;
}

/**
 * Replaces whatever the parameter was doing with a single equal-power curve.
 *
 * The curve's first sample is the level it starts from, so no `setValueAtTime`
 * goes with it: a value event at the curve's own start time is exactly what
 * makes Chrome throw `NotSupportedError` ("setValueCurveAtTime overlaps
 * setValueAtTime") and abort the fade mid-crossfade. `cancelScheduledValues`
 * first clears every event from `now` on, which is what the curve needs.
 */
export function scheduleFadeCurve(
  param: AudioParam,
  curve: Float32Array,
  now: number,
  duration: number
): void {
  param.cancelScheduledValues(now);
  param.setValueCurveAtTime(curve, now, duration);
}

interface DeckSlot {
  gainNode: GainNode | null;
  audioEl: HTMLAudioElement | null;
  mediaSource: MediaElementAudioSourceNode | null;
  synthInterval: number | null;
  /** Index of the next musical step that has not been scheduled yet. */
  synthStep: number;
  synthPreset: SynthPreset | null;
  /** Audio-context time at which the next unscheduled step should sound. */
  synthNextStepTime: number;
  /** Audio-context time and track position where the synth clock started. */
  synthAnchorCtxTime: number;
  synthAnchorSeconds: number;
  synthRunning: boolean;
  fadeCleanupTimer: number | null;
  preloadedTrackId: string | null;
  preloadedUrl: string | null;
}

function createEmptyDeck(): DeckSlot {
  return {
    gainNode: null,
    audioEl: null,
    mediaSource: null,
    synthInterval: null,
    synthStep: 0,
    synthPreset: null,
    synthNextStepTime: 0,
    synthAnchorCtxTime: 0,
    synthAnchorSeconds: 0,
    synthRunning: false,
    fadeCleanupTimer: null,
    preloadedTrackId: null,
    preloadedUrl: null,
  };
}

export class HiFiAudioEngine {
  private ctx: AudioContext | null = null;
  private inputBus: GainNode | null = null;
  private warmthLowShelf: BiquadFilterNode | null = null;
  private warmthHighShelf: BiquadFilterNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private preAutoGainAnalyser: AnalyserNode | null = null;
  private autoGainNode: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;

  private decks: [DeckSlot, DeckSlot] = [createEmptyDeck(), createEmptyDeck()];
  private activeDeckIndex: 0 | 1 = 0;
  private hasActiveAudio = false;

  private volume = 0.75;
  private gainMode: GainMode = 'HIGH';
  private eqGains: number[] = new Array(10).fill(0);
  private pureDirect = false;
  private analogWarmth = false;
  private autoGainEnabled = true;
  private lowPowerMode = false;
  private crossfadeSeconds = DEFAULT_CROSSFADE_SECONDS;

  private activeTrackId: string | null = null;
  private hasTrackLoudnessMetadata = false;
  private trackBaseTrimDb = 0;
  private activeAutoGainDb = 0;
  private measuredLiveLufs = TARGET_LUFS;
  private agcInterval: number | null = null;
  private preTimeDomain = new Float32Array(1024);
  private onAutoGainChange?: (trimDb: number, perceivedLufs: number) => void;

  private frequencyData = new Uint8Array(128);
  private timeDomainData = new Uint8Array(128);

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.inputBus = this.ctx.createGain();
      this.inputBus.gain.value = 1.0;

      // Create dual deck gain buses wired into inputBus
      this.decks.forEach((deck, idx) => {
        const g = this.ctx!.createGain();
        g.gain.value = idx === this.activeDeckIndex ? 1.0 : 0.0;
        g.connect(this.inputBus!);
        deck.gainNode = g;
      });

      // Subtle analog warmth shelving nodes (active when warmth enabled and not in Pure Direct)
      this.warmthLowShelf = this.ctx.createBiquadFilter();
      this.warmthLowShelf.type = 'lowshelf';
      this.warmthLowShelf.frequency.value = 95;
      this.warmthLowShelf.gain.value = 0;

      this.warmthHighShelf = this.ctx.createBiquadFilter();
      this.warmthHighShelf.type = 'highshelf';
      this.warmthHighShelf.frequency.value = 11000;
      this.warmthHighShelf.gain.value = 0;

      // 10-band EQ chain
      this.eqFilters = EQ_BANDS.map((band, idx) => {
        const filter = this.ctx!.createBiquadFilter();
        if (idx === 0) {
          filter.type = 'lowshelf';
        } else if (idx === EQ_BANDS.length - 1) {
          filter.type = 'highshelf';
        } else {
          filter.type = 'peaking';
          filter.Q.value = 1.4;
        }
        filter.frequency.value = band.freq;
        filter.gain.value = this.pureDirect ? 0 : this.eqGains[idx];
        return filter;
      });

      this.preAutoGainAnalyser = this.ctx.createAnalyser();
      this.preAutoGainAnalyser.fftSize = 1024;
      this.preTimeDomain = new Float32Array(this.preAutoGainAnalyser.fftSize);

      this.autoGainNode = this.ctx.createGain();
      this.applyAutoGain(0.02);

      this.masterGain = this.ctx.createGain();
      this.applyMasterGain();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -6;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.005;
      this.compressor.release.value = 0.12;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.82;
      this.frequencyData = new Uint8Array(this.analyser.frequencyBinCount);
      this.timeDomainData = new Uint8Array(this.analyser.frequencyBinCount);

      // Wire chain: decks[0,1] -> inputBus -> warmthLow -> warmthHigh -> eq[0..9] -> preAutoGainAnalyser -> autoGainNode -> masterGain -> compressor -> analyser -> destination
      let prevNode: AudioNode = this.inputBus;
      prevNode.connect(this.warmthLowShelf);
      prevNode = this.warmthLowShelf;
      prevNode.connect(this.warmthHighShelf);
      prevNode = this.warmthHighShelf;

      for (const filter of this.eqFilters) {
        prevNode.connect(filter);
        prevNode = filter;
      }

      prevNode.connect(this.preAutoGainAnalyser);
      this.preAutoGainAnalyser.connect(this.autoGainNode);
      this.autoGainNode.connect(this.masterGain);
      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private ensureDeckAudioElement(deck: DeckSlot): HTMLAudioElement {
    const ctx = this.ensureContext();
    if (!deck.audioEl) {
      deck.audioEl = new Audio();
      deck.audioEl.crossOrigin = 'anonymous';
      deck.audioEl.preload = 'auto';
      deck.mediaSource = ctx.createMediaElementSource(deck.audioEl);
      if (deck.gainNode) {
        deck.mediaSource.connect(deck.gainNode);
      }
    }
    return deck.audioEl;
  }

  /**
   * Pre-buffers the upcoming audio file into the standby deck so crossfades
   * and track transitions start instantaneously with zero decode hitch.
   */
  public preloadNextTrack(track: Track | null | undefined): void {
    if (!this.ctx || !track || track.sourceType !== 'file' || !track.objectUrl) return;
    const standbyIdx: 0 | 1 = this.activeDeckIndex === 0 ? 1 : 0;
    const standbyDeck = this.decks[standbyIdx];
    if (standbyDeck.fadeCleanupTimer !== null) return;
    if (
      standbyDeck.preloadedTrackId === track.id &&
      standbyDeck.preloadedUrl === track.objectUrl &&
      standbyDeck.audioEl
    ) {
      return;
    }

    this.stopDeckSynthLoop(standbyDeck);
    const el = this.ensureDeckAudioElement(standbyDeck);
    el.pause();
    el.onended = null;
    el.ontimeupdate = null;
    el.preload = 'auto';
    if (el.src !== track.objectUrl) {
      el.src = track.objectUrl;
    }
    el.currentTime = 0;
    el.load();
    standbyDeck.preloadedTrackId = track.id;
    standbyDeck.preloadedUrl = track.objectUrl;
  }

  public getActualSampleRate(): number {
    return this.ctx ? this.ctx.sampleRate : 48000;
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    this.applyMasterGain();
  }

  public setGainMode(mode: GainMode): void {
    this.gainMode = mode;
    this.applyMasterGain();
  }

  public setEqGains(gains: number[]): void {
    this.eqGains = [...gains];
    this.syncEqNodes();
  }

  public setPureDirect(enabled: boolean): void {
    this.pureDirect = enabled;
    this.syncEqNodes();
    this.syncWarmthNodes();
  }

  public setAnalogWarmth(enabled: boolean): void {
    this.analogWarmth = enabled;
    this.syncWarmthNodes();
  }

  public setCrossfadeDuration(seconds: number): void {
    this.crossfadeSeconds = Math.max(0, Math.min(10, seconds));
  }

  public setLowPowerMode(enabled: boolean): void {
    if (this.lowPowerMode === enabled) return;
    this.lowPowerMode = enabled;
    if (this.agcInterval !== null && this.autoGainEnabled && this.hasActiveAudio) {
      this.startAgcMonitor();
    }
  }

  public setAutoGainEnabled(enabled: boolean): void {
    this.autoGainEnabled = enabled;
    if (!enabled) {
      this.stopAgcMonitor();
      this.activeAutoGainDb = 0;
      this.applyAutoGain(0.08);
      this.onAutoGainChange?.(0, this.measuredLiveLufs);
    } else {
      this.activeAutoGainDb = this.trackBaseTrimDb;
      this.applyAutoGain(0.12);
      this.onAutoGainChange?.(this.activeAutoGainDb, this.measuredLiveLufs);
      if (this.hasActiveAudio) {
        this.startAgcMonitor();
      }
    }
  }

  public setOnAutoGainChange(cb?: (trimDb: number, perceivedLufs: number) => void): void {
    this.onAutoGainChange = cb;
  }

  public syncTrackLoudness(track: Track, isCurrent = true): void {
    if (!isCurrent && this.activeTrackId !== track.id) return;
    this.activeTrackId = track.id;
    this.hasTrackLoudnessMetadata =
      track.loudnessLufs !== undefined && Number.isFinite(track.loudnessLufs);

    if (this.hasTrackLoudnessMetadata) {
      this.measuredLiveLufs = track.loudnessLufs!;
      this.trackBaseTrimDb = computeAutoGainTrimDb(track.loudnessLufs, track.peakDb ?? -1.0);
    } else {
      this.measuredLiveLufs = TARGET_LUFS;
      this.trackBaseTrimDb = 0;
    }

    this.activeAutoGainDb = this.autoGainEnabled ? this.trackBaseTrimDb : 0;
    this.applyAutoGain(0.12);
    this.onAutoGainChange?.(this.activeAutoGainDb, this.measuredLiveLufs);
  }

  private applyAutoGain(timeConstant = 0.18): void {
    if (!this.autoGainNode || !this.ctx) return;
    const linear = this.autoGainEnabled ? dbToLinear(this.activeAutoGainDb) : 1.0;
    this.autoGainNode.gain.setTargetAtTime(linear, this.ctx.currentTime, timeConstant);
  }

  private startAgcMonitor(): void {
    this.stopAgcMonitor();
    if (!this.autoGainEnabled) return;
    const intervalMs = this.lowPowerMode ? 500 : 180;
    this.agcInterval = window.setInterval(() => {
      this.runAgcStep();
    }, intervalMs);
  }

  private stopAgcMonitor(): void {
    if (this.agcInterval !== null) {
      window.clearInterval(this.agcInterval);
      this.agcInterval = null;
    }
  }

  private runAgcStep(): void {
    if (!this.autoGainEnabled || !this.hasActiveAudio || !this.preAutoGainAnalyser) return;
    this.preAutoGainAnalyser.getFloatTimeDomainData(this.preTimeDomain);

    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < this.preTimeDomain.length; i++) {
      const s = this.preTimeDomain[i];
      sumSq += s * s;
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
    }
    const rms = Math.sqrt(sumSq / this.preTimeDomain.length);
    // Ignore near-silence gaps so noise floor isn't boosted
    if (rms < 0.004) return;

    const instLufs = Math.max(-42, Math.min(-3, -0.691 + 20 * Math.log10(rms)));
    this.measuredLiveLufs = this.measuredLiveLufs * 0.84 + instLufs * 0.16;

    const peakDb = peak > 1e-5 ? 20 * Math.log10(peak) : -72;
    const liveDelta = TARGET_LUFS - this.measuredLiveLufs;
    // Never boost above the remaining headroom below -0.8 dBFS (no headroom, no boost).
    const headroomCap = Math.max(0, -0.8 - peakDb);
    const maxBoost = Math.min(MAX_AUTO_GAIN_BOOST_DB, headroomCap);
    const clampedLiveTrim = Math.max(MAX_AUTO_GAIN_CUT_DB, Math.min(maxBoost, liveDelta));

    const targetTrim = this.hasTrackLoudnessMetadata
      ? this.trackBaseTrimDb * 0.65 + clampedLiveTrim * 0.35
      : clampedLiveTrim;

    this.activeAutoGainDb = this.activeAutoGainDb * 0.72 + targetTrim * 0.28;
    this.applyAutoGain(0.28);
    this.onAutoGainChange?.(
      Number(this.activeAutoGainDb.toFixed(1)),
      Number(this.measuredLiveLufs.toFixed(1))
    );
  }

  private applyMasterGain(): void {
    if (!this.masterGain || !this.ctx) return;
    const target = Math.pow(this.volume, 1.4) * GAIN_MULTIPLIER[this.gainMode];
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
  }

  private syncEqNodes(): void {
    if (!this.ctx) return;
    this.eqFilters.forEach((filter, idx) => {
      const val = this.pureDirect ? 0 : (this.eqGains[idx] ?? 0);
      filter.gain.setTargetAtTime(val, this.ctx!.currentTime, 0.03);
    });
  }

  private syncWarmthNodes(): void {
    if (!this.ctx || !this.warmthLowShelf || !this.warmthHighShelf) return;
    const active = this.analogWarmth && !this.pureDirect;
    this.warmthLowShelf.gain.setTargetAtTime(active ? 3.8 : 0, this.ctx.currentTime, 0.04);
    this.warmthHighShelf.gain.setTargetAtTime(active ? -1.5 : 0, this.ctx.currentTime, 0.04);
  }

  public startTrack(
    track: Track,
    seekSeconds = 0,
    onEnded?: () => void,
    onTimeUpdate?: (time: number, duration: number) => void,
    crossfade = false
  ): void {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    this.syncTrackLoudness(track, true);

    if (crossfade && this.hasActiveAudio && this.crossfadeSeconds > 0) {
      const fadeDur = this.crossfadeSeconds;
      const outgoingIdx = this.activeDeckIndex;
      const incomingIdx: 0 | 1 = outgoingIdx === 0 ? 1 : 0;
      const outgoingDeck = this.decks[outgoingIdx];
      const incomingDeck = this.decks[incomingIdx];

      // Clear any previous fade cleanup on incoming deck and stop it cleanly before starting new track
      this.clearFadeTimer(incomingDeck);
      this.stopDeckPlayback(incomingDeck);

      // Detach progress/ended callbacks from outgoing deck so it fades silently in background
      if (outgoingDeck.audioEl) {
        outgoingDeck.audioEl.onended = null;
        outgoingDeck.audioEl.ontimeupdate = null;
      }
      this.clearFadeTimer(outgoingDeck);

      // Schedule equal-power fade-out on outgoing deck, from the level it is
      // already attenuating to (a fade started over an unfinished one).
      if (outgoingDeck.gainNode) {
        const currentVal = Math.max(0.01, outgoingDeck.gainNode.gain.value);
        scheduleFadeCurve(
          outgoingDeck.gainNode.gain,
          createEqualPowerFadeOutCurve(currentVal),
          now,
          fadeDur
        );
      }

      outgoingDeck.fadeCleanupTimer = window.setTimeout(() => {
        outgoingDeck.fadeCleanupTimer = null;
        this.stopDeckPlayback(outgoingDeck);
      }, fadeDur * 1000 + 60);

      // Switch active deck and schedule equal-power fade-in
      this.activeDeckIndex = incomingIdx;
      if (incomingDeck.gainNode) {
        scheduleFadeCurve(
          incomingDeck.gainNode.gain,
          createEqualPowerFadeInCurve(),
          now,
          fadeDur
        );
      }

      this.beginPlaybackOnDeck(incomingDeck, track, seekSeconds, onEnded, onTimeUpdate);
      this.hasActiveAudio = true;
      this.startAgcMonitor();
      return;
    }

    // Immediate non-crossfaded start: stop both decks cleanly
    this.stopAllDecks();
    const activeDeck = this.decks[this.activeDeckIndex];
    if (activeDeck.gainNode) {
      activeDeck.gainNode.gain.cancelScheduledValues(now);
      activeDeck.gainNode.gain.setValueAtTime(1.0, now);
    }

    this.beginPlaybackOnDeck(activeDeck, track, seekSeconds, onEnded, onTimeUpdate);
    this.hasActiveAudio = true;
    this.startAgcMonitor();
  }

  private beginPlaybackOnDeck(
    deck: DeckSlot,
    track: Track,
    seekSeconds: number,
    onEnded?: () => void,
    onTimeUpdate?: (time: number, duration: number) => void
  ): void {
    if (track.sourceType === 'file' && track.objectUrl) {
      const el = this.ensureDeckAudioElement(deck);
      el.preload = 'auto';
      const alreadyLoaded = el.src === track.objectUrl && el.readyState >= 1;
      if (!alreadyLoaded) {
        el.src = track.objectUrl;
      }
      deck.preloadedTrackId = track.id;
      deck.preloadedUrl = track.objectUrl;

      const applyInitialSeek = () => {
        if (seekSeconds > 0 || Math.abs(el.currentTime - seekSeconds) > 0.05) {
          try {
            el.currentTime = seekSeconds;
          } catch {
            // ignore seek before readyState
          }
        }
      };

      if (alreadyLoaded) {
        applyInitialSeek();
      } else if (seekSeconds > 0) {
        el.addEventListener('loadedmetadata', applyInitialSeek, { once: true });
      } else {
        applyInitialSeek();
      }

      el.onended = () => {
        onEnded?.();
      };
      el.ontimeupdate = () => {
        onTimeUpdate?.(el.currentTime, isFinite(el.duration) ? el.duration : track.duration);
      };
      void el.play().catch(() => {
        // Autoplay or decode fallback handled gracefully
      });
    } else if (track.synthPreset) {
      deck.preloadedTrackId = null;
      deck.preloadedUrl = null;
      deck.synthPreset = track.synthPreset;
      this.startSynthLoop(deck, track.synthPreset, seekSeconds);
    }
  }

  public pause(): void {
    // Stop any fading background deck immediately and pause active deck
    const otherIdx: 0 | 1 = this.activeDeckIndex === 0 ? 1 : 0;
    this.clearFadeTimer(this.decks[otherIdx]);
    this.stopDeckPlayback(this.decks[otherIdx]);

    const activeDeck = this.decks[this.activeDeckIndex];
    this.clearFadeTimer(activeDeck);
    if (activeDeck.audioEl && !activeDeck.audioEl.paused) {
      activeDeck.audioEl.pause();
    }
    this.stopDeckSynthLoop(activeDeck);
    this.hasActiveAudio = false;
    this.stopAgcMonitor();
  }

  public resume(
    track: Track,
    currentTime: number,
    onEnded?: () => void,
    onTimeUpdate?: (time: number, duration: number) => void
  ): void {
    const ctx = this.ensureContext();
    this.syncTrackLoudness(track, true);
    const activeDeck = this.decks[this.activeDeckIndex];
    if (activeDeck.gainNode) {
      activeDeck.gainNode.gain.cancelScheduledValues(ctx.currentTime);
      activeDeck.gainNode.gain.setValueAtTime(1.0, ctx.currentTime);
    }

    if (track.sourceType === 'file') {
      if (activeDeck.audioEl && activeDeck.audioEl.src === track.objectUrl) {
        if (onEnded) activeDeck.audioEl.onended = onEnded;
        if (onTimeUpdate) {
          const el = activeDeck.audioEl;
          el.ontimeupdate = () => {
            onTimeUpdate(el.currentTime, isFinite(el.duration) ? el.duration : track.duration);
          };
        }
        if (Math.abs(activeDeck.audioEl.currentTime - currentTime) > 0.5) {
          activeDeck.audioEl.currentTime = currentTime;
        }
        void activeDeck.audioEl.play().catch(() => {});
      } else {
        this.beginPlaybackOnDeck(activeDeck, track, currentTime, onEnded, onTimeUpdate);
      }
    } else if (track.synthPreset) {
      activeDeck.synthPreset = track.synthPreset;
      this.startSynthLoop(activeDeck, track.synthPreset, currentTime);
    }
    this.hasActiveAudio = true;
    this.startAgcMonitor();
  }

  public seek(track: Track, seconds: number): void {
    const activeDeck = this.decks[this.activeDeckIndex];
    if (track.sourceType === 'file' && activeDeck.audioEl) {
      activeDeck.audioEl.currentTime = seconds;
    } else if (activeDeck.synthPreset) {
      // Re-anchor the scheduler so the audio actually jumps with the UI.
      this.startSynthLoop(activeDeck, activeDeck.synthPreset, seconds);
    }
  }

  private clearFadeTimer(deck: DeckSlot): void {
    if (deck.fadeCleanupTimer !== null) {
      window.clearTimeout(deck.fadeCleanupTimer);
      deck.fadeCleanupTimer = null;
    }
  }

  private stopDeckPlayback(deck: DeckSlot): void {
    if (deck.audioEl) {
      deck.audioEl.pause();
      deck.audioEl.onended = null;
      deck.audioEl.ontimeupdate = null;
    }
    deck.preloadedTrackId = null;
    deck.preloadedUrl = null;
    this.stopDeckSynthLoop(deck);
  }

  private stopAllDecks(): void {
    this.decks.forEach((deck) => {
      this.clearFadeTimer(deck);
      this.stopDeckPlayback(deck);
    });
  }

  private stopDeckSynthLoop(deck: DeckSlot): void {
    if (deck.synthInterval !== null) {
      window.clearInterval(deck.synthInterval);
      deck.synthInterval = null;
    }
    // Fold the elapsed audio time into the anchor so the reported position
    // survives pauses without drift.
    if (deck.synthRunning && this.ctx) {
      deck.synthAnchorSeconds += Math.max(0, this.ctx.currentTime - deck.synthAnchorCtxTime);
    }
    deck.synthRunning = false;
  }

  /**
   * Current position of the active deck, measured on the audio clock. The UI
   * polls this instead of counting its own timer, so the timecode and the sound
   * can never drift apart.
   */
  public getSynthPosition(): number {
    const deck = this.decks[this.activeDeckIndex];
    if (!deck || !this.ctx) return 0;
    const elapsed = deck.synthRunning
      ? Math.max(0, this.ctx.currentTime - deck.synthAnchorCtxTime)
      : 0;
    return deck.synthAnchorSeconds + elapsed;
  }

  private startSynthLoop(deck: DeckSlot, preset: SynthPreset, startSeconds = 0): void {
    this.stopDeckSynthLoop(deck);
    if (!this.ctx) return;

    const stepDuration = 60 / preset.bpm / 2; // eighth notes
    const startStep = Math.max(0, Math.floor(startSeconds / stepDuration));
    const now = this.ctx.currentTime;

    deck.synthPreset = preset;
    deck.synthStep = startStep;
    deck.synthAnchorSeconds = startStep * stepDuration;
    deck.synthAnchorCtxTime = now;
    deck.synthNextStepTime = now;
    deck.synthRunning = true;

    this.scheduleSynthSteps(deck, preset);
    deck.synthInterval = window.setInterval(() => {
      this.scheduleSynthSteps(deck, preset);
    }, SYNTH_TICK_MS);
  }

  /**
   * Look-ahead scheduler: queues every step that falls inside the lookahead
   * window at its exact audio-clock time, so notes stay locked to the context
   * instead of depending on the jitter of a timer.
   */
  private scheduleSynthSteps(deck: DeckSlot, preset: SynthPreset): void {
    if (!this.ctx || !deck.synthRunning) return;
    const stepDuration = 60 / preset.bpm / 2;
    const horizon = this.ctx.currentTime + SYNTH_LOOKAHEAD_SECONDS;
    let guard = 0;
    while (deck.synthNextStepTime < horizon && guard < 64) {
      this.triggerSynthStep(deck, preset, deck.synthNextStepTime, deck.synthStep);
      deck.synthStep += 1;
      deck.synthNextStepTime += stepDuration;
      guard += 1;
    }
  }

  private triggerSynthStep(deck: DeckSlot, preset: SynthPreset, now: number, step: number): void {
    if (!this.ctx || !deck.gainNode) return;
    const targetBus = deck.gainNode;
    const stepInBar = step % 8;
    const barIndex = Math.floor(step / 8) % preset.chords.length;
    const chord = preset.chords[barIndex];
    const stepDur = 60 / preset.bpm / 2;

    // 1. Warm Chord Pad + Sub Bass on beat 0 of every bar
    if (stepInBar === 0) {
      const subOsc = this.ctx.createOscillator();
      const subGain = this.ctx.createGain();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(midiToFreq(preset.rootMidi + chord[0] - 12), now);
      subGain.gain.setValueAtTime(0.001, now);
      subGain.gain.linearRampToValueAtTime(0.28, now + 0.08);
      subGain.gain.exponentialRampToValueAtTime(0.001, now + stepDur * 7.5);
      subOsc.connect(subGain);
      subGain.connect(targetBus);
      subOsc.start(now);
      subOsc.stop(now + stepDur * 7.8);

      // Stereo detuned chord voices
      chord.forEach((interval, idx) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();

        osc.type = preset.padWaveform;
        const detuneCents = (idx % 2 === 0 ? -1 : 1) * 5;
        osc.frequency.setValueAtTime(midiToFreq(preset.rootMidi + 12 + interval), now);
        osc.detune.setValueAtTime(detuneCents, now);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(preset.cutoffHz * 0.55, now);
        filter.frequency.exponentialRampToValueAtTime(preset.cutoffHz, now + stepDur * 3);
        filter.frequency.exponentialRampToValueAtTime(preset.cutoffHz * 0.45, now + stepDur * 7.5);

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.055, now + 0.35);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + stepDur * 7.6);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(targetBus);
        osc.start(now);
        osc.stop(now + stepDur * 7.8);
      });
    }

    // 2. Soft kick pulse on beats 0 & 4
    if (stepInBar === 0 || stepInBar === 4) {
      const kickOsc = this.ctx.createOscillator();
      const kickGain = this.ctx.createGain();
      kickOsc.type = 'sine';
      kickOsc.frequency.setValueAtTime(105, now);
      kickOsc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
      kickGain.gain.setValueAtTime(0.24, now);
      kickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      kickOsc.connect(kickGain);
      kickGain.connect(targetBus);
      kickOsc.start(now);
      kickOsc.stop(now + 0.26);
    }

    // 3. Harmonic Arp Pluck
    const arpPattern = [0, 2, 3, 1, 2, 4, 3, 5];
    const scaleIdx = arpPattern[stepInBar] % preset.scaleIntervals.length;
    const noteMidi = preset.rootMidi + 24 + preset.scaleIntervals[scaleIdx];

    if (stepInBar % 2 === 0 || stepInBar === 5) {
      const arpOsc = this.ctx.createOscillator();
      const arpFilter = this.ctx.createBiquadFilter();
      const arpGain = this.ctx.createGain();

      arpOsc.type = preset.arpWaveform;
      arpOsc.frequency.setValueAtTime(midiToFreq(noteMidi), now);

      arpFilter.type = 'lowpass';
      arpFilter.frequency.setValueAtTime(preset.cutoffHz * 2.1, now);
      arpFilter.frequency.exponentialRampToValueAtTime(420, now + stepDur * 1.4);

      arpGain.gain.setValueAtTime(0.001, now);
      arpGain.gain.linearRampToValueAtTime(0.09, now + 0.015);
      arpGain.gain.exponentialRampToValueAtTime(0.0008, now + stepDur * 1.6);

      arpOsc.connect(arpFilter);
      arpFilter.connect(arpGain);
      arpGain.connect(targetBus);
      arpOsc.start(now);
      arpOsc.stop(now + stepDur * 1.8);
    }

    // 4. Crisp analog hi-hat tick on off-beats
    if (stepInBar % 2 === 1) {
      const bufferSize = Math.floor(this.ctx.sampleRate * 0.035);
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.28));
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = buffer;

      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 7200;

      const hatGain = this.ctx.createGain();
      hatGain.gain.value = 0.045;

      noise.connect(hp);
      hp.connect(hatGain);
      hatGain.connect(targetBus);
      noise.start(now);
    }
  }

  public getSpectrumData(): Uint8Array {
    if (this.analyser) {
      this.analyser.getByteFrequencyData(this.frequencyData);
    }
    return this.frequencyData;
  }

  public getWaveformData(): Uint8Array {
    if (this.analyser) {
      this.analyser.getByteTimeDomainData(this.timeDomainData);
    }
    return this.timeDomainData;
  }

  public dispose(): void {
    this.stopAgcMonitor();
    this.stopAllDecks();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
