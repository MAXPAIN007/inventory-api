import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import {
  BLOCK_MS,
  createLoginThrottle,
  MAX_FAILURES_PER_ADDRESS,
  MAX_TRACKED_ADDRESSES,
  MAX_TRACKED_SUBJECTS,
} from "../src/auth/login-throttle.js";
import type { Config } from "../src/config.js";
import { ServerBusyError } from "../src/auth/concurrency.js";
import { verifyPassword } from "../src/auth/passwords.js";
import { createClock, insertAccountWithPassword, testConfig, testHashing } from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

// Passes every call through, so tests can count the password checks.
vi.mock("../src/auth/passwords.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/auth/passwords.js")>();
  return { ...original, verifyPassword: vi.fn(original.verifyPassword) };
});

const PASSWORD = "correct horse battery";
const MINUTE = 60 * 1000;

function setup(config: Config = testConfig) {
  const db = createTestDb();
  const clock = createClock();
  const app = createApp(db, { config, clock, hashing: testHashing });
  return { db, clock, app };
}

type App = ReturnType<typeof setup>["app"];

function login(app: App, username: string, password: string, forwardedFor?: string) {
  const req = request(app).post("/auth/login");
  if (forwardedFor) req.set("X-Forwarded-For", forwardedFor);
  return req.send({ username, password });
}

async function fail(app: App, username: string, times: number, forwardedFor?: string) {
  for (let i = 0; i < times; i++) {
    const res = await login(app, username, "wrong password here", forwardedFor);
    expect(res.status).toBe(401);
  }
}

describe("POST /auth/login throttle", () => {
  it("blocks the sixth attempt after five failures, with Retry-After", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    await fail(app, "alice", 5);

    const res = await login(app, "alice", "wrong password here");

    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: "too_many_attempts" });
    expect(res.headers["retry-after"]).toBe("900");
  });

  it("counts down Retry-After as time passes", async () => {
    const { app, db, clock } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    await fail(app, "alice", 5);
    clock.now += 5 * MINUTE;

    const res = await login(app, "alice", PASSWORD);

    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("600");
  });

  it("does not block after four failures", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    await fail(app, "alice", 4);

    expect((await login(app, "alice", PASSWORD)).status).toBe(200);
  });

  it("returns 429 even with the correct password, and hashes nothing", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    await fail(app, "alice", 5);
    vi.mocked(verifyPassword).mockClear();

    const res = await login(app, "alice", PASSWORD);

    expect(res.status).toBe(429);
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(verifyPassword).not.toHaveBeenCalled();
  });

  it("does not extend the block when a blocked attempt is made", async () => {
    const { app, db, clock } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    await fail(app, "alice", 5);
    clock.now += 10 * MINUTE;
    expect((await login(app, "alice", PASSWORD)).status).toBe(429);

    clock.now += 5 * MINUTE;

    expect((await login(app, "alice", PASSWORD)).status).toBe(200);
  });

  it("allows sign-in again after 15 minutes on the clock", async () => {
    const { app, db, clock } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    await fail(app, "alice", 5);

    clock.now += BLOCK_MS - 1;
    expect((await login(app, "alice", PASSWORD)).status).toBe(429);
    clock.now += 1;
    expect((await login(app, "alice", PASSWORD)).status).toBe(200);
  });

  it("starts a fresh count after a block has ended", async () => {
    const { app, db, clock } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    await fail(app, "alice", 5);
    clock.now += BLOCK_MS;

    await fail(app, "alice", 4);

    expect((await login(app, "alice", PASSWORD)).status).toBe(200);
  });

  it("clears the failure count after a successful sign-in", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    await fail(app, "alice", 4);
    expect((await login(app, "alice", PASSWORD)).status).toBe(200);

    await fail(app, "alice", 4);

    expect((await login(app, "alice", PASSWORD)).status).toBe(200);
  });

  it("counts failures for an unknown username in the same way", async () => {
    const { app } = setup();
    await fail(app, "nobody", 5);

    const res = await login(app, "nobody", "wrong password here");

    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: "too_many_attempts" });
  });

  it("counts failures of a Deactivated account", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD, { isActive: 0 });
    await fail(app, "alice", 5);

    expect((await login(app, "alice", PASSWORD)).status).toBe(429);
  });

  it("treats the username as case-insensitive when counting", async () => {
    const { app } = setup();
    await fail(app, "Alice", 3);
    await fail(app, "ALICE", 2);

    expect((await login(app, "alice", "wrong password here")).status).toBe(429);
  });

  it("does not block another username", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD, { username: "alice" });
    await insertAccountWithPassword(db, PASSWORD, { username: "bob" });
    await fail(app, "alice", 5);

    expect((await login(app, "bob", PASSWORD)).status).toBe(200);
  });

  it("does not count parallel attempts past the limit as free tries", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);

    const results = await Promise.all(
      Array.from({ length: 8 }, () => login(app, "alice", "wrong password here")),
    );

    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);
  });

  it("does not count requests that fail validation", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    for (let i = 0; i < 6; i++) {
      const res = await request(app).post("/auth/login").send({ username: "alice" });
      expect(res.status).toBe(400);
    }

    expect((await login(app, "alice", PASSWORD)).status).toBe(200);
  });
});

