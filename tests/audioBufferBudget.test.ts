import { describe, expect, it } from 'vitest';
import {
  buffersToEvict,
  estimatePcmBytes,
  pcmBytes,
} from '../src/utils/audioBufferBudget';

const MiB = 1024 * 1024;

describe('pcmBytes', () => {
  it('counts four bytes per sample per channel', () => {
    // One second of 48 kHz stereo.
    expect(pcmBytes({ sampleRate: 48000, length: 48000, channels: 2 })).toBe(48000 * 2 * 4);
  });

  it('is the same size for mono at half the cost', () => {
    expect(pcmBytes({ sampleRate: 44100, length: 44100, channels: 1 })).toBe(44100 * 4);
  });

  it('returns zero for a buffer that does not exist', () => {
    expect(pcmBytes({ sampleRate: 44100, length: 0, channels: 2 })).toBe(0);
    expect(pcmBytes({ sampleRate: 44100, length: Number.NaN, channels: 2 })).toBe(0);
    expect(pcmBytes({ sampleRate: 44100, length: 100, channels: -1 })).toBe(0);
  });
});

describe('estimatePcmBytes', () => {
  it('prices a four-minute CD-quality file at ~81 MiB', () => {
    const bytes = estimatePcmBytes({ durationSeconds: 240, sampleRate: 44100, channels: 2 });

    expect(bytes).toBe(240 * 44100 * 2 * 4);
    expect(bytes / MiB).toBeCloseTo(80.75, 1);
  });

  it('doubles with the sample rate, which is why 96 kHz files are expensive', () => {
    const cd = estimatePcmBytes({ durationSeconds: 240, sampleRate: 48000, channels: 2 });
    const hiRes = estimatePcmBytes({ durationSeconds: 240, sampleRate: 96000, channels: 2 });

    expect(hiRes).toBe(cd * 2);
  });

  it('returns zero for a duration the library could not read', () => {
    expect(
      estimatePcmBytes({ durationSeconds: Number.NaN, sampleRate: 44100, channels: 2 })
    ).toBe(0);
    expect(estimatePcmBytes({ durationSeconds: -10, sampleRate: 44100, channels: 2 })).toBe(0);
  });
});

describe('buffersToEvict', () => {
  const entry = (url: string, bytes: number, lastUsed: number) => ({ url, bytes, lastUsed });

  it('keeps everything that fits', () => {
    expect(
      buffersToEvict([entry('a', 10, 1), entry('b', 10, 2)], { maxBytes: 100, maxEntries: 3 })
    ).toEqual([]);
  });

  it('drops the oldest use first until the byte budget fits', () => {
    const entries = [entry('a', 40, 3), entry('b', 40, 1), entry('c', 40, 2)];

    // 120 bytes: one drop is enough for 85, two are needed for 45.
    expect(buffersToEvict(entries, { maxBytes: 85, maxEntries: 3 })).toEqual(['b']);
    expect(buffersToEvict(entries, { maxBytes: 45, maxEntries: 3 })).toEqual(['b', 'c']);
  });

  it('also enforces a maximum number of decoded files', () => {
    const entries = [entry('a', 1, 3), entry('b', 1, 1), entry('c', 1, 2)];

    expect(buffersToEvict(entries, { maxBytes: 1_000, maxEntries: 2 })).toEqual(['b']);
  });

  it('never drops a buffer that is in use', () => {
    const entries = [entry('a', 60, 1), entry('b', 60, 2)];

    // Without the keep set the oldest goes; with it, the budget is overrun.
    expect(buffersToEvict(entries, { maxBytes: 70, maxEntries: 1 })).toEqual(['a']);
    expect(
      buffersToEvict(entries, { maxBytes: 70, maxEntries: 1, keep: new Set(['a']) })
    ).toEqual(['b']);
    expect(
      buffersToEvict(entries, { maxBytes: 70, maxEntries: 1, keep: new Set(['a', 'b']) })
    ).toEqual([]);
  });

  it('does not mutate the entries it was given', () => {
    const entries = [entry('a', 60, 2), entry('b', 60, 1)];
    buffersToEvict(entries, { maxBytes: 10, maxEntries: 1 });

    expect(entries.map((e) => e.url)).toEqual(['a', 'b']);
  });
});
