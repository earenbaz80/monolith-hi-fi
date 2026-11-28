import type { Track } from '../types/audio';

/**
 * Sleep timer choices. The minute modes stop the night at a deadline; the two
 * end modes wait for the music itself, so the last thing heard is a whole song
 * (or a whole record) instead of the middle of one.
 */
export type SleepTimerChoice = 'off' | '15' | '30' | '60' | 'track' | 'album';

export const SLEEP_TIMER_CHOICES: SleepTimerChoice[] = ['off', '15', '30', '60', 'track', 'album'];

/**
 * The ramp the timer gives itself. Long enough that the stop is heard as a
 * fade, short enough that "15 minutes" still means minutes and not a quarter
 * of an hour plus a tail.
 */
export const SLEEP_FADE_SECONDS = 8;
export const SLEEP_FADE_MS = SLEEP_FADE_SECONDS * 1000;

const MINUTE_MS = 60_000;

/** Minutes a timed choice asks for, or null for 'off' and the end modes. */
export function sleepTimerMinutes(choice: SleepTimerChoice): number | null {
  if (choice === 'off' || choice === 'track' || choice === 'album') return null;
  return Number(choice);
}

/** Absolute time the timer runs out, or null when the choice has no deadline. */
export function sleepTimerDeadline(choice: SleepTimerChoice, startedAt: number): number | null {
  const minutes = sleepTimerMinutes(choice);
  return minutes === null ? null : startedAt + minutes * MINUTE_MS;
}

/** Milliseconds left on a timed choice, never negative. */
export function sleepTimerRemainingMs(
  choice: SleepTimerChoice,
  startedAt: number,
  now: number
): number | null {
  const deadline = sleepTimerDeadline(choice, startedAt);
  return deadline === null ? null : Math.max(0, deadline - now);
}

/**
 * True once the timer is inside its ramp window. The caller fires the fade on
 * the first true it sees and remembers that it did: the window stays open for
 * several ticks, and a second ramp would restart the fade from silence.
 */
export function shouldStartSleepFade(
  choice: SleepTimerChoice,
  startedAt: number,
  now: number,
  fadeMs: number = SLEEP_FADE_MS
): boolean {
  const remaining = sleepTimerRemainingMs(choice, startedAt, now);
  return remaining !== null && remaining <= fadeMs;
}

/**
 * Equal-power level along the sleep ramp: 1 at the start, 0 at the end. Same
 * shape and same trigonometry as `createEqualPowerFadeOutCurve` in the engine,
 * so a value here predicts what the master gain will actually do.
 */
export function sleepFadeGain(elapsedMs: number, fadeMs: number = SLEEP_FADE_MS): number {
  if (fadeMs <= 0) return 0;
  const t = Math.min(1, Math.max(0, elapsedMs / fadeMs));
  // cos(π/2) is 6e-17, not 0: the ends are snapped so a landed ramp is silence.
  if (t === 0) return 1;
  if (t === 1) return 0;
  return Math.cos((t * Math.PI) / 2);
}

/** A different album or a different artist is a different record. */
export function leavesAlbum(current: Track, next: Track | null): boolean {
  if (!next) return true;
  return next.album !== current.album || next.artist !== current.artist;
}

/**
 * Whether the automatic advance that follows this track must be turned into a
 * stop. 'track' always stops; 'album' only when the queue would leave the
 * record; the timed modes and 'off' never do.
 */
export function sleepStopsBeforeAdvance(
  choice: SleepTimerChoice,
  current: Track,
  next: Track | null
): boolean {
  if (choice === 'track') return true;
  if (choice === 'album') return leavesAlbum(current, next);
  return false;
}

/** '14:59', '0:07' — minutes are not padded, seconds always are. */
export function formatSleepRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
