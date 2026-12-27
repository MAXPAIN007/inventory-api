import { eq } from "drizzle-orm";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { verifyPassword } from "../src/auth/passwords.js";
import { sessions, users } from "../src/db/schema.js";
import {
  createClock,
  hashToken,
  insertAccount,
  insertAccountWithPassword,
  insertSession,
  NOW,
  testConfig,
  testHashing,
} from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

// Passes every call through, and notes when the new password has been hashed.
// The handler reads the clock right after that, just before it writes.
const marks = vi.hoisted(() => ({ hashed: false }));
vi.mock("../src/auth/passwords.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/auth/passwords.js")>();
  return {
    ...original,
    verifyPassword: vi.fn(original.verifyPassword),
    hashPassword: async (...args: Parameters<typeof original.hashPassword>) => {
      const hash = await original.hashPassword(...args);
      marks.hashed = true;
      return hash;
    },
  };
});

const PASSWORD = "correct horse battery";
const NEW_PASSWORD = "a brand new passphrase";

function setup(config: Partial<typeof testConfig> = {}) {
  const db = createTestDb();
  const clock = createClock();
  // `onClock` runs on every clock read, so a test can change state at a chosen moment.
  const hooks: { onClock?: () => void } = {};
  const timedClock = Object.assign(() => {
    hooks.onClock?.();
    return clock();
  }, clock);
  Object.defineProperty(timedClock, "now", {
    get: () => clock.now,
    set: (v: number) => {
      clock.now = v;
    },
  });
  const app = createApp(db, {
    config: { ...testConfig, ...config },
    clock: timedClock,
    hashing: testHashing,
  });
  return { db, clock: timedClock, hooks, app };
}

type App = ReturnType<typeof setup>["app"];

/**
 * Runs `action` once, at the first clock read after the new password has been
 * hashed: the moment between the checks and the write. It does not depend on
 * how many times earlier code reads the clock.
 */
function onceNewPasswordIsHashed(hooks: { onClock?: () => void }, action: () => void): void {
  marks.hashed = false;
  hooks.onClock = () => {
    if (!marks.hashed) return;
    hooks.onClock = undefined;
    action();
  };
}

function login(app: App, username = "alice", password = PASSWORD) {
  return request(app).post("/auth/login").send({ username, password });
}

function setCookies(res: request.Response): string[] {
  return (res.headers["set-cookie"] as unknown as string[] | undefined) ?? [];
}

function sidOf(res: request.Response): string {
  return /^sid=([^;]*)/.exec(setCookies(res)[0] ?? "")?.[1] ?? "";
}

function change(app: App, cookie: string | undefined, body: unknown = {
  currentPassword: PASSWORD,
  newPassword: NEW_PASSWORD,
}) {
  const req = request(app).put("/auth/password");
  if (cookie !== undefined) req.set("Cookie", cookie);
  return req.send(body as object);
}

