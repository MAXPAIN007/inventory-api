import type { Db } from "../db/client.js";
import { deleteExpiredSessions } from "./sessions.js";

/**
 * How often expired Sessions are deleted while the server runs. A Session
 * lasts 7 days and an expired one is already refused by `authenticate`, so the
 * cleanup only keeps the table small. Once an hour is often enough, and each run
 * is one short statement.
 */
export const SESSION_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

export interface SessionCleanup {
  /** Stops the timer. Safe to call more than once. */
  stop(): void;
}

/**
 * Deletes the Sessions that have expired, once per interval. It does not run at
 * start: `openServerDb` already does that. It deletes only rows whose
 * `expires_at` is not after the current time, so an active Session is never
 * touched. A failed run is reported by its message only and the next run tries
 * again. The timer does not keep the process alive; call `stop()` at shutdown,
 * before the database is closed.
 */
export function startSessionCleanup(
  db: Db,
  clock: () => number,
  intervalMs: number = SESSION_CLEANUP_INTERVAL_MS,
): SessionCleanup {
  const timer = setInterval(() => {
    try {
      deleteExpiredSessions(db, clock());
    } catch (err) {
      // The message only: no stack trace, and nothing else leaves the process.
      console.error("session cleanup failed:", err instanceof Error ? err.message : "unknown error");
    }
  }, intervalMs);
  timer.unref();
  return {
    stop() {
      clearInterval(timer);
    },
  };
}
