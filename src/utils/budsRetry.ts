/**
 * The rhythm of the silent bud reconnect.
 *
 * The buds that leave their case after launch are the common case, so the hook
 * tries on its own. With the buds off, though, every attempt is a socket that
 * fails; a fixed minute turns a morning of them into 60 wakeups for nothing.
 * The wait therefore doubles per miss and stops growing at five minutes: a pair
 * that comes out of the case late still shows up while the deck is open, and a
 * pair that is simply off costs twelve sockets an hour.
 */
export const BUDS_RETRY_BASE_MS = 10_000;
export const BUDS_RETRY_MAX_MS = 5 * 60_000;

/**
 * Wait after the socket ends on its own: the buds went in the case or walked
 * out of range, and the pair is usually back within seconds. The long backoff
 * stays for buds that are simply off.
 *
 * Not instant: the native side notes that a pair needs a few seconds after a
 * closed session before it answers the next one, so an attempt at once would
 * burn a round and fail.
 */
export const BUDS_RECONNECT_MS = 4_000;

/**
 * Wait before the next silent attempt, given how many have failed in a row.
 *
 * The first miss retries after ten seconds (a case that just opened should
 * connect quickly), then 20, 40, 80 seconds, and five minutes from there.
 * `0` failures is the same as the first miss: nothing has been tried yet.
 */
export function budsRetryDelay(failures: number): number {
  if (!Number.isFinite(failures) || failures < 1) return BUDS_RETRY_BASE_MS;
  const step = BUDS_RETRY_BASE_MS * 2 ** (Math.floor(failures) - 1);
  return Math.min(step, BUDS_RETRY_MAX_MS);
}