describe("PUT /auth/password", () => {
  it.each(["admin", "manager", "viewer"] as const)(
    "changes the password of a %s: 204, new cookie, new password works, old one does not",
    async (role) => {
      const { app, db } = setup();
      await insertAccountWithPassword(db, PASSWORD, { role });
      const oldToken = sidOf(await login(app));

      const res = await change(app, `sid=${oldToken}`);

      expect(res.status).toBe(204);
      expect(res.text).toBe("");
      const attrs = (setCookies(res)[0] ?? "").split("; ");
      const newToken = sidOf(res);
      expect(newToken).not.toBe("");
      expect(newToken).not.toBe(oldToken);
      expect(attrs).toContain("HttpOnly");
      expect(attrs).toContain("SameSite=Strict");
      expect(attrs).toContain("Path=/");
      expect(attrs).toContain("Max-Age=604800");

      expect((await login(app, "alice", NEW_PASSWORD)).status).toBe(200);
      expect((await login(app, "alice", PASSWORD)).status).toBe(401);
    },
  );

  it("ends every earlier Session, including the one used; only the new Session exists", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const phone = sidOf(await login(app));
    const desktop = sidOf(await login(app));

    const res = await change(app, `sid=${phone}`);
    const newToken = sidOf(res);

    expect(db.select().from(sessions).all().map((r) => r.tokenHash)).toEqual([hashToken(newToken)]);
    expect((await request(app).get("/auth/me").set("Cookie", `sid=${phone}`)).status).toBe(401);
    expect((await request(app).get("/auth/me").set("Cookie", `sid=${desktop}`)).status).toBe(401);
    expect((await request(app).get("/auth/me").set("Cookie", `sid=${newToken}`)).status).toBe(200);
  });

  it("does not touch the Sessions of other Accounts", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const bob = await insertAccountWithPassword(db, PASSWORD, { username: "bob" });
    const bobToken = insertSession(db, bob);
    const alice = sidOf(await login(app));

    await change(app, `sid=${alice}`);

    expect((await request(app).get("/auth/me").set("Cookie", `sid=${bobToken}`)).status).toBe(200);
  });

  it("adds Secure to the cookie when configured", async () => {
    const { app, db } = setup({ cookieSecure: true });
    await insertAccountWithPassword(db, PASSWORD);
    const token = sidOf(await login(app));

    expect(setCookies(await change(app, `sid=${token}`))[0]).toContain("; Secure");
  });

  it("stores a hash, not the password", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const token = sidOf(await login(app));

    await change(app, `sid=${token}`);

    const stored = db.select().from(users).get()?.passwordHash ?? "";
    expect(stored.startsWith("scrypt$")).toBe(true);
    expect(stored).not.toContain(NEW_PASSWORD);
  });

  it("returns 401 without a valid Session, before any body check", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    for (const cookie of [undefined, "sid=unknown", "sid="]) {
      const res = await change(app, cookie);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthorized" });
    }
    const textBody = await request(app).put("/auth/password").set("Content-Type", "text/plain").send("x");
    expect(textBody.status).toBe(401);
  });
});

describe("PUT /auth/password: refusals change nothing", () => {
  async function arrange() {
    const ctx = setup();
    await insertAccountWithPassword(ctx.db, PASSWORD);
    const token = sidOf(await login(ctx.app));
    const before = ctx.db.select().from(users).get();
    const unchanged = async (): Promise<void> => {
      expect(ctx.db.select().from(users).get()).toEqual(before);
      expect(ctx.db.select().from(sessions).all().map((r) => r.tokenHash)).toEqual([hashToken(token)]);
      expect((await login(ctx.app)).status).toBe(200);
    };
    return { ...ctx, token, unchanged };
  }

  it("a wrong current password gives 403 invalid_current_password", async () => {
    const { app, token, db } = await arrange();
    const res = await change(app, `sid=${token}`, {
      currentPassword: "not the right one",
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "invalid_current_password" });
    expect(setCookies(res)).toEqual([]);
    expect(db.select().from(sessions).all()).toHaveLength(1);
    expect((await login(app, "alice", NEW_PASSWORD)).status).toBe(401);
  });

  it.each([
    ["a new password that is too short", { currentPassword: PASSWORD, newPassword: "short" }],
    ["a new password that is too long", { currentPassword: PASSWORD, newPassword: "x".repeat(129) }],
    ["a missing current password", { newPassword: NEW_PASSWORD }],
    ["a missing new password", { currentPassword: PASSWORD }],
    ["an empty current password", { currentPassword: "", newPassword: NEW_PASSWORD }],
    ["non-string fields", { currentPassword: 1, newPassword: 2 }],
    ["a JSON array", [PASSWORD, NEW_PASSWORD]],
    ["JSON null", null],
  ])("%s gives 400 invalid_request", async (_name, body) => {
    const { app, token, unchanged } = await arrange();
    const res = await change(app, `sid=${token}`, body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid_request" });
    await unchanged();
  });

  it("rejects a new password equal to the username (case-insensitive)", async () => {
    const db = createTestDb();
    const app = createApp(db, { config: testConfig, clock: createClock(), hashing: testHashing });
    await insertAccountWithPassword(db, PASSWORD, { username: "alice.the.admin" });
    const token = sidOf(await login(app, "alice.the.admin"));
    const res = await change(app, `sid=${token}`, {
      currentPassword: PASSWORD,
      newPassword: "Alice.The.Admin",
    });
    // 15 characters, so only the equality rule can reject it.
    expect(res.status).toBe(400);
  });

  it("gives 400 for malformed JSON", async () => {
    const { app, token, unchanged } = await arrange();
    const res = await request(app)
      .put("/auth/password")
      .set("Cookie", `sid=${token}`)
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid_request" });
    await unchanged();
  });

  it("gives 400 when there is no body", async () => {
    const { app, token, unchanged } = await arrange();
    const res = await request(app).put("/auth/password").set("Cookie", `sid=${token}`);
    expect(res.status).toBe(400);
    await unchanged();
  });

  it("gives 415 for a body that is not application/json", async () => {
    const { app, token, unchanged } = await arrange();
    const res = await request(app)
      .put("/auth/password")
      .set("Cookie", `sid=${token}`)
      .set("Content-Type", "text/plain")
      .send(JSON.stringify({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }));
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: "unsupported_media_type" });
    await unchanged();
  });
});

