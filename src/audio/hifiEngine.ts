import { EQ_BANDS } from '../data/tracks';
import { GainMode, SynthPreset, Track } from '../types/audio';
import { isSupportedPcmRate } from '../utils/audioFormat';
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
/** Longest a crossfade waits for the incoming deck before starting anyway. */
const INCOMING_READY_TIMEOUT_MS = 1200;

/**
 * A rate change closes the graph and builds another one, so no node survives to
 * carry a crossfade across the seam. These short ramps replace the cut.
 */
const RATE_CHANGE_FADE_OUT_SECONDS = 0.12;
const RATE_CHANGE_FADE_IN_SECONDS = 0.18;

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
  /**
   * The sleep timer's own gain, sitting after the master one so its ramp never
   * competes with the volume or the auto gain for the same AudioParam.
   */
  private sleepGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;

  /**
   * Two decks cover the normal crossfade. A spare is added when a third track
   * interrupts a crossfade that is still running, so the fading deck can finish
   * its curve instead of being cut off.
   */
  private decks: DeckSlot[] = [createEmptyDeck(), createEmptyDeck()];
  private activeDeckIndex = 0;
  private hasActiveAudio = false;
  /** Crossfade waiting for the incoming deck's audio to be ready. */
  private pendingCrossfade: (() => void) | null = null;

  private volume = 0.75;
  private gainMode: GainMode = 'HIGH';
  private eqGains: number[] = new Array(10).fill(0);
  private pureDirect = false;
  private analogWarmth = false;
  private autoGainEnabled = true;
  private lowPowerMode = false;
  private crossfadeSeconds = DEFAULT_CROSSFADE_SECONDS;
  /** Sleep-timer ramp in flight; it pauses the engine when it lands. */
  private sleepFadeTimer: number | null = null;
  /**
   * Rate the graph was asked to run at (a file's own rate, null = device default).
   * Kept after the context exists so a rebuild is not repeated when the device
   * refuses the request and keeps reporting another rate.
   */
  private requestedSampleRate: number | null = null;
  /** Bumped by every transport command; a pending rate-change fade checks it. */
  private rateChangeTransitionId = 0;
  /** Output device chosen by the user, or null for the system default. */
  private sinkId: string | null = null;
  private sampleRateListeners = new Set<(rate: number, requested: number | null) => void>();
  /** Fade that will rebuild the graph, while it is still fading out. */
  private pendingRateChangeTimer: number | null = null;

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

  /**
   * Runs the graph at the file's own rate. Nodes and decks belong to the context
   * they were created in (a media element cannot be routed into two of them), so
   * adopting another rate starts from a clean context with the same settings and
   * the caller starts the track right after. Returns true when a rebuild happened.
   */
  private adoptSampleRate(rate: number | undefined): boolean {
    if (!isSupportedPcmRate(rate)) return false;
    if (this.ctx ? this.ctx.sampleRate === rate : this.requestedSampleRate === rate) return false;
    this.requestedSampleRate = rate;
    if (!this.ctx) return false;

    const previous = this.ctx;
    this.stopAllDecks();
    this.stopAgcMonitor();
    this.ctx = null;
    this.inputBus = null;
    this.warmthLowShelf = null;
    this.warmthHighShelf = null;
    this.eqFilters = [];
    this.preAutoGainAnalyser = null;
    this.autoGainNode = null;
    this.masterGain = null;
    this.sleepGain = null;
    this.compressor = null;
    this.analyser = null;
    this.decks = [createEmptyDeck(), createEmptyDeck()];
    this.activeDeckIndex = 0;
    this.hasActiveAudio = false;
    this.pendingCrossfade = null;
    void previous.close().catch(() => {});
    return true;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx(
        isSupportedPcmRate(this.requestedSampleRate) ? { sampleRate: this.requestedSampleRate } : undefined
      );

      // Every rate change builds a fresh context, and the device choice does not
      // survive that, so the chosen sink is applied again here.
      if (this.sinkId) void this.applySinkId(this.ctx);
      this.notifySampleRate();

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

      this.sleepGain = this.ctx.createGain();
      this.sleepGain.gain.value = 1;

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

      // Wire chain: decks[0,1] -> inputBus -> warmthLow -> warmthHigh -> eq[0..9] -> preAutoGainAnalyser -> autoGainNode -> masterGain -> sleepGain -> compressor -> analyser -> destination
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
      this.masterGain.connect(this.sleepGain);
      this.sleepGain.connect(this.compressor);
      this.compressor.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      // EQ, master and auto gain read their state above; warmth is a setter-only
      // node, so a rebuilt graph would otherwise come back without it.
      this.syncWarmthNodes();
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
    // A deck lives in the current context: a file with another rate loads when
    // the graph adopts that rate instead of being buffered to be resampled.
    if (track.sourceSampleRate && this.ctx.sampleRate !== track.sourceSampleRate) return;
    // Nothing to do when a deck already holds these bytes: repeating the load
    // would only re-buffer the same file (or add a spare for nothing).
    if (this.decks.some((deck) => deck.preloadedUrl === track.objectUrl && deck.audioEl)) return;
    // Any deck that is not playing and not fading can take the buffer. When all
    // of them are busy a spare is added, so an interrupt still finds a deck
    // with the next track already decoded instead of starting from scratch.
    const standbyIdx = this.decks.findIndex(
      (deck, index) => index !== this.activeDeckIndex && !this.isDeckBusy(deck)
    );
    const standbyDeck = standbyIdx === -1 ? this.addSpareDeck() : this.decks[standbyIdx];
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

  /** Rate the graph was asked to run at; the UI compares it with `getActualSampleRate()`. */
  public getRequestedSampleRate(): number | null {
    return this.requestedSampleRate;
  }

  /** Device the graph is routed to, or null when it follows the system default. */
  public getOutputDeviceId(): string | null {
    return this.sinkId;
  }

  /**
   * Routes the graph to another output device. The page can only ask: the
   * browser decides whether the device exists and whether it may be used, so
   * the result says whether the switch actually happened.
   */
  public async setOutputDevice(deviceId: string | null): Promise<boolean> {
    this.sinkId = deviceId && deviceId.length > 0 ? deviceId : null;
    if (!this.ctx) return true;
    const applied = await this.applySinkId(this.ctx);
    // A sink can renegotiate the rate it wants from the graph.
    this.notifySampleRate();
    return applied;
  }

  /** True while a rate-change fade is still waiting to rebuild the graph. */
  public hasPendingRateChange(): boolean {
    return this.pendingRateChangeTimer !== null;
  }

  /**
   * Reports the rate of the graph whenever a context is built or rebuilt. A
   * start that has to wait for a fade-out builds its context later, so the UI
   * cannot read the rate right after `startTrack` returns.
   */
  public onSampleRateChange(listener: (rate: number, requested: number | null) => void): () => void {
    this.sampleRateListeners.add(listener);
    return () => {
      this.sampleRateListeners.delete(listener);
    };
  }

  private notifySampleRate(): void {
    if (!this.ctx) return;
    const rate = this.ctx.sampleRate;
    this.sampleRateListeners.forEach((listener) => listener(rate, this.requestedSampleRate));
  }

  private async applySinkId(ctx: AudioContext): Promise<boolean> {
    const sink = ctx as AudioContext & { setSinkId?: (deviceId: string) => Promise<void> };
    if (typeof sink.setSinkId !== 'function') return false;
    try {
      // An empty id is the system default device.
      await sink.setSinkId(this.sinkId ?? '');
      return true;
    } catch {
      return false;
    }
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
    // Any newer transport command supersedes a fade still waiting to restart,
    // and a sleep ramp belongs to the track it was fading.
    this.cancelRateChangeTransition();
    this.cancelSleepFade();

    // A rate change tears the graph down before the new deck exists, so there is
    // nothing left to crossfade. Fading the outgoing deck first turns the seam
    // into one short ramp instead of a cut to silence.
    if (this.willRebuildContext(track.sourceSampleRate) && this.hasActiveAudio) {
      const outgoingGain = this.decks[this.activeDeckIndex].gainNode?.gain;
      const ctx = this.ctx;
      if (outgoingGain && ctx) {
        const now = ctx.currentTime;
        const from = Math.max(0.01, outgoingGain.value);
        outgoingGain.cancelScheduledValues(now);
        outgoingGain.setValueAtTime(from, now);
        outgoingGain.linearRampToValueAtTime(0.0001, now + RATE_CHANGE_FADE_OUT_SECONDS);
      }

      // The fade is the last sound this deck makes; the AGC must not chase it.
      this.hasActiveAudio = false;
      this.stopAgcMonitor();
      // A crossfade still waiting on a buffer has no decks to run on any more.
      this.flushPendingCrossfade();

      const transitionId = ++this.rateChangeTransitionId;
      this.pendingRateChangeTimer = window.setTimeout(() => {
        if (transitionId !== this.rateChangeTransitionId) return;
        this.pendingRateChangeTimer = null;
        this.startTrackNow(track, seekSeconds, onEnded, onTimeUpdate, false, RATE_CHANGE_FADE_IN_SECONDS);
      }, RATE_CHANGE_FADE_OUT_SECONDS * 1000 + 20);
      return;
    }

    this.startTrackNow(track, seekSeconds, onEnded, onTimeUpdate, crossfade);
  }

  /** True when starting a file at `rate` would close the graph and build another. */
  private willRebuildContext(rate: number | undefined): boolean {
    if (!this.ctx || !isSupportedPcmRate(rate)) return false;
    return this.ctx.sampleRate !== rate;
  }

  /** Drops any rate-change fade that has not restarted playback yet. */
  private cancelRateChangeTransition(): void {
    this.rateChangeTransitionId++;
    if (this.pendingRateChangeTimer !== null) {
      window.clearTimeout(this.pendingRateChangeTimer);
      this.pendingRateChangeTimer = null;
    }
  }

  private startTrackNow(
    track: Track,
    seekSeconds: number,
    onEnded: (() => void) | undefined,
    onTimeUpdate: ((time: number, duration: number) => void) | undefined,
    crossfade: boolean,
    fadeInSeconds = 0
  ): void {
    // Opening the graph at the file's own rate keeps the extra bandwidth a
    // hi-res file carries: a 96 kHz file decoded into a 48 kHz context loses
    // half of it before the first sample reaches the DAC.
    const rateChanged = this.adoptSampleRate(track.sourceSampleRate);
    if (rateChanged) crossfade = false;
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    this.syncTrackLoudness(track, true);
    // A crossfade held back by a slow buffer must not resurrect over this one.
    this.flushPendingCrossfade();

    if (crossfade && this.hasActiveAudio && this.crossfadeSeconds > 0) {
      const fadeDur = this.crossfadeSeconds;
      const outgoingDeck = this.decks[this.activeDeckIndex];

      // Never take the deck that is still fading the previous track: stopping
      // it mid-fade drops its whole remaining level in one sample, which is the
      // dip heard when a third track interrupts a crossfade. A spare deck takes
      // the new track instead and the fading one reaches silence on its own.
      const { index: incomingIdx, deck: incomingDeck } = this.acquireIncomingDeck(track);

      // Clear any previous fade cleanup on incoming deck and stop it cleanly before starting new track
      this.clearFadeTimer(incomingDeck);
      this.stopDeckPlayback(incomingDeck);

      // Detach progress/ended callbacks from outgoing deck so it fades silently in background
      if (outgoingDeck.audioEl) {
        outgoingDeck.audioEl.onended = null;
        outgoingDeck.audioEl.ontimeupdate = null;
      }
      this.clearFadeTimer(outgoingDeck);

      // Switch active deck, then run the equal-power pair once the incoming
      // deck can actually produce sound.
      this.activeDeckIndex = incomingIdx;
      this.beginPlaybackOnDeck(incomingDeck, track, seekSeconds, onEnded, onTimeUpdate);
      this.scheduleCrossfade(outgoingDeck, incomingDeck, fadeDur);

      this.hasActiveAudio = true;
      this.startAgcMonitor();
      return;
    }

    // Immediate non-crossfaded start: stop both decks cleanly
    this.stopAllDecks();
    const activeDeck = this.decks[this.activeDeckIndex];
    if (activeDeck.gainNode) {
      const gain = activeDeck.gainNode.gain;
      gain.cancelScheduledValues(now);
      if (fadeInSeconds > 0) {
        // Coming out of a rebuilt graph: ramp up instead of dropping a full-level
        // deck onto silence, which is the click the same cut used to make.
        gain.setValueAtTime(0.0001, now);
        gain.linearRampToValueAtTime(1.0, now + fadeInSeconds);
      } else {
        gain.setValueAtTime(1.0, now);
      }
    }

    this.beginPlaybackOnDeck(activeDeck, track, seekSeconds, onEnded, onTimeUpdate);
    this.hasActiveAudio = true;
    this.startAgcMonitor();
  }

  /**
   * Starts the crossfade as soon as both decks can sound. A deck whose element
   * still has to buffer (a spare taking a third track) would otherwise spend the
   * first part of its fade-in muted, which is heard as a hole in the mix, so the
   * outgoing deck keeps its level until then instead of fading into silence.
   */
  private scheduleCrossfade(outgoingDeck: DeckSlot, incomingDeck: DeckSlot, fadeDur: number): void {
    this.flushPendingCrossfade();
    const el = incomingDeck.audioEl;
    const canSound = !el || el.readyState >= 2 || incomingDeck.synthRunning;
    if (canSound) {
      this.runCrossfade(outgoingDeck, incomingDeck, fadeDur);
      return;
    }

    let fired = false;
    const run = () => {
      if (fired) return;
      fired = true;
      el.removeEventListener('loadeddata', run);
      el.removeEventListener('canplay', run);
      window.clearTimeout(timer);
      if (this.pendingCrossfade === run) this.pendingCrossfade = null;
      // A rate change rebuilt the graph and dropped both decks: their gain nodes
      // belong to a closed context and there is nothing left to fade.
      if (!this.decks.includes(outgoingDeck) || !this.decks.includes(incomingDeck)) return;
      this.runCrossfade(outgoingDeck, incomingDeck, fadeDur);
    };
    const timer = window.setTimeout(run, INCOMING_READY_TIMEOUT_MS);
    el.addEventListener('loadeddata', run);
    el.addEventListener('canplay', run);
    this.pendingCrossfade = run;
  }

  /** Runs a crossfade that was waiting on the incoming deck, if there is one. */
  private flushPendingCrossfade(): void {
    const pending = this.pendingCrossfade;
    this.pendingCrossfade = null;
    pending?.();
  }

  private runCrossfade(outgoingDeck: DeckSlot, incomingDeck: DeckSlot, fadeDur: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    // Equal-power fade-out from the level the deck is already attenuating to
    // (a fade started over an unfinished one).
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

    if (incomingDeck.gainNode) {
      scheduleFadeCurve(
        incomingDeck.gainNode.gain,
        createEqualPowerFadeInCurve(),
        now,
        fadeDur
      );
    }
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
      const sameSource = el.src === track.objectUrl;
      // Re-assigning the same URL restarts the buffering of a deck that is still
      // loading (the spare preloaded for this track), so only change the source
      // when it is actually a different file.
      if (!sameSource) {
        el.src = track.objectUrl;
      }
      const alreadyLoaded = sameSource && el.readyState >= 1;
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

  /**
   * Sleep timer: rides the same equal-power curve the crossfade uses, on the
   * master gain, and pauses when it lands. The listening level is restored
   * afterwards, so the next Play does not come back in silence.
   */
  public fadeOutAndPause(seconds: number, onPaused?: () => void): void {
    this.cancelSleepFade();
    const ctx = this.ctx;
    const sleep = this.sleepGain;
    if (!ctx || !sleep || !this.hasActiveAudio) {
      this.pause();
      onPaused?.();
      return;
    }
    const duration = Math.max(0.5, Math.min(30, seconds));
    scheduleFadeCurve(sleep.gain, createEqualPowerFadeOutCurve(1), ctx.currentTime, duration);
    this.sleepFadeTimer = window.setTimeout(() => {
      this.sleepFadeTimer = null;
      this.pause();
      // The curve landed on silence: bring the node back for the next Play.
      this.restoreSleepGain();
      onPaused?.();
    }, duration * 1000 + 40);
  }

  /** Puts the sleep node back at unity without touching anything upstream. */
  private restoreSleepGain(): void {
    const sleep = this.sleepGain;
    const ctx = this.ctx;
    if (!sleep || !ctx) return;
    sleep.gain.cancelScheduledValues(ctx.currentTime);
    sleep.gain.setValueAtTime(1, ctx.currentTime + 0.01);
  }

  /**
   * Drops a sleep ramp in flight and puts the timer's node back at unity. The
   * node belongs to the sleep timer alone, so holding its curve and jumping to
   * 1 is safe for whatever the volume and the auto gain are doing upstream.
   */
  private cancelSleepFade(): void {
    const hadFade = this.sleepFadeTimer !== null;
    if (this.sleepFadeTimer !== null) {
      window.clearTimeout(this.sleepFadeTimer);
      this.sleepFadeTimer = null;
    }
    const sleep = this.sleepGain;
    const ctx = this.ctx;
    if (!hadFade || !sleep || !ctx) return;
    const now = ctx.currentTime;
    if (typeof sleep.gain.cancelAndHoldAtTime === 'function') {
      sleep.gain.cancelAndHoldAtTime(now);
    } else {
      sleep.gain.cancelScheduledValues(now);
    }
    sleep.gain.setValueAtTime(1, now + 0.01);
  }

  public pause(): void {
    // A rate-change fade waiting on its timer must not resume playback later.
    this.cancelRateChangeTransition();
    // Pausing during a sleep ramp keeps the fade for later; the level comes back.
    this.cancelSleepFade();
    // Stop every background deck (a fading one or a spare) and pause the active one
    this.decks.forEach((deck, index) => {
      if (index === this.activeDeckIndex) return;
      this.clearFadeTimer(deck);
      this.stopDeckPlayback(deck);
    });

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
    this.cancelSleepFade();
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

  /**
   * True while the deck still owes sound to a scheduled fade-out. Such a deck
   * is in use until its cleanup timer stops it, even if it is no longer active.
   */
  private isDeckBusy(deck: DeckSlot): boolean {
    if (deck.fadeCleanupTimer !== null) return true;
    if (deck.audioEl && !deck.audioEl.paused) return true;
    return deck.synthRunning;
  }

  /**
   * Returns a deck that can take the incoming track without cutting anything
   * audible. When every other deck is still busy the pool grows by one, which
   * is what keeps a third-track interrupt from silencing a running fade.
   */
  private acquireIncomingDeck(track: Track): { index: number; deck: DeckSlot } {
    const idle: { index: number; deck: DeckSlot }[] = [];
    for (let index = 0; index < this.decks.length; index++) {
      if (index === this.activeDeckIndex) continue;
      const deck = this.decks[index];
      if (!this.isDeckBusy(deck)) idle.push({ index, deck });
    }

    // Prefer the deck that already buffered this track: starting on a deck whose
    // element must still load would run the fade-in while it is silent.
    const ready = idle.find(({ deck }) => deck.preloadedUrl === track.objectUrl && deck.audioEl);
    if (ready) return ready;
    if (idle.length > 0) return idle[0];

    const deck = this.addSpareDeck();
    return { index: this.decks.length - 1, deck };
  }

  /** Appends a deck wired into the mix bus at silence and returns it. */
  private addSpareDeck(): DeckSlot {
    const deck = createEmptyDeck();
    this.decks.push(deck);
    this.attachDeckBus(deck);
    return deck;
  }

  /** Wires a freshly added deck into the mix bus at silence. */
  private attachDeckBus(deck: DeckSlot): void {
    if (!this.ctx || !this.inputBus || deck.gainNode) return;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.inputBus);
    deck.gainNode = gain;
  }

  /** Drops the spare decks once nothing is playing, so they do not pile up. */
  private releaseSpareDecks(): void {
    for (let index = this.decks.length - 1; index >= 2; index--) {
      if (index === this.activeDeckIndex) continue;
      const deck = this.decks[index];
      this.clearFadeTimer(deck);
      this.stopDeckPlayback(deck);
      deck.mediaSource?.disconnect();
      deck.gainNode?.disconnect();
      deck.mediaSource = null;
      deck.gainNode = null;
      this.decks.splice(index, 1);
      if (index < this.activeDeckIndex) this.activeDeckIndex -= 1;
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
    this.releaseSpareDecks();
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