describe("POST /auth/login client address", () => {
  it("ignores a forged X-Forwarded-For when TRUST_PROXY is off", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    for (let i = 0; i < 5; i++) {
      await login(app, "alice", "wrong password here", `10.0.0.${i + 1}`);
    }

    const res = await login(app, "alice", PASSWORD, "10.9.9.9");

    expect(res.status).toBe(429);
  });

  it("uses the forwarded address when TRUST_PROXY is 1", async () => {
    const { app, db } = setup({ ...testConfig, trustProxy: 1 });
    await insertAccountWithPassword(db, PASSWORD);
    await fail(app, "alice", 5, "203.0.113.7");

    expect((await login(app, "alice", PASSWORD, "203.0.113.7")).status).toBe(429);
    // Another client behind the same proxy is not blocked.
    expect((await login(app, "alice", PASSWORD, "203.0.113.8")).status).toBe(200);
  });

  it("uses only the address the trusted proxy added, not one the client forged", async () => {
    const { app, db } = setup({ ...testConfig, trustProxy: 1 });
    await insertAccountWithPassword(db, PASSWORD);
    // The client prepends fake addresses. The proxy appends the real one last.
    for (let i = 0; i < 5; i++) {
      await login(app, "alice", "wrong password here", `10.0.0.${i + 1}, 203.0.113.7`);
    }

    expect((await login(app, "alice", PASSWORD, "10.9.9.9, 203.0.113.7")).status).toBe(429);
  });
});

describe("POST /auth/login limit per address", () => {
  // One client trying many usernames is never stopped by the per-username limit.
  async function failManyUsernames(app: App, count: number, forwardedFor?: string) {
    for (let i = 0; i < count; i++) {
      const res = await login(app, `guess${i}`, "wrong password here", forwardedFor);
      expect(res.status).toBe(401);
    }
  }

  it("blocks an address after 30 failures with different usernames", async () => {
    const { app } = setup();
    await failManyUsernames(app, MAX_FAILURES_PER_ADDRESS);

    const res = await login(app, "one-more-name", "wrong password here");

    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: "too_many_attempts" });
    expect(res.headers["retry-after"]).toBe("900");
  });

  it("also refuses a correct password from a blocked address", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    await failManyUsernames(app, MAX_FAILURES_PER_ADDRESS);

    expect((await login(app, "alice", PASSWORD)).status).toBe(429);
  });

  it("does nothing to a client at another address", async () => {
    const { app, db } = setup({ ...testConfig, trustProxy: 1 });
    await insertAccountWithPassword(db, PASSWORD);
    await failManyUsernames(app, MAX_FAILURES_PER_ADDRESS, "203.0.113.7");

    expect((await login(app, "x", "wrong password here", "203.0.113.7")).status).toBe(429);
    expect((await login(app, "alice", PASSWORD, "203.0.113.8")).status).toBe(200);
  });

  it("lifts the block after 15 minutes", async () => {
    const { app, db, clock } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    await failManyUsernames(app, MAX_FAILURES_PER_ADDRESS);
    clock.now += BLOCK_MS - 1;
    expect((await login(app, "alice", PASSWORD)).status).toBe(429);
    clock.now += 1;
    expect((await login(app, "alice", PASSWORD)).status).toBe(200);
  });

  it("does not let a successful sign-in clear the failures of the address", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    await failManyUsernames(app, MAX_FAILURES_PER_ADDRESS - 1);
    // The client signs in to an Account of its own. That must not reset the count.
    expect((await login(app, "alice", PASSWORD)).status).toBe(200);

    expect((await login(app, "guess-last", "wrong password here")).status).toBe(401);
    expect((await login(app, "guess-after", "wrong password here")).status).toBe(429);
  });

  it("does not count attempts that a blocked username already refuses", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD, { username: "alice" });
    await insertAccountWithPassword(db, PASSWORD, { username: "bob" });
    await fail(app, "alice", 5);
    for (let i = 0; i < MAX_FAILURES_PER_ADDRESS + 10; i++) {
      expect((await login(app, "alice", "wrong password here")).status).toBe(429);
    }

    // The office address is not blocked because one Employee is.
    expect((await login(app, "bob", PASSWORD)).status).toBe(200);
  });

  it("keeps the per-username limit as it was", async () => {
    const { app } = setup();
    await fail(app, "alice", 5);
    expect((await login(app, "alice", "wrong password here")).status).toBe(429);
    expect((await login(app, "someone-else", "wrong password here")).status).toBe(401);
  });

  it("holds both tables at their cap under a flood of new usernames and addresses", () => {
    const throttle = createLoginThrottle(createClock());
    // More distinct usernames and addresses than either table can hold.
    for (let i = 0; i < MAX_TRACKED_SUBJECTS + 2_000; i++) {
      throttle.begin(`name${i}`, `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`);
    }
    expect(throttle.size()).toBe(MAX_TRACKED_SUBJECTS);
    expect(throttle.addressSize()).toBe(MAX_TRACKED_ADDRESSES);
  });
});

