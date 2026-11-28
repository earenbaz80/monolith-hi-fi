import { describe, expect, it } from 'vitest';
import { createEqualPowerFadeOutCurve } from '../src/audio/hifiEngine';
import type { Track } from '../src/types/audio';
import {
  formatSleepRemaining,
  leavesAlbum,
  shouldStartSleepFade,
  sleepFadeGain,
  SLEEP_FADE_MS,
  sleepStopsBeforeAdvance,
  sleepTimerDeadline,
  sleepTimerMinutes,
  sleepTimerRemainingMs,
} from '../src/utils/sleepTimer';

function track(overrides: Partial<Track> = {}): Track {
  return {
    id: 't1',
    indexLabel: '01',
    title: 'Signal Orange',
    artist: 'Monolith Unit',
    album: 'Hardware Test',
    duration: 184,
    format: 'FLAC',
    sampleRate: '48kHz',
    bitDepth: '24-bit',
    genre: 'Ambient Techno',
    notes: '',
    sourceType: 'file',
    ...overrides,
  };
}

const START = 1_700_000_000_000;

describe('sleepTimerMinutes', () => {
  it('reads the minutes out of the timed choices only', () => {
    expect(sleepTimerMinutes('15')).toBe(15);
    expect(sleepTimerMinutes('30')).toBe(30);
    expect(sleepTimerMinutes('60')).toBe(60);
    expect(sleepTimerMinutes('off')).toBeNull();
    expect(sleepTimerMinutes('track')).toBeNull();
    expect(sleepTimerMinutes('album')).toBeNull();
  });
});

describe('sleepTimerDeadline', () => {
  it('adds the minutes to the moment the timer was set', () => {
    expect(sleepTimerDeadline('15', START)).toBe(START + 15 * 60_000);
    expect(sleepTimerDeadline('60', START)).toBe(START + 60 * 60_000);
  });

  it('has no deadline for the end modes', () => {
    expect(sleepTimerDeadline('track', START)).toBeNull();
    expect(sleepTimerDeadline('album', START)).toBeNull();
    expect(sleepTimerDeadline('off', START)).toBeNull();
  });
});

describe('sleepTimerRemainingMs', () => {
  it('counts down a timed choice', () => {
    expect(sleepTimerRemainingMs('30', START, START)).toBe(30 * 60_000);
    expect(sleepTimerRemainingMs('30', START, START + 10 * 60_000)).toBe(20 * 60_000);
  });

  it('never goes below zero', () => {
    expect(sleepTimerRemainingMs('15', START, START + 20 * 60_000)).toBe(0);
  });

  it('is null when there is no clock to show', () => {
    expect(sleepTimerRemainingMs('off', START, START)).toBeNull();
    expect(sleepTimerRemainingMs('track', START, START)).toBeNull();
  });
});

describe('shouldStartSleepFade', () => {
  it('stays quiet until the last seconds of the timer', () => {
    expect(shouldStartSleepFade('15', START, START + 14 * 60_000)).toBe(false);
    expect(shouldStartSleepFade('15', START, START + 15 * 60_000 - SLEEP_FADE_MS - 1)).toBe(false);
  });

  it('opens on the ramp window and stays open past the deadline', () => {
    expect(shouldStartSleepFade('15', START, START + 15 * 60_000 - SLEEP_FADE_MS)).toBe(true);
    expect(shouldStartSleepFade('15', START, START + 15 * 60_000 + 5_000)).toBe(true);
  });

  it('never starts a fade for the end modes', () => {
    expect(shouldStartSleepFade('track', START, START + 60 * 60_000)).toBe(false);
    expect(shouldStartSleepFade('album', START, START + 60 * 60_000)).toBe(false);
    expect(shouldStartSleepFade('off', START, START + 60 * 60_000)).toBe(false);
  });
});

describe('sleepFadeGain', () => {
  it('starts at full level and lands on silence', () => {
    expect(sleepFadeGain(0)).toBeCloseTo(1, 6);
    expect(sleepFadeGain(SLEEP_FADE_MS)).toBeCloseTo(0, 6);
  });

  it('follows the engine fade-out curve sample by sample', () => {
    const curve = createEqualPowerFadeOutCurve(1);
    const steps = curve.length;

    for (let i = 0; i < steps; i++) {
      const elapsed = (i / (steps - 1)) * SLEEP_FADE_MS;
      expect(sleepFadeGain(elapsed)).toBeCloseTo(curve[i], 6);
    }
  });

  it('clamps outside the ramp instead of going negative or over unity', () => {
    expect(sleepFadeGain(-500)).toBe(1);
    expect(sleepFadeGain(SLEEP_FADE_MS * 3)).toBe(0);
    expect(sleepFadeGain(100, 0)).toBe(0);
  });
});

describe('leavesAlbum', () => {
  it('stays inside the record while album and artist match', () => {
    expect(leavesAlbum(track(), track({ id: 't2' }))).toBe(false);
  });

  it('leaves on a different album, another artist or the end of the queue', () => {
    expect(leavesAlbum(track(), track({ id: 't2', album: 'Other' }))).toBe(true);
    expect(leavesAlbum(track(), track({ id: 't2', artist: 'Other' }))).toBe(true);
    expect(leavesAlbum(track(), null)).toBe(true);
  });
});

describe('sleepStopsBeforeAdvance', () => {
  const current = track();
  const sameAlbum = track({ id: 't2' });
  const nextAlbum = track({ id: 't3', album: 'Other' });

  it('stops at every track end in track mode', () => {
    expect(sleepStopsBeforeAdvance('track', current, sameAlbum)).toBe(true);
    expect(sleepStopsBeforeAdvance('track', current, null)).toBe(true);
  });

  it('stops at the album edge in album mode', () => {
    expect(sleepStopsBeforeAdvance('album', current, sameAlbum)).toBe(false);
    expect(sleepStopsBeforeAdvance('album', current, nextAlbum)).toBe(true);
    expect(sleepStopsBeforeAdvance('album', current, null)).toBe(true);
  });

  it('never blocks the advance for the timed modes', () => {
    expect(sleepStopsBeforeAdvance('15', current, nextAlbum)).toBe(false);
    expect(sleepStopsBeforeAdvance('off', current, nextAlbum)).toBe(false);
  });
});

describe('formatSleepRemaining', () => {
  it('prints minutes and two-digit seconds', () => {
    expect(formatSleepRemaining(15 * 60_000)).toBe('15:00');
    expect(formatSleepRemaining(59_000)).toBe('0:59');
    expect(formatSleepRemaining(7_000)).toBe('0:07');
  });

  it('rounds up so a visible countdown never shows 0:00 while time is left', () => {
    expect(formatSleepRemaining(400)).toBe('0:01');
    expect(formatSleepRemaining(0)).toBe('0:00');
    expect(formatSleepRemaining(-2_000)).toBe('0:00');
  });
});
