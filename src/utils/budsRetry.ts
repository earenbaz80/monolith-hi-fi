/**
 * The rhythm of the silent bud reconnect.
 *
 * The buds that leave their case after launch are the common case, so the hook
 * tries on its own. With the buds off, though, every attempt is a socket that
 * fails; a fixed minute turns a morning of them into 60 wakeups for nothing.
 * The wait therefore doubles per miss and stops growing at a quarter of an hour,
 * which still recovers a pair that comes back while the deck is open.
 */
export const BUDS_RETRY_BASE_MS = 60_000;
export const BUDS_RETRY_MAX_MS = 15 * 60_000;

/**
 * Wait before the next silent attempt, given how many have failed in a row.
 *
 * The first miss still retries after a minute (a case that just opened should
 * connect quickly), then 2, 4, 8 minutes, and a quarter of an hour from there.
 * `0` failures is the same as the first miss: nothing has been tried yet.
 */
export function budsRetryDelay(failures: number): number {
  if (!Number.isFinite(failures) || failures < 1) return BUDS_RETRY_BASE_MS;
  const step = BUDS_RETRY_BASE_MS * 2 ** (Math.floor(failures) - 1);
  return Math.min(step, BUDS_RETRY_MAX_MS);
}
