/**
 * How much memory a decoded file costs, and which decoded files to drop.
 *
 * An `AudioBuffer` is PCM: every sample is a 32-bit float per channel, for the
 * whole file, for as long as it is cached. That is the price of an exact seam
 * on the audio clock, and it is not small — a four-minute stereo track at
 * 44.1 kHz is ~85 MiB. The transport therefore decodes the current track and
 * the next one, and drops everything else; these functions keep that budget a
 * value that can be tested instead of a few numbers scattered over the engine.
 */
export const PCM_BYTES_PER_SAMPLE = 4;

export interface PcmSizeInput {
  sampleRate: number;
  /** Samples per channel. */
  length: number;
  channels: number;
}

/** Bytes a decoded buffer holds. */
export function pcmBytes({ sampleRate, length, channels }: PcmSizeInput): number {
  // The sample rate does not change the size of a buffer that already exists,
  // but keeping it in the signature makes every call state which rate it means.
  void sampleRate;
  if (!Number.isFinite(length) || !Number.isFinite(channels)) return 0;
  return Math.max(0, Math.floor(length)) * Math.max(0, Math.floor(channels)) * PCM_BYTES_PER_SAMPLE;
}

export interface PcmEstimateInput {
  durationSeconds: number;
  sampleRate: number;
  channels: number;
}

/** Bytes a file of `durationSeconds` will cost once decoded at `sampleRate`. */
export function estimatePcmBytes({
  durationSeconds,
  sampleRate,
  channels,
}: PcmEstimateInput): number {
  if (!Number.isFinite(durationSeconds) || !Number.isFinite(sampleRate)) return 0;
  if (!Number.isFinite(channels)) return 0;
  return Math.max(0, Math.floor(Math.max(0, durationSeconds) * Math.max(0, sampleRate))) *
    Math.max(0, Math.floor(channels)) *
    PCM_BYTES_PER_SAMPLE;
}

export interface DecodedBufferEntry {
  url: string;
  bytes: number;
  /** Monotonic stamp (the engine uses `Date.now()`); oldest is dropped first. */
  lastUsed: number;
}

export interface DecodedBufferBudget {
  maxBytes: number;
  maxEntries: number;
  /** Urls in use (the playing track, the seam): never evicted. */
  keep?: ReadonlySet<string>;
}

/**
 * Urls to drop, oldest use first, until the cache fits both caps.
 *
 * The urls in `keep` are paid for regardless of the budget: dropping the buffer
 * that is sounding would stop the deck, so the caller is expected to keep the
 * live set small (current track plus the one being joined).
 */
export function buffersToEvict(
  entries: readonly DecodedBufferEntry[],
  { maxBytes, maxEntries, keep }: DecodedBufferBudget
): string[] {
  let bytes = entries.reduce((sum, entry) => sum + Math.max(0, entry.bytes), 0);
  let count = entries.length;
  const victims: string[] = [];

  const droppable = entries
    .filter((entry) => !keep?.has(entry.url))
    .sort((a, b) => a.lastUsed - b.lastUsed);

  for (const entry of droppable) {
    if (bytes <= maxBytes && count <= maxEntries) break;
    victims.push(entry.url);
    bytes -= Math.max(0, entry.bytes);
    count -= 1;
  }
  return victims;
}