describe("PUT /auth/password: the write is guarded", () => {
  it("returns 409 conflict when the stored hash changed after it was checked", async () => {
    const { app, db, hooks } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const token = sidOf(await login(app));
    const other = insertSession(db, 1);
    onceNewPasswordIsHashed(hooks, () => {
      db.update(users).set({ passwordHash: "scrypt$changed" }).where(eq(users.id, 1)).run();
    });

    const res = await change(app, `sid=${token}`);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "conflict" });
    expect(setCookies(res)).toEqual([]);
    expect(db.select().from(users).get()?.passwordHash).toBe("scrypt$changed");
    expect(db.select().from(sessions).all().map((r) => r.tokenHash).sort()).toEqual(
      [hashToken(token), hashToken(other)].sort(),
    );
  });

  it("returns 401 unauthorized when the Account was deactivated after the check", async () => {
    const { app, db, hooks } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const token = sidOf(await login(app));
    const before = db.select().from(users).get();
    onceNewPasswordIsHashed(hooks, () => {
      db.update(users).set({ isActive: 0 }).where(eq(users.id, 1)).run();
    });

    const res = await change(app, `sid=${token}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "unauthorized" });
    expect(setCookies(res)).toEqual([]);
    expect(db.select().from(users).get()).toEqual({ ...before, isActive: 0 });
    expect(db.select().from(sessions).all()).toHaveLength(1);
  });

  describe("when the Session of the request ends after the check", () => {
    async function arrangeRace(interfere: (ctx: ReturnType<typeof setup>, token: string) => void) {
      const ctx = setup();
      await insertAccountWithPassword(ctx.db, PASSWORD);
      const token = sidOf(await login(ctx.app));
      const before = ctx.db.select().from(users).get();
      onceNewPasswordIsHashed(ctx.hooks, () => interfere(ctx, token));
      const res = await change(ctx.app, `sid=${token}`);
      return { ...ctx, token, before, res };
    }

    function expectRefused(res: request.Response, db: ReturnType<typeof setup>["db"], before: unknown) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthorized" });
      expect(setCookies(res)).toEqual([]);
      expect(db.select().from(users).get()).toEqual(before);
    }

    it("returns 401 and changes nothing if the Session was deleted (signed out)", async () => {
      const { db, res, before } = await arrangeRace((ctx, token) => {
        ctx.db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token))).run();
      });
      expectRefused(res, db, before);
      expect(db.select().from(sessions).all()).toHaveLength(0);
    });

    it("returns 401 and changes nothing if the Session expired", async () => {
      const { db, res, before, token } = await arrangeRace((ctx) => {
        ctx.clock.now += 7 * 24 * 60 * 60 * 1000;
      });
      expectRefused(res, db, before);
      expect(db.select().from(sessions).all().map((r) => r.tokenHash)).toEqual([hashToken(token)]);
    });

    it("returns 401 and changes nothing if the Session no longer belongs to this Account", async () => {
      const { db, res, before, token } = await arrangeRace((ctx) => {
        const bob = insertAccount(ctx.db, { username: "bob" });
        ctx.db.update(sessions).set({ userId: bob }).run();
      });
      expectRefused(res, db, before);
      expect(db.select().from(sessions).all().map((r) => r.tokenHash)).toEqual([hashToken(token)]);
    });
  });

  it("rolls back the password and the Sessions if creating the new Session fails", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const token = sidOf(await login(app));
    const before = db.select().from(users).get();
    // Make the insert of the new Session fail: a trigger aborts it.
    db.$client.exec(
      "CREATE TRIGGER fail_session_insert BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await change(app, `sid=${token}`);
    log.mockRestore();

    expect(res.status).toBe(500);
    expect(db.select().from(users).get()).toEqual(before);
    expect(db.select().from(sessions).all().map((r) => r.tokenHash)).toEqual([hashToken(token)]);
  });

  it("sets updatedAt to the clock time", async () => {
    const { app, db, clock } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const token = sidOf(await login(app));
    clock.now = NOW + 1000;

    await change(app, `sid=${token}`);

    expect(db.select().from(users).get()?.updatedAt).toBe(NOW + 1000);
  });
});

describe("PUT /auth/password: secrets stay out of logs and responses", () => {
  it("writes no password, hash or token to the console", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const token = sidOf(await login(app));
    const spies = (["log", "error", "warn", "info"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );

    const ok = await change(app, `sid=${token}`);
    const bad = await change(app, `sid=${sidOf(ok)}`, { currentPassword: "wrong wrong wrong", newPassword: NEW_PASSWORD });

    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    spies.forEach((s) => s.mockRestore());
    expect(logged).not.toContain(PASSWORD);
    expect(logged).not.toContain(NEW_PASSWORD);
    expect(logged).not.toContain("scrypt$");
    expect(logged).not.toContain(token);
    expect(JSON.stringify(bad.body)).not.toMatch(/scrypt|wrong wrong|passphrase/);
  });
});

// The body is validated first (structure and values), then the current password
// is checked. A body that breaks the rules is a 400 whatever the current
// password is, and it never reaches the password check.
describe("PUT /auth/password: order of the checks", () => {
  async function arrange() {
    const ctx = setup();
    await insertAccountWithPassword(ctx.db, PASSWORD);
    const cookie = `sid=${sidOf(await login(ctx.app))}`;
    const hashBefore = ctx.db.select().from(users).get()!.passwordHash;
    return { ...ctx, cookie, hashBefore };
  }

  it("answers 400, not 403, for a wrong current password with a new password that breaks the rules", async () => {
    const { app, cookie, db, hashBefore } = await arrange();
    const res = await change(app, cookie, { currentPassword: "wrong current password", newPassword: "short" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid_request" });
    expect(db.select().from(users).get()!.passwordHash).toBe(hashBefore);
  });

  it("answers 400 for a correct current password with a new password that breaks the rules", async () => {
    const { app, cookie, db, hashBefore } = await arrange();
    const res = await change(app, cookie, { currentPassword: PASSWORD, newPassword: "short" });
    expect(res.status).toBe(400);
    expect(db.select().from(users).get()!.passwordHash).toBe(hashBefore);
  });

  it("does not check the current password for an invalid body", async () => {
    const { app, cookie } = await arrange();
    const check = vi.mocked(verifyPassword);
    const before = check.mock.calls.length;
    await change(app, cookie, { currentPassword: "wrong current password", newPassword: "short" });
    expect(check.mock.calls.length).toBe(before);
  });

  it("answers 403 for a wrong current password with a valid new password", async () => {
    const { app, cookie } = await arrange();
    const res = await change(app, cookie, { currentPassword: "wrong current password", newPassword: NEW_PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "invalid_current_password" });
  });
});
