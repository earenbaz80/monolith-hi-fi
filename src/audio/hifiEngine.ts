import { EQ_BANDS } from '../data/tracks';
import { GainMode, SynthPreset, Track } from '../types/audio';
import { isSupportedPcmRate } from '../utils/audioFormat';
import { buffersToEvict, estimatePcmBytes, pcmBytes } from '../utils/audioBufferBudget';
import {
  GAPLESS_COMMIT_LEAD_SECONDS,
  GAPLESS_MIN_SECONDS,
  gaplessSourceEnd,
  planGaplessJoin,
} from '../utils/gaplessJoin';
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
/** A source is never scheduled in the past: a cold start gets this much air. */
const START_LEAD_SECONDS = 0.02;
/** How often the context clock is mirrored into the UI while a file plays. */
const POSITION_TICK_MS = 250;
/**
 * Decoded PCM budget. A buffer is the only way to land a start on an exact
 * sample, and it costs its whole file in RAM: one track has to fit, and only
 * the playing, the joined and one recently played file stay cached.
 */
const MAX_TRACK_BUFFER_BYTES = 320 * 1024 * 1024;
const MAX_CACHED_BUFFER_BYTES = 480 * 1024 * 1024;
const MAX_CACHED_BUFFERS = 3;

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
  /** File transport: one decoded buffer, playing through one source node. */
  source: AudioBufferSourceNode | null;
  buffer: AudioBuffer | null;
  /** Bumped on every start/stop, so a stale decode cannot start a source. */
  sourceToken: number;
  /** Context time the running source was told to start. */
  startedAt: number;
  /** Buffer offset it started from; a seek moves it. */
  startOffset: number;
  /** Position while paused; null while a source is scheduled or running. */
  pausedAt: number | null;
  trackId: string | null;
  trackUrl: string | null;
  onEnded: (() => void) | null;
  onTimeUpdate: ((time: number, duration: number) => void) | null;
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
}