describe("POST /auth/login when the server is busy", () => {
  // A 503 means the password was never checked, so it must not count as a failure.
  it("does not count a request refused with 503 against the username", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    vi.mocked(verifyPassword).mockRejectedValue(new ServerBusyError());
    for (let i = 0; i < 8; i++) {
      const res = await login(app, "alice", PASSWORD);
      expect(res.status).toBe(503);
      expect(res.headers["retry-after"]).toBe("1");
      expect(res.body).toEqual({ error: "service_busy" });
    }
    vi.mocked(verifyPassword).mockReset();
    vi.mocked(verifyPassword).mockImplementation((await vi.importActual<typeof import("../src/auth/passwords.js")>("../src/auth/passwords.js")).verifyPassword);

    expect((await login(app, "alice", PASSWORD)).status).toBe(200);
  });

  it("does not count a request refused with 503 against the address", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    vi.mocked(verifyPassword).mockRejectedValue(new ServerBusyError());
    for (let i = 0; i < MAX_FAILURES_PER_ADDRESS + 5; i++) {
      expect((await login(app, `guess${i}`, PASSWORD)).status).toBe(503);
    }
    vi.mocked(verifyPassword).mockReset();
    vi.mocked(verifyPassword).mockImplementation((await vi.importActual<typeof import("../src/auth/passwords.js")>("../src/auth/passwords.js")).verifyPassword);

    expect((await login(app, "alice", PASSWORD)).status).toBe(200);
  });
});

describe("login throttle module: refund", () => {
  it("takes back one attempt from the username and from the address", () => {
    const throttle = createLoginThrottle(createClock());
    for (let i = 0; i < 4; i++) throttle.begin("alice", "1.1.1.1");
    throttle.refund("alice", "1.1.1.1");
    // 3 counted: two more are processed, the sixth overall is the first refused.
    expect(throttle.begin("alice", "1.1.1.1").allowed).toBe(true);
    expect(throttle.begin("alice", "1.1.1.1").allowed).toBe(true);
    expect(throttle.begin("alice", "1.1.1.1").allowed).toBe(false);
  });

  it("is a no-op for a pair that was never counted", () => {
    const throttle = createLoginThrottle(createClock());
    throttle.refund("nobody", "9.9.9.9");
    expect(throttle.size()).toBe(0);
    expect(throttle.addressSize()).toBe(0);
  });
});

// The one exception to the HTTP seam recorded in the spec: stale counters are
// not visible through HTTP.
describe("login throttle module: stale counters", () => {
  it("removes the counters of expired blocks", () => {
    const clock = createClock();
    const throttle = createLoginThrottle(clock);
    for (let i = 0; i < 5; i++) throttle.begin("alice", "1.1.1.1");
    expect(throttle.size()).toBe(1);

    clock.now += BLOCK_MS;
    throttle.begin("bob", "1.1.1.1");

    expect(throttle.size()).toBe(1); // only bob
  });

  it("removes old failures that never reached the limit", () => {
    const clock = createClock();
    const throttle = createLoginThrottle(clock);
    throttle.begin("alice", "1.1.1.1");
    throttle.begin("bob", "1.1.1.1");
    expect(throttle.size()).toBe(2);

    clock.now += BLOCK_MS;
    throttle.begin("carol", "1.1.1.1");

    expect(throttle.size()).toBe(1); // only carol
  });

  it("keeps recent failures and active blocks", () => {
    const clock = createClock();
    const throttle = createLoginThrottle(clock);
    for (let i = 0; i < 5; i++) throttle.begin("alice", "1.1.1.1");
    clock.now += BLOCK_MS - 1;
    throttle.begin("bob", "1.1.1.1");

    expect(throttle.size()).toBe(2);
  });

  it("forgets a pair after reset", () => {
    const throttle = createLoginThrottle(createClock());
    throttle.begin("alice", "1.1.1.1");
    throttle.reset("alice", "1.1.1.1");

    expect(throttle.size()).toBe(0);
  });
});
