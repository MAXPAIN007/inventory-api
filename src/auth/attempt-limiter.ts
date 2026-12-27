export type Decision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export interface LimiterOptions {
  /** Attempts that cause a block. The attempt that reaches it is still processed. */
  maxFailures: number;
  /** How long a block lasts. Also how long the last attempt is remembered. */
  blockMs: number;
  /** Most counters held in memory. */
  maxEntries: number;
}

export interface AttemptLimiter {
  /**
   * Call before the work that can fail. A blocked key is refused. Otherwise the
   * attempt is counted at once as a failure, so that parallel requests cannot
   * get past the limit while earlier checks are still running.
   */
  begin(key: string): Decision;
  /** Forgets one key. Call it when the work succeeds. */
  reset(key: string): void;
  /** Takes back one counted attempt, and lifts the block if it falls below the limit. */
  refund(key: string): void;
  /** Number of counters held in memory. */
  size(): number;
}

interface Entry {
  count: number;
  /** Time of the latest attempt. */
  lastAt: number;
  /** Set when `count` reaches the limit. */
  blockedUntil?: number;
}

/** Stale counters are looked for at most this often. */
const SWEEP_INTERVAL_MS = 60 * 1000;

/**
 * Counts failed attempts per key, in process memory.
 *
 * Memory is bounded by `maxEntries`. When the table is full, the oldest counter
 * that is not blocked is dropped to make room, so a flood of new keys cannot
 * push a block out of the table. If every counter is blocked, a new key is
 * refused: the limiter fails closed and never forgets a block early.
 */
export function createAttemptLimiter(
  clock: () => number,
  options: LimiterOptions,
): AttemptLimiter {
  // Map keeps insertion order. A key is re-inserted on each attempt, so the
  // first entries are the least recently used.
  const entries = new Map<string, Entry>();
  let lastSweep = clock();

  const isBlocked = (entry: Entry, now: number): boolean =>
    entry.blockedUntil !== undefined && now < entry.blockedUntil;

  const isStale = (entry: Entry, now: number): boolean =>
    entry.blockedUntil !== undefined
      ? now >= entry.blockedUntil
      : now - entry.lastAt >= options.blockMs;

  function sweep(now: number): void {
    if (now - lastSweep < SWEEP_INTERVAL_MS) return;
    lastSweep = now;
    for (const [key, entry] of entries) {
      if (isStale(entry, now)) entries.delete(key);
    }
  }

  const retryAfter = (until: number, now: number): number =>
    Math.max(1, Math.ceil((until - now) / 1000));

  /** Drops the oldest counter that is not blocked. False when there is none. */
  function evictOne(now: number): boolean {
    for (const [key, entry] of entries) {
      if (!isBlocked(entry, now)) {
        entries.delete(key);
        return true;
      }
    }
    return false;
  }

  return {
    begin(key) {
      const now = clock();
      sweep(now);
      let entry = entries.get(key);
      if (entry && isStale(entry, now)) {
        entries.delete(key);
        entry = undefined;
      }
      if (entry?.blockedUntil !== undefined) {
        return { allowed: false, retryAfterSeconds: retryAfter(entry.blockedUntil, now) };
      }
      if (!entry && entries.size >= options.maxEntries && !evictOne(now)) {
        // Every counter is blocked: refuse until the first block ends.
        const first = Math.min(...[...entries.values()].map((e) => e.blockedUntil ?? now));
        return { allowed: false, retryAfterSeconds: retryAfter(first, now) };
      }
      const next: Entry = { count: (entry?.count ?? 0) + 1, lastAt: now };
      if (next.count >= options.maxFailures) next.blockedUntil = now + options.blockMs;
      entries.delete(key);
      entries.set(key, next);
      return { allowed: true };
    },
    reset(key) {
      entries.delete(key);
    },
    refund(key) {
      const entry = entries.get(key);
      if (!entry) return;
      entry.count -= 1;
      if (entry.count <= 0) {
        entries.delete(key);
        return;
      }
      if (entry.count < options.maxFailures) delete entry.blockedUntil;
    },
    size() {
      return entries.size;
    },
  };
}