function createEmptyDeck(): DeckSlot {
  return {
    gainNode: null,
    source: null,
    buffer: null,
    sourceToken: 0,
    startedAt: 0,
    startOffset: 0,
    pausedAt: null,
    trackId: null,
    trackUrl: null,
    onEnded: null,
    onTimeUpdate: null,
    synthInterval: null,
    synthStep: 0,
    synthPreset: null,
    synthNextStepTime: 0,
    synthAnchorCtxTime: 0,
    synthAnchorSeconds: 0,
    synthRunning: false,
    fadeCleanupTimer: null,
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
  /**
   * Decoded PCM, keyed by object URL. This is the transport's memory: the file
   * that is sounding, the one being joined, and at most one recently played.
   */
  private decoded = new Map<string, { buffer: AudioBuffer; bytes: number; lastUsed: number }>();
  private decodedBytes = 0;
  private decoding = new Map<string, Promise<AudioBuffer | null>>();
  /** Mirrors the context clock into the UI while a file is playing. */
  private positionTimer: number | null = null;
  /** Incremented by every start/pause: a decode that lands late is discarded. */
  private startToken = 0;
  /** Seam armed or scheduled on the context clock. */
  private seam: {
    trackId: string;
    url: string;
    timer: number | null;
    committed: boolean;
  } | null = null;
  /** File the seam should join once the active deck is actually running. */
  private pendingSeamTrack: Track | null = null;
  /** Track the seam started: the app's next startTrack adopts it. */
  private seamTrackId: string | null = null;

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
    // A buffer decoded at the old rate would play at the wrong speed here, and
    // a seam belongs to the timeline of the graph that is being closed.
    this.clearDecodedBuffers();
    this.cancelGaplessJoin();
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

  /**
   * Decodes a file into the rate the graph runs at.
   *
   * `decodeAudioData` resamples to the context, so the buffer plays at the
   * graph's rate and `source.start(when)` can land on a sample. The promise is
   * shared: a preload and the start that follows it wait on the same decode.
   */
  private decodeTrack(track: Track): Promise<AudioBuffer | null> {
    const url = track.objectUrl;
    if (!url) return Promise.resolve(null);
    const cached = this.decoded.get(url);
    if (cached) {
      cached.lastUsed = Date.now();
      return Promise.resolve(cached.buffer);
    }
    const inFlight = this.decoding.get(url);
    if (inFlight) return inFlight;

    const task = (async (): Promise<AudioBuffer | null> => {
      try {
        const ctx = this.ensureContext();
        // Refuse before decoding what the budget cannot hold: building the
        // buffer only to drop it would pay the exact peak this avoids.
        const expected = estimatePcmBytes({
          durationSeconds: track.duration,
          sampleRate: ctx.sampleRate,
          channels: 2,
        });
        if (expected > MAX_TRACK_BUFFER_BYTES) return null;
        const response = await fetch(url);
        if (!response.ok) return null;
        const encoded = await response.arrayBuffer();
        const buffer = await ctx.decodeAudioData(encoded);
        this.rememberDecoded(url, buffer);
        return buffer;
      } catch {
        return null;
      } finally {
        this.decoding.delete(url);
      }
    })();

    this.decoding.set(url, task);
    return task;
  }

  private rememberDecoded(url: string, buffer: AudioBuffer): void {
    const existing = this.decoded.get(url);
    if (existing) this.decodedBytes -= existing.bytes;
    const bytes = pcmBytes({
      sampleRate: buffer.sampleRate,
      length: buffer.length,
      channels: buffer.numberOfChannels,
    });
    this.decoded.set(url, { buffer, bytes, lastUsed: Date.now() });
    this.decodedBytes += bytes;
    this.evictDecodedBuffers();
  }

  /** Drops decoded files nothing is using, oldest use first. */
  private evictDecodedBuffers(): void {
    const keep = new Set<string>();
    for (const deck of this.decks) {
      if (deck.trackUrl) keep.add(deck.trackUrl);
    }
    const victims = buffersToEvict(
      [...this.decoded].map(([url, entry]) => ({
        url,
        bytes: entry.bytes,
        lastUsed: entry.lastUsed,
      })),
      { maxBytes: MAX_CACHED_BUFFER_BYTES, maxEntries: MAX_CACHED_BUFFERS, keep }
    );
    for (const url of victims) {
      const entry = this.decoded.get(url);
      if (!entry) continue;
      this.decoded.delete(url);
      this.decodedBytes -= entry.bytes;
    }
  }

  private clearDecodedBuffers(): void {
    this.decoded.clear();
    this.decodedBytes = 0;
  }

  /**
   * Decodes the upcoming file ahead of time: the crossfade and the gapless seam
   * both need the buffer in memory before the outgoing track ends. A file for
   * another rate is left alone here, because it would rebuild the graph.
   */
  public preloadNextTrack(track: Track | null | undefined): void {
    if (!this.ctx || !track || track.sourceType !== 'file' || !track.objectUrl) return;
    if (track.sourceSampleRate && this.ctx.sampleRate !== track.sourceSampleRate) return;
    void this.decodeTrack(track);
  }

  /**
   * Arms the seam to `next`, if this pair can be joined at all.
   *
   * The commit is a timer inside the scheduler's horizon, not a check on every
   * frame: a hidden tab's timers are throttled, and the join itself is placed
   * with `source.start(end)`, so the only thing that has to be on time is the
   * decision. The planner owns the decision (paused, already joined, same track,
   * missing buffer, other rate, unreadable remainder).
   */
  public scheduleGaplessJoin(next: Track | null | undefined): void {
    this.pendingSeamTrack = next ?? null;
    this.disarmSeam();
    this.armGaplessJoin();
  }

  /** Drops the seam and forgets the track it was for. */
  public cancelGaplessJoin(): void {
    this.pendingSeamTrack = null;
    this.disarmSeam();
  }

  private disarmSeam(): void {
    const seam = this.seam;
    this.seam = null;
    if (!seam) return;
    if (seam.timer !== null) window.clearTimeout(seam.timer);
    if (!seam.committed) return;
    // A committed seam has a source on a standby deck. Once the app adopted it
    // the deck is the active one, and the seam belongs to the timeline it is
    // playing: leave it alone.
    const index = this.decks.findIndex(
      (deck, deckIndex) => deckIndex !== this.activeDeckIndex && deck.trackId === seam.trackId
    );
    if (index === -1) return;
    this.clearFadeTimer(this.decks[index]);
    this.clearDeck(this.decks[index]);
  }

  private armGaplessJoin(): void {
    const next = this.pendingSeamTrack;
    if (!next || next.sourceType !== 'file' || !next.objectUrl) return;
    const ctx = this.ctx;
    const activeDeck = this.decks[this.activeDeckIndex];
    if (!ctx || !activeDeck.source || !activeDeck.buffer) return;
    // With a crossfade set, the transition belongs to the crossfade.
    if (this.crossfadeSeconds > 0) return;
    const end = gaplessSourceEnd({
      startedAt: activeDeck.startedAt,
      startOffset: activeDeck.startOffset,
      duration: activeDeck.buffer.duration,
    });
    const remaining = end - ctx.currentTime;
    if (!Number.isFinite(remaining) || remaining <= GAPLESS_MIN_SECONDS) return;
    const delay = Math.max(0, (remaining - GAPLESS_COMMIT_LEAD_SECONDS) * 1000);
    this.seam = {
      trackId: next.id,
      url: next.objectUrl,
      committed: false,
      timer: window.setTimeout(() => this.commitGaplessJoin(next), delay),
    };
  }

  private commitGaplessJoin(next: Track): void {
    const seam = this.seam;
    const ctx = this.ctx;
    if (!seam || !ctx || seam.url !== next.objectUrl) return;
    const activeDeck = this.decks[this.activeDeckIndex];
    if (!activeDeck.source || !activeDeck.buffer) {
      this.disarmSeam();
      return;
    }
    const buffer = this.decoded.get(seam.url)?.buffer ?? null;
    const end = gaplessSourceEnd({
      startedAt: activeDeck.startedAt,
      startOffset: activeDeck.startOffset,
      duration: activeDeck.buffer.duration,
    });
    const decision = planGaplessJoin({
      remainingSeconds: end - ctx.currentTime,
      nextReady: buffer !== null,
      sameRate: buffer !== null && buffer.sampleRate === ctx.sampleRate,
      sameTrack: activeDeck.trackUrl === seam.url,
      alreadyJoined: seam.committed,
      playing: true,
      leadSeconds: GAPLESS_COMMIT_LEAD_SECONDS,
    });

    if (!buffer) {
      this.disarmSeam();
      return;
    }
    if (decision.join || decision.reason === 'late') {
      // The join is placed on the exact end either way; if the decision landed
      // past it, `start` clamps a past instant to "now".
      this.startSeamSource(next, buffer, end);
      return;
    }
    if (decision.reason === 'early') {
      // Timers are coalesced and throttled, so this one can fire anywhere. The
      // seam stays armed and the position ticker retries until the window is
      // open, instead of losing the join because a timer was late.
      return;
    }
    this.disarmSeam();
  }

  private startSeamSource(next: Track, buffer: AudioBuffer, when: number): void {
    const seam = this.seam;
    if (!seam) return;
    const ctx = this.ensureContext();
    const { deck } = this.acquireIncomingDeck();
    this.clearFadeTimer(deck);
    this.clearDeck(deck);
    if (deck.gainNode) {
      deck.gainNode.gain.cancelScheduledValues(ctx.currentTime);
      deck.gainNode.gain.setValueAtTime(1, ctx.currentTime);
    }
    // No fade across the seam: the samples are contiguous with the outgoing
    // buffer, so any dip heard there is in the music, never in the player.
    this.startSource(deck, next, buffer, 0, Math.max(when, ctx.currentTime));
    seam.committed = true;
    seam.timer = null;
    this.seamTrackId = next.id;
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
    // The seam already started this exact track on the context clock; the app is
    // only catching up with state. Adopting keeps the sample-exact join instead
    // of restarting the file a few milliseconds after it began.
    if (this.seamTrackId === track.id && this.adoptSeam(track, onEnded, onTimeUpdate)) {
      return;
    }
    this.seamTrackId = null;

    // Any newer transport command supersedes a fade still waiting to restart,
    // a scheduled seam belongs to the track it was joining, and a sleep ramp
    // belongs to the track it was fading.
    this.cancelRateChangeTransition();
    this.cancelSleepFade();
    this.cancelGaplessJoin();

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

  /**
   * Adopts a track the seam already started: same source, same position on the
   * context clock, only the callbacks are new. Returns false when there is no
   * such source, so the caller starts the track normally.
   */
  private adoptSeam(
    track: Track,
    onEnded?: () => void,
    onTimeUpdate?: (time: number, duration: number) => void
  ): boolean {
    const index = this.decks.findIndex((deck) => deck.trackId === track.id && deck.source !== null);
    if (index === -1) return false;

    const deck = this.decks[index];
    const previous = this.decks[this.activeDeckIndex];
    this.seam = null;
    this.seamTrackId = null;
    this.activeDeckIndex = index;

    if (previous !== deck) {
      // The outgoing deck already played its last sample; a hard zero is a cut
      // of silence, not of music.
      this.clearFadeTimer(previous);
      if (previous.gainNode && this.ctx) {
        previous.gainNode.gain.cancelScheduledValues(this.ctx.currentTime);
        previous.gainNode.gain.setValueAtTime(0, this.ctx.currentTime);
      }
      this.clearDeck(previous);
    }

    deck.onEnded = onEnded ?? null;
    deck.onTimeUpdate = onTimeUpdate ?? null;
    this.hasActiveAudio = true;
    this.startAgcMonitor();
    this.startPositionTicker();
    onTimeUpdate?.(this.deckPosition(deck), deck.buffer?.duration ?? track.duration);
    return true;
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
    this.ensureContext();
    this.syncTrackLoudness(track, true);
    const token = ++this.startToken;

    if (track.sourceType === 'file') {
      if (!track.objectUrl) {
        // The library lost the file: the queue advances instead of leaving a
        // deck waiting for audio that will never arrive.
        onEnded?.();
        return;
      }
      void this.decodeTrack(track).then((buffer) => {
        // A newer transport command won while this file decoded.
        if (token !== this.startToken) return;
        if (!buffer) {
          onEnded?.();
          return;
        }
        this.startDecodedTrack(
          track,
          buffer,
          seekSeconds,
          onEnded,
          onTimeUpdate,
          crossfade,
          fadeInSeconds
        );
      });
      return;
    }

    this.startSynthTrack(track, seekSeconds, crossfade);
  }

  /**
   * Starts a decoded file. Every number handed to the graph here is a context
   * time, so the start and the fade ramps are scheduled instead of awaited.
   */
  private startDecodedTrack(
    track: Track,
    buffer: AudioBuffer,
    seekSeconds: number,
    onEnded: (() => void) | undefined,
    onTimeUpdate: ((time: number, duration: number) => void) | undefined,
    crossfade: boolean,
    fadeInSeconds: number
  ): void {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const offset = Math.max(0, Math.min(seekSeconds, Math.max(0, buffer.duration - 0.001)));

    if (
      crossfade &&
      this.hasActiveAudio &&
      this.crossfadeSeconds > 0 &&
      this.decks[this.activeDeckIndex].source
    ) {
      const fadeDur = this.crossfadeSeconds;
      const outgoingDeck = this.decks[this.activeDeckIndex];

      // Never take the deck that is still fading the previous track: stopping
      // it mid-fade drops its whole remaining level in one sample, which is the
      // dip heard when a third track interrupts a crossfade. A spare deck takes
      // the new track instead and the fading one reaches silence on its own.
      const { index: incomingIdx, deck: incomingDeck } = this.acquireIncomingDeck();
      this.clearFadeTimer(incomingDeck);
      this.clearDeck(incomingDeck);
      this.clearFadeTimer(outgoingDeck);

      // Switch active deck, then run the equal-power pair over the two buffers.
      this.activeDeckIndex = incomingIdx;
      if (incomingDeck.gainNode) incomingDeck.gainNode.gain.setValueAtTime(1, now);
      this.startSource(
        incomingDeck,
        track,
        buffer,
        offset,
        now + START_LEAD_SECONDS,
        onEnded,
        onTimeUpdate
      );
      this.runCrossfade(outgoingDeck, incomingDeck, fadeDur);

      this.hasActiveAudio = true;
      this.startAgcMonitor();
      this.startPositionTicker();
      if (this.pendingSeamTrack) this.armGaplessJoin();
      return;
    }

    // Immediate non-crossfaded start: stop both decks cleanly.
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

    const startAt = fadeInSeconds > 0 ? now : now + START_LEAD_SECONDS;
    this.startSource(activeDeck, track, buffer, offset, startAt, onEnded, onTimeUpdate);
    this.hasActiveAudio = true;
    this.startAgcMonitor();
    this.startPositionTicker();
    if (this.pendingSeamTrack) this.armGaplessJoin();
  }

  /** The synth transport is unchanged: it already schedules on the clock. */
  private startSynthTrack(track: Track, seekSeconds: number, crossfade: boolean): void {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;

    if (
      crossfade &&
      this.hasActiveAudio &&
      this.crossfadeSeconds > 0 &&
      this.decks[this.activeDeckIndex].synthRunning
    ) {
      const fadeDur = this.crossfadeSeconds;
      const outgoingDeck = this.decks[this.activeDeckIndex];
      const { index, deck } = this.acquireIncomingDeck();
      this.clearFadeTimer(deck);
      this.clearDeck(deck);
      this.clearFadeTimer(outgoingDeck);
      this.activeDeckIndex = index;
      if (deck.gainNode) deck.gainNode.gain.setValueAtTime(1, now);
      if (track.synthPreset) this.startSynthLoop(deck, track.synthPreset, seekSeconds);
      this.runCrossfade(outgoingDeck, deck, fadeDur);

      this.hasActiveAudio = true;
      this.startAgcMonitor();
      return;
    }

    this.stopAllDecks();
    const activeDeck = this.decks[this.activeDeckIndex];
    if (activeDeck.gainNode) {
      activeDeck.gainNode.gain.cancelScheduledValues(now);
      activeDeck.gainNode.gain.setValueAtTime(1.0, now);
    }
    if (track.synthPreset) this.startSynthLoop(activeDeck, track.synthPreset, seekSeconds);
    this.hasActiveAudio = true;
    this.startAgcMonitor();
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
      this.clearDeck(outgoingDeck);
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

  /**
   * Schedules one decoded file on a deck.
   *
   * `when` and `offset` go straight to `start(when, offset)`: the start lands
   * on a sample of the context clock, which is what makes a seam exact and a
   * seek instant (no re-buffer, no element load).
   */
  private startSource(
    deck: DeckSlot,
    track: Track,
    buffer: AudioBuffer,
    offset: number,
    when: number,
    onEnded?: () => void,
    onTimeUpdate?: (time: number, duration: number) => void
  ): void {
    const ctx = this.ensureContext();
    this.stopSource(deck);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    if (deck.gainNode) source.connect(deck.gainNode);

    const token = ++deck.sourceToken;
    deck.source = source;
    deck.buffer = buffer;
    deck.trackId = track.id;
    deck.trackUrl = track.objectUrl ?? null;
    deck.startedAt = when;
    deck.startOffset = offset;
    deck.pausedAt = null;
    deck.onEnded = onEnded ?? null;
    deck.onTimeUpdate = onTimeUpdate ?? null;
    this.stalledTicks = 0;

    // Natural end only: `stopSource` detaches this before stopping, so a pause
    // or a seek can never look like a track that finished.
    source.onended = () => {
      if (deck.sourceToken !== token) return;
      deck.source = null;
      deck.pausedAt = buffer.duration;
      deck.onTimeUpdate?.(buffer.duration, buffer.duration);
      const ended = deck.onEnded;
      deck.onEnded = null;
      ended?.();
    };

    source.start(when, offset);
  }

  /** Stops the running source of a deck, keeping its buffer for a resume. */
  private stopSource(deck: DeckSlot): void {
    const source = deck.source;
    deck.sourceToken += 1;
    deck.source = null;
    deck.onEnded = null;
    if (!source) return;
    source.onended = null;
    try {
      source.stop();
    } catch {
      // A source that was never started has nothing to stop.
    }
    try {
      source.disconnect();
    } catch {
      // Already disconnected.
    }
  }

  /** Full teardown of a deck: source, buffer reference and callbacks. */
  private clearDeck(deck: DeckSlot): void {
    this.stopSource(deck);
    deck.buffer = null;
    deck.trackId = null;
    deck.trackUrl = null;
    deck.onTimeUpdate = null;
    deck.startOffset = 0;
    deck.startedAt = 0;
    deck.pausedAt = null;
    this.stopDeckSynthLoop(deck);
  }

  /**
   * Position of a deck on the context clock. A buffer has no playhead, so it is
   * the offset it started from plus the time the context has played since
   * `startedAt` (clamped at zero for a start scheduled a few ms ahead).
   */
  private deckPosition(deck: DeckSlot): number {
    if (!deck.buffer) return 0;
    if (deck.source && this.ctx) {
      const elapsed = Math.max(0, this.ctx.currentTime - deck.startedAt);
      return Math.min(deck.buffer.duration, deck.startOffset + elapsed);
    }
    return Math.min(deck.buffer.duration, deck.pausedAt ?? deck.startOffset);
  }

  /**
   * Mirrors the context clock into the UI. `timeupdate` used to do this for the
   * media element; a buffer has no events, so the transport reads its own
   * position (and retries arming a seam that had to wait for the source).
   */
  private startPositionTicker(): void {
    if (this.positionTimer !== null) return;
    this.positionTimer = window.setInterval(() => {
      // The ticker is the seam's safety net: it arms the join once the deck is
      // actually running, and commits it as soon as the window is open, so a
      // coalesced timer can delay the decision but never the seam itself.
      const next = this.pendingSeamTrack;
      if (next) {
        if (!this.seam) this.armGaplessJoin();
        else if (!this.seam.committed) this.commitGaplessJoin(next);
      }
      const deck = this.decks[this.activeDeckIndex];
      if (!deck.source || !deck.buffer || !deck.onTimeUpdate) return;
      // A suspended or interrupted context keeps the clock frozen: emitting its
      // last value again would leave the deck printing a time that never moves
      // while the system's media session keeps extrapolating its own. Hand the
      // transport back as paused instead, after two ticks so a resume that is
      // still settling is not mistaken for a stall.
      if (this.ctx && this.ctx.state !== 'running') {
        this.stalledTicks += 1;
        if (this.stalledTicks >= 2) {
          const position = this.deckPosition(deck);
          this.stalledTicks = 0;
          this.pause();
          this.onClockStall?.(position);
        }
        return;
      }
      this.stalledTicks = 0;
      deck.onTimeUpdate(this.deckPosition(deck), deck.buffer.duration);
    }, POSITION_TICK_MS);
  }

  private stopPositionTicker(): void {
    if (this.positionTimer !== null) {
      window.clearInterval(this.positionTimer);
      this.positionTimer = null;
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
    // A rate-change fade waiting on its timer must not resume playback later,
    // and a decode still in flight must not start after a pause.
    this.cancelRateChangeTransition();
    this.startToken += 1;
    // Pausing during a sleep ramp keeps the fade for later; the level comes back.
    this.cancelSleepFade();
    this.cancelGaplessJoin();
    // Stop every background deck (a fading one or a spare) and park the active one
    this.decks.forEach((deck, index) => {
      if (index === this.activeDeckIndex) return;
      this.clearFadeTimer(deck);
      this.clearDeck(deck);
    });

    const activeDeck = this.decks[this.activeDeckIndex];
    this.clearFadeTimer(activeDeck);
    if (activeDeck.source) {
      // A buffer has no element to pause: its position is read off the clock and
      // the source is dropped. Play builds a new one at the same offset.
      activeDeck.pausedAt = this.deckPosition(activeDeck);
      this.stopSource(activeDeck);
    }
    this.stopDeckSynthLoop(activeDeck);
    this.stopPositionTicker();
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
      const token = ++this.startToken;
      const startAt = ctx.currentTime + START_LEAD_SECONDS;
      void this.decodeTrack(track).then((buffer) => {
        if (token !== this.startToken) return;
        if (!buffer) {
          onEnded?.();
          return;
        }
        const offset = Math.max(
          0,
          Math.min(currentTime, Math.max(0, buffer.duration - 0.001))
        );
        if (activeDeck.gainNode) {
          activeDeck.gainNode.gain.setValueAtTime(1.0, this.ensureContext().currentTime);
        }
        this.startSource(activeDeck, track, buffer, offset, startAt, onEnded, onTimeUpdate);
        this.startPositionTicker();
      });
    } else if (track.synthPreset) {
      activeDeck.synthPreset = track.synthPreset;
      this.startSynthLoop(activeDeck, track.synthPreset, currentTime);
    }
    this.hasActiveAudio = true;
    this.startAgcMonitor();
  }

  public seek(track: Track, seconds: number): void {
    // A seek owns the timeline from here: a seam armed for the old position
    // would start the next file in the wrong place. The track is still the one
    // the queue means to leave, so the ticker arms a new seam for the new end.
    this.disarmSeam();
    const activeDeck = this.decks[this.activeDeckIndex];
    const ctx = this.ctx;
    if (!ctx) return;

    if (track.sourceType === 'file' && activeDeck.buffer) {
      const duration = activeDeck.buffer.duration;
      const offset = Math.max(0, Math.min(seconds, Math.max(0, duration - 0.001)));
      if (!activeDeck.source) {
        // Paused: only the position moves; Play starts a source from there.
        activeDeck.pausedAt = offset;
        activeDeck.startOffset = offset;
        return;
      }
      // A buffer has no playhead: seeking replaces the source with one that
      // starts at the requested sample. Nothing is decoded or fetched again.
      const onEnded = activeDeck.onEnded;
      const onTimeUpdate = activeDeck.onTimeUpdate;
      this.startSource(
        activeDeck,
        track,
        activeDeck.buffer,
        offset,
        ctx.currentTime + START_LEAD_SECONDS,
        onEnded ?? undefined,
        onTimeUpdate ?? undefined
      );
      return;
    }

    if (activeDeck.synthPreset) {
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
    if (deck.source !== null) return true;
    return deck.synthRunning;
  }

  /**
   * Returns a deck that can take the incoming track without cutting anything
   * audible. When every other deck is still busy the pool grows by one, which
   * is what keeps a third-track interrupt from silencing a running fade.
   */
  private acquireIncomingDeck(): { index: number; deck: DeckSlot } {
    const idle: { index: number; deck: DeckSlot }[] = [];
    for (let index = 0; index < this.decks.length; index++) {
      if (index === this.activeDeckIndex) continue;
      const deck = this.decks[index];
      if (!this.isDeckBusy(deck)) idle.push({ index, deck });
    }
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
      this.clearDeck(deck);
      deck.gainNode?.disconnect();
      deck.gainNode = null;
      this.decks.splice(index, 1);
      if (index < this.activeDeckIndex) this.activeDeckIndex -= 1;
    }
  }

  private stopAllDecks(): void {
    this.decks.forEach((deck) => {
      this.clearFadeTimer(deck);
      this.clearDeck(deck);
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

  /**
   * Called when the audio graph stops running under a live source (the OS
   * suspended or interrupted the context): the transport has to stop pretending
   * it is playing, because `ctx.currentTime` no longer advances.
   */
  public onClockStall: ((position: number) => void) | null = null;

  /** Consecutive ticks seen with a source scheduled and a context not running. */
  private stalledTicks = 0;

  /** Position of the running deck, for a resync after the app was throttled. */
  public getPosition(): number {
    return this.deckPosition(this.decks[this.activeDeckIndex]);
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
    this.stopPositionTicker();
    this.cancelGaplessJoin();
    this.stopAllDecks();
    this.clearDecodedBuffers();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
