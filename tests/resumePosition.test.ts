// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  loadInitialCurrentTime,
  readResumePosition,
  writeResumePosition,
} from '../src/hooks/usePlaybackQueue';

const CURRENT_TRACK_KEY = 'monolith-current-track-v1';
const RESUME_KEY = 'monolith-resume-position-v1';

describe('resume position', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('round-trips the playhead of the current track', () => {
    writeResumePosition('trk-03', 61.24, 196);
    expect(readResumePosition('trk-03', 196)).toBeCloseTo(61.2, 5);
  });

  it('ignores a playhead stored for another track', () => {
    writeResumePosition('trk-02', 42, 196);
    expect(readResumePosition('trk-03', 196)).toBe(0);
  });

  it('restarts instead of resuming within three seconds of the end', () => {
    writeResumePosition('trk-03', 194.5, 196);
    expect(localStorage.getItem(RESUME_KEY)).toContain('"position":0');
    expect(readResumePosition('trk-03', 196)).toBe(0);
  });

  it('ignores corrupt payloads', () => {
    localStorage.setItem(RESUME_KEY, 'no-json');
    expect(readResumePosition('trk-03', 196)).toBe(0);
    localStorage.setItem(RESUME_KEY, JSON.stringify({ id: 'trk-03', position: 'x' }));
    expect(readResumePosition('trk-03', 196)).toBe(0);
  });

  it('restores the playhead of the stored bundled track on a cold start', () => {
    localStorage.setItem(CURRENT_TRACK_KEY, 'trk-03');
    writeResumePosition('trk-03', 60, 196);
    expect(loadInitialCurrentTime()).toBe(60);
  });

  it('keeps the stored playhead of a library track until the library re-checks it', () => {
    localStorage.setItem(CURRENT_TRACK_KEY, 'local-123');
    localStorage.setItem(RESUME_KEY, JSON.stringify({ id: 'local-123', position: 90 }));
    expect(loadInitialCurrentTime()).toBe(90);
  });

  it('starts at zero when no track was stored', () => {
    expect(loadInitialCurrentTime()).toBe(0);
  });
});
