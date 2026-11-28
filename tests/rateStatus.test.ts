import { describe, expect, it } from 'vitest';
import { describePlaybackRate } from '../src/utils/rateStatus';

describe('describePlaybackRate', () => {
  it('names a file played at its own rate as native', () => {
    const rate = describePlaybackRate({ sourceType: 'file', sourceSampleRate: 96000 }, 96000, 96000);
    expect(rate.status).toBe('NATIVE');
    expect(rate.tag).toBe('NATIVE 96kHz');
  });

  it('reports the refused request with both rates', () => {
    const rate = describePlaybackRate({ sourceType: 'file', sourceSampleRate: 96000 }, 48000, 96000);
    expect(rate.status).toBe('RESAMPLED');
    expect(rate.tag).toBe('RESAMP 96kHz→48kHz');
  });

  it('names the file rate when the graph settled on another one without a refusal', () => {
    // 44.1k file in a graph already running at 48k: the request was 48k, so
    // quoting the request would print "48→48" and say nothing.
    const rate = describePlaybackRate({ sourceType: 'file', sourceSampleRate: 44100 }, 48000, 48000);
    expect(rate.status).toBe('RESAMPLED');
    expect(rate.tag).toBe('RESAMP 44kHz→48kHz');
    expect(rate.title).toContain('44kHz');
    expect(rate.title).toContain('48kHz');
  });

  it('never claims a file rate for a synthesised track', () => {
    const rate = describePlaybackRate({ sourceType: 'synth' }, 48000, null);
    expect(rate.status).toBe('SYNTH');
    expect(rate.tag).toBe('SYNTH 48kHz');
  });

  it('falls back to the graph rate when the header was unreadable', () => {
    const rate = describePlaybackRate({ sourceType: 'file' }, 44100, null);
    expect(rate.status).toBe('UNKNOWN');
    expect(rate.tag).toBe('ENGINE 44kHz');
  });
});
