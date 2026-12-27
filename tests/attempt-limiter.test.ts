import { describe, expect, it } from "vitest";
import { createAttemptLimiter } from "../src/auth/attempt-limiter.js";
import { createClock } from "./helpers/auth.js";

const BLOCK_MS = 60_000;
const options = { maxFailures: 3, blockMs: BLOCK_MS, maxEntries: 4 };

describe("attempt limiter", () => {
  it("allows the attempts below the limit and blocks from the next one", () => {
    const limiter = createAttemptLimiter(createClock(), options);
    expect(limiter.begin("a")).toEqual({ allowed: true });
    expect(limiter.begin("a")).toEqual({ allowed: true });
    expect(limiter.begin("a")).toEqual({ allowed: true }); // the third is processed
    expect(limiter.begin("a")).toEqual({ allowed: false, retryAfterSeconds: 60 });
  });

  it("counts keys separately", () => {
    const limiter = createAttemptLimiter(createClock(), options);
    for (let i = 0; i < 3; i++) limiter.begin("a");
    expect(limiter.begin("b")).toEqual({ allowed: true });
  });

  it("counts down the retry time and ends the block on time", () => {
    const clock = createClock();
    const limiter = createAttemptLimiter(clock, options);
    for (let i = 0; i < 3; i++) limiter.begin("a");
    clock.now += BLOCK_MS - 1000;
    expect(limiter.begin("a")).toEqual({ allowed: false, retryAfterSeconds: 1 });
    clock.now += 1000;
    expect(limiter.begin("a")).toEqual({ allowed: true });
  });

  it("reset forgets a key, and also ends a block", () => {
    const limiter = createAttemptLimiter(createClock(), options);
    for (let i = 0; i < 3; i++) limiter.begin("a");
    limiter.reset("a");
    expect(limiter.size()).toBe(0);
    expect(limiter.begin("a")).toEqual({ allowed: true });
  });

  it("refund takes back one counted attempt and lifts a block it caused", () => {
    const limiter = createAttemptLimiter(createClock(), options);
    limiter.begin("a");
    limiter.begin("a");
    limiter.begin("a"); // blocked now
    limiter.refund("a");
    expect(limiter.begin("a")).toEqual({ allowed: true }); // 2 + 1 = 3 again
    expect(limiter.begin("a").allowed).toBe(false);
  });

  it("refund of an unknown key or at zero does nothing", () => {
    const limiter = createAttemptLimiter(createClock(), options);
    limiter.refund("nobody");
    limiter.begin("a");
    limiter.refund("a");
    limiter.refund("a");
    expect(limiter.size()).toBe(0);
  });

  it("removes stale counters, and keeps recent ones and active blocks", () => {
    const clock = createClock();
    const limiter = createAttemptLimiter(clock, { ...options, maxEntries: 100 });
    limiter.begin("old");
    for (let i = 0; i < 3; i++) limiter.begin("blocked");
    clock.now += BLOCK_MS - 1;
    limiter.begin("recent");
    expect(limiter.size()).toBe(3);
    clock.now += 1; // "old" and the block are now BLOCK_MS old
    limiter.begin("newest");
    expect(limiter.size()).toBe(2); // recent and newest
  });

  describe("size cap", () => {
    it("never holds more than maxEntries", () => {
      const limiter = createAttemptLimiter(createClock(), options);
      for (let i = 0; i < 50; i++) limiter.begin(`key${i}`);
      expect(limiter.size()).toBe(4);
    });

    it("evicts the oldest counter that is not blocked", () => {
      const limiter = createAttemptLimiter(createClock(), options);
      limiter.begin("a");
      limiter.begin("b");
      limiter.begin("c");
      limiter.begin("d");
      limiter.begin("e"); // evicts "a"
      // "a" starts again from zero: two more attempts are still below the limit.
      limiter.begin("a");
      limiter.begin("a");
      expect(limiter.begin("a")).toEqual({ allowed: true });
      expect(limiter.begin("a").allowed).toBe(false);
    });

    it("cannot be used to clear a block by flooding with other keys", () => {
      const limiter = createAttemptLimiter(createClock(), options);
      for (let i = 0; i < 3; i++) limiter.begin("victim");
      for (let i = 0; i < 1000; i++) limiter.begin(`random${i}`);
      expect(limiter.begin("victim").allowed).toBe(false);
      expect(limiter.size()).toBeLessThanOrEqual(4);
    });

    it("refuses a new key, and keeps every block, when all entries are blocked", () => {
      const limiter = createAttemptLimiter(createClock(), options);
      for (const key of ["a", "b", "c", "d"]) for (let i = 0; i < 3; i++) limiter.begin(key);
      const decision = limiter.begin("e");
      expect(decision.allowed).toBe(false);
      expect(decision).toMatchObject({ retryAfterSeconds: 60 });
      for (const key of ["a", "b", "c", "d"]) expect(limiter.begin(key).allowed).toBe(false);
      expect(limiter.size()).toBe(4);
    });

    it("accepts a new key again once a block has ended", () => {
      const clock = createClock();
      const limiter = createAttemptLimiter(clock, options);
      for (const key of ["a", "b", "c", "d"]) for (let i = 0; i < 3; i++) limiter.begin(key);
      clock.now += BLOCK_MS;
      expect(limiter.begin("e")).toEqual({ allowed: true });
    });
  });
});
