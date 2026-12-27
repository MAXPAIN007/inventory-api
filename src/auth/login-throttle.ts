/** Failed sign-ins that cause a block. */
export const MAX_FAILURES = 5;
/** How long a block lasts. Also how long the last failure is remembered. */
export const BLOCK_MS = 15 * 60 * 1000;
/** Stale counters are looked for at most this often. */
const SWEEP_INTERVAL_MS = 60 * 1000;

interface Entry {
  count: number;
  /** Time of the latest attempt. */
  lastAt: number;
  /** Set when `count` reaches the limit. */
  blockedUntil?: number;
}

export type ThrottleDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export interface LoginThrottle {
  /**
   * Call before any password check. A blocked pair is refused. Otherwise the
   * attempt is counted at once as a failure, so that parallel requests cannot
   * get past the limit while earlier checks are still running. Call `reset`
   * when the sign-in succeeds.
   */
  begin(username: string, address: string): ThrottleDecision;
  /** Clears the count of one pair. */
  reset(username: string, address: string): void;
  /** Number of counters held in memory. */
  size(): number;
}

/**
 * Counts failed sign-ins per normalized username and client address.
 * Counters live in process memory. Expired blocks and old failures are
 * removed, so memory does not grow without limit.
 */
export function createLoginThrottle(clock: () => number): LoginThrottle {
  const entries = new Map<string, Entry>();
  let lastSweep = clock();

  // A NUL byte cannot appear in a valid username, so the pair is unambiguous.
  const keyOf = (username: string, address: string): string => `${username}\0${address}`;

  const isStale = (entry: Entry, now: number): boolean =>
    entry.blockedUntil !== undefined ? now >= entry.blockedUntil : now - entry.lastAt >= BLOCK_MS;

  function sweep(now: number): void {
    if (now - lastSweep < SWEEP_INTERVAL_MS) return;
    lastSweep = now;
    for (const [key, entry] of entries) {
      if (isStale(entry, now)) entries.delete(key);
    }
  }

  return {
    begin(username, address) {
      const now = clock();
      sweep(now);
      const key = keyOf(username, address);
      let entry = entries.get(key);
      if (entry && isStale(entry, now)) {
        entries.delete(key);
        entry = undefined;
      }
      if (entry?.blockedUntil !== undefined) {
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((entry.blockedUntil - now) / 1000)),
        };
      }
      const next: Entry = { count: (entry?.count ?? 0) + 1, lastAt: now };
      if (next.count >= MAX_FAILURES) next.blockedUntil = now + BLOCK_MS;
      entries.set(key, next);
      return { allowed: true };
    },
    reset(username, address) {
      entries.delete(keyOf(username, address));
    },
    size() {
      return entries.size;
    },
  };
}
