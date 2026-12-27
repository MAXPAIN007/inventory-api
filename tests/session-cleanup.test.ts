import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_CLEANUP_INTERVAL_MS,
  startSessionCleanup,
} from "../src/auth/session-cleanup.js";
import { sessions } from "../src/db/schema.js";
import { createClock, hashToken, insertAccount, insertSession, NOW } from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const db = createTestDb();
  const clock = createClock();
  const userId = insertAccount(db);
  const remaining = () => db.select().from(sessions).all().length;
  return { db, clock, userId, remaining };
}

describe("expired Session cleanup", () => {
  it("runs once per interval, not at start", () => {
    const { db, clock, userId, remaining } = setup();
    insertSession(db, userId, { createdAt: NOW - 8 * DAY, expiresAt: NOW - DAY });
    const cleanup = startSessionCleanup(db, clock);

    expect(remaining()).toBe(1); // the purge at start belongs to openServerDb
    vi.advanceTimersByTime(SESSION_CLEANUP_INTERVAL_MS - 1);
    expect(remaining()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(remaining()).toBe(0);
    cleanup.stop();
  });

  it("deletes the expired Sessions and keeps the active ones", () => {
    const { db, clock, userId } = setup();
    insertSession(db, userId, { createdAt: NOW - 8 * DAY, expiresAt: NOW - DAY });
    insertSession(db, userId, { createdAt: NOW - 8 * DAY, expiresAt: NOW }); // ends exactly now
    const active = insertSession(db, userId, { createdAt: NOW, expiresAt: NOW + 1 });
    const later = insertSession(db, userId, { createdAt: NOW, expiresAt: NOW + 7 * DAY });
    const cleanup = startSessionCleanup(db, clock);

    vi.advanceTimersByTime(SESSION_CLEANUP_INTERVAL_MS);

    const left = db.select({ tokenHash: sessions.tokenHash }).from(sessions).all();
    expect(left.map((r) => r.tokenHash).sort()).toEqual(
      [hashToken(active), hashToken(later)].sort(),
    );
    cleanup.stop();
  });

  it("uses the clock of the application to decide what has expired", () => {
    const { db, clock, userId, remaining } = setup();
    insertSession(db, userId, { createdAt: NOW, expiresAt: NOW + 2 * SESSION_CLEANUP_INTERVAL_MS });
    const cleanup = startSessionCleanup(db, clock);

    vi.advanceTimersByTime(SESSION_CLEANUP_INTERVAL_MS);
    expect(remaining()).toBe(1);
    clock.now = NOW + 2 * SESSION_CLEANUP_INTERVAL_MS;
    vi.advanceTimersByTime(SESSION_CLEANUP_INTERVAL_MS);
    expect(remaining()).toBe(0);
    cleanup.stop();
  });

  it("keeps running after a failed run, reports the message only, and recovers", () => {
    const { db, clock, userId, remaining } = setup();
    insertSession(db, userId, { createdAt: NOW - 8 * DAY, expiresAt: NOW - DAY });
    db.$client.exec(
      "CREATE TRIGGER block_delete BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'forced failure'); END",
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cleanup = startSessionCleanup(db, clock);

    expect(() => vi.advanceTimersByTime(SESSION_CLEANUP_INTERVAL_MS)).not.toThrow();
    expect(remaining()).toBe(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]).toEqual(["session cleanup failed:", "forced failure"]);

    db.$client.exec("DROP TRIGGER block_delete");
    vi.advanceTimersByTime(SESSION_CLEANUP_INTERVAL_MS);
    expect(remaining()).toBe(0);
    cleanup.stop();
  });

  it("reports a failure that is not an Error without a stack or a value", () => {
    const { db, clock } = setup();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(db, "delete").mockImplementation(() => {
      throw "secret value";
    });
    const cleanup = startSessionCleanup(db, clock);

    vi.advanceTimersByTime(SESSION_CLEANUP_INTERVAL_MS);

    expect(log.mock.calls[0]).toEqual(["session cleanup failed:", "unknown error"]);
    cleanup.stop();
  });

  it("stops: no more runs after stop(), and stop() can be called again", () => {
    const { db, clock, userId, remaining } = setup();
    insertSession(db, userId, { createdAt: NOW - 8 * DAY, expiresAt: NOW - DAY });
    const cleanup = startSessionCleanup(db, clock);
    cleanup.stop();
    cleanup.stop();

    vi.advanceTimersByTime(5 * SESSION_CLEANUP_INTERVAL_MS);

    expect(remaining()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not keep the process alive", () => {
    const { db, clock } = setup();
    const spy = vi.spyOn(globalThis, "setInterval");
    const cleanup = startSessionCleanup(db, clock);

    const timer = spy.mock.results[0]!.value as { hasRef: () => boolean };
    expect(timer.hasRef()).toBe(false);
    cleanup.stop();
  });

  it("is safe to stop after the database has been closed (shutdown error path)", () => {
    const { db, clock } = setup();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cleanup = startSessionCleanup(db, clock);
    db.$client.close();

    expect(() => cleanup.stop()).not.toThrow();
    vi.advanceTimersByTime(2 * SESSION_CLEANUP_INTERVAL_MS);

    expect(log).not.toHaveBeenCalled();
  });
});
