export interface LoudnessAnalysis {
  loudnessLufs: number;
  peakDb: number;
  /** Real sample rate of the decoded file (not the device output rate). */
  sampleRate: number;
}

export const TARGET_LUFS = -14.0;
export const MAX_AUTO_GAIN_BOOST_DB = 9.0;
export const MAX_AUTO_GAIN_CUT_DB = -12.0;

export function computeAutoGainTrimDb(
  loudnessLufs?: number,
  peakDb = -1.0,
  targetLufs = TARGET_LUFS
): number {
  if (loudnessLufs === undefined || !Number.isFinite(loudnessLufs)) {
    return 0;
  }
  const rawDelta = targetLufs - loudnessLufs;
  // Boost is limited by the headroom left below -0.8 dBFS: when the track is
  // already peaking there is no headroom, so the boost must be zero.
  const headroomCap = Math.max(0, -0.8 - peakDb);
  const maxAllowed = Math.min(MAX_AUTO_GAIN_BOOST_DB, headroomCap);
  return Math.max(MAX_AUTO_GAIN_CUT_DB, Math.min(maxAllowed, rawDelta));
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Measures perceived loudness (approximate ITU-R BS.1770 / EBU R128 LUFS)
 * on a representative window of an imported audio file using K-weighting filters.
 */
export async function measureAudioFileLoudness(
  file: File,
  /** Native rate of the file when known: decoding at it avoids resampling. */
  nativeSampleRate?: number
): Promise<LoudnessAnalysis | null> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  let decodeCtx: AudioContext | null = null;
  try {
    const arrayBuffer = await file.arrayBuffer();
    const decodeNatively =
      typeof nativeSampleRate === 'number' && nativeSampleRate >= 8000 && nativeSampleRate <= 192000;
    decodeCtx = decodeNatively ? new AudioCtx({ sampleRate: nativeSampleRate }) : new AudioCtx();
    const decoded = await decodeCtx.decodeAudioData(arrayBuffer);

    const channels = Math.min(2, decoded.numberOfChannels);
    const sampleRate = decoded.sampleRate;
    const totalSamples = decoded.length;
    if (channels === 0 || totalSamples === 0) return null;

    // Sample up to 45 seconds centered around the middle/body of the track for speed
    const maxWindowSamples = Math.min(totalSamples, Math.floor(sampleRate * 45));
    const startOffset =
      totalSamples > maxWindowSamples
        ? Math.floor((totalSamples - maxWindowSamples) * 0.25)
        : 0;

    // Measure sample peak in the window
    let maxAbs = 0;
    for (let ch = 0; ch < channels; ch++) {
      const data = decoded.getChannelData(ch);
      for (let i = startOffset; i < startOffset + maxWindowSamples; i++) {
        const abs = Math.abs(data[i]);
        if (abs > maxAbs) maxAbs = abs;
      }
    }
    const peakDb = maxAbs > 1e-6 ? 20 * Math.log10(maxAbs) : -72;

    // Run K-weighting pre-filters via OfflineAudioContext
    const offline = new OfflineAudioContext(channels, maxWindowSamples, sampleRate);
    const sliceBuffer = offline.createBuffer(channels, maxWindowSamples, sampleRate);
    for (let ch = 0; ch < channels; ch++) {
      const src = decoded.getChannelData(ch);
      const dst = sliceBuffer.getChannelData(ch);
      dst.set(src.subarray(startOffset, startOffset + maxWindowSamples));
    }

    const source = offline.createBufferSource();
    source.buffer = sliceBuffer;

    // Stage 1: Acoustic head-effect high-shelf (+4 dB @ 1682 Hz)
    const highShelf = offline.createBiquadFilter();
    highShelf.type = 'highshelf';
    highShelf.frequency.value = 1681.97;
    highShelf.Q.value = 0.707;
    highShelf.gain.value = 4.0;

    // Stage 2: RLB high-pass weighting (~38 Hz)
    const highPass = offline.createBiquadFilter();
    highPass.type = 'highpass';
    highPass.frequency.value = 38.13;
    highPass.Q.value = 0.5003;

    source.connect(highShelf);
    highShelf.connect(highPass);
    highPass.connect(offline.destination);
    source.start(0);

    const weighted = await offline.startRendering();

    // 400ms gated loudness blocks (75% overlap -> 100ms hop)
    const blockLen = Math.max(1, Math.floor(sampleRate * 0.4));
    const hopLen = Math.max(1, Math.floor(sampleRate * 0.1));
    const blockLoudnesses: { lufs: number; power: number }[] = [];

    for (let pos = 0; pos + blockLen <= weighted.length; pos += hopLen) {
      let channelPowerSum = 0;
      for (let ch = 0; ch < channels; ch++) {
        const chData = weighted.getChannelData(ch);
        let sumSq = 0;
        for (let i = pos; i < pos + blockLen; i++) {
          const s = chData[i];
          sumSq += s * s;
        }
        channelPowerSum += sumSq / blockLen;
      }
      const lufs = channelPowerSum > 1e-10 ? -0.691 + 10 * Math.log10(channelPowerSum) : -90;
      if (lufs > -70) {
        blockLoudnesses.push({ lufs, power: channelPowerSum });
      }
    }

    if (blockLoudnesses.length === 0) {
      return { loudnessLufs: -36, peakDb, sampleRate };
    }

    const absAvgPower =
      blockLoudnesses.reduce((acc, b) => acc + b.power, 0) / blockLoudnesses.length;
    const absGateLufs = -0.691 + 10 * Math.log10(absAvgPower);
    const relativeThreshold = absGateLufs - 10;

    const gated = blockLoudnesses.filter((b) => b.lufs >= relativeThreshold);
    const finalBlocks = gated.length > 0 ? gated : blockLoudnesses;
    const integratedPower =
      finalBlocks.reduce((acc, b) => acc + b.power, 0) / finalBlocks.length;
    const loudnessLufs =
      integratedPower > 1e-10 ? -0.691 + 10 * Math.log10(integratedPower) : -36;

    return {
      loudnessLufs: Math.max(-42, Math.min(-3, Number(loudnessLufs.toFixed(1)))),
      peakDb: Number(peakDb.toFixed(1)),
      sampleRate,
    };
  } catch {
    return null;
  } finally {
    if (decodeCtx) {
      void decodeCtx.close().catch(() => {});
    }
  }
}
