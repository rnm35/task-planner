/*
 * Per-account backoff for wrong passwords. IP rate limits stop one machine hammering the
 * sign-in endpoint; this stops many machines (a botnet) guessing one account's password.
 *
 * The first few mistakes are free (people mistype). From the 5th consecutive failure, the
 * account's sign-in is paused for 1 minute, doubling with each further failure, capped at
 * 15 minutes. A correct password (or a password reset) clears the count.
 *
 * Trade-off: anyone who knows an email address can pause that account's sign-in by failing on
 * purpose. A temporary, capped pause (not a permanent lock) keeps that nuisance small, and
 * password reset still works during it.
 */
export const FREE_ATTEMPTS = 4;
const BASE_SECONDS = 60;
const MAX_SECONDS = 15 * 60;

/** How long to pause sign-in after `failures` consecutive failures (0 = no pause). */
export function backoffSeconds(failures: number): number {
  if (failures <= FREE_ATTEMPTS) return 0;
  return Math.min(BASE_SECONDS * 2 ** (failures - FREE_ATTEMPTS - 1), MAX_SECONDS);
}
