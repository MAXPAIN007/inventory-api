import request from "supertest";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { Config } from "../src/config.js";
import { sessions, users } from "../src/db/schema.js";
import {
  createClock,
  hashToken,
  insertAccountWithPassword,
  NOW,
  testConfig,
  testHashing,
} from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

const PASSWORD = "correct horse battery";
const WEEK = 7 * 24 * 60 * 60 * 1000;
const INVALID = { error: "invalid_credentials" };

function setup(config: Config = testConfig, clock = createClock()) {
  const db = createTestDb();
  const app = createApp(db, { config, clock, hashing: testHashing });
  return { db, clock, app };
}

function login(app: ReturnType<typeof setup>["app"], username: string, password: string) {
  return request(app).post("/auth/login").send({ username, password });
}

/** The raw `sid` value from a response's Set-Cookie header. */
function sidOf(res: request.Response): string {
  const header = (res.headers["set-cookie"] as unknown as string[] | undefined)?.[0] ?? "";
  return /^sid=([^;]*)/.exec(header)?.[1] ?? "";
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /auth/login", () => {
  it("signs in and returns the Account without secrets", async () => {
    const { app, db } = setup();
    const id = await insertAccountWithPassword(db, PASSWORD, { username: "alice", role: "manager" });

    const res = await login(app, "alice", PASSWORD);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: { id, username: "alice", role: "manager" } });
    expect(sidOf(res)).not.toBe("");
  });

  it("sets the cookie with the required attributes", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);

    const res = await login(app, "alice", PASSWORD);
    const header = (res.headers["set-cookie"] as unknown as string[])[0] ?? "";
    const attrs = header.split("; ").slice(1);

    expect(attrs).toContain("HttpOnly");
    expect(attrs).toContain("SameSite=Strict");
    expect(attrs).toContain("Path=/");
    expect(attrs).toContain("Max-Age=604800");
    expect(attrs).not.toContain("Secure");
  });

  it("adds Secure when configured", async () => {
    const { app, db } = setup({ ...testConfig, cookieSecure: true });
    await insertAccountWithPassword(db, PASSWORD);

    const res = await login(app, "alice", PASSWORD);
    expect((res.headers["set-cookie"] as unknown as string[])[0]).toContain("; Secure");
  });

  it("stores only the SHA-256 of a 32-byte token and never returns the token in the body", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);

    const res = await login(app, "alice", PASSWORD);
    const token = sidOf(res);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes in base64url
    const rows = db.select().from(sessions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(res.body)).not.toContain(token);
    expect(res.text).not.toContain(token);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("issues a different token at each sign-in", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);

    const a = sidOf(await login(app, "alice", PASSWORD));
    const b = sidOf(await login(app, "alice", PASSWORD));

    expect(a).not.toBe(b);
    expect(db.select().from(sessions).all()).toHaveLength(2);
  });

  it("expires the Session exactly 7 days after creation", async () => {
    const { app, db, clock } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const token = sidOf(await login(app, "alice", PASSWORD));
    const cookie = `sid=${token}`;

    expect(db.select().from(sessions).get()).toMatchObject({
      createdAt: NOW,
      expiresAt: NOW + WEEK,
    });

    clock.now = NOW + WEEK - 1;
    expect((await request(app).get("/auth/me").set("Cookie", cookie)).status).toBe(200);
    clock.now = NOW + WEEK;
    expect((await request(app).get("/auth/me").set("Cookie", cookie)).status).toBe(401);
    clock.now = NOW + WEEK + 1;
    expect((await request(app).get("/auth/me").set("Cookie", cookie)).status).toBe(401);
  });

  it("does not extend the Session when it is used", async () => {
    const { app, db, clock } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    const cookie = `sid=${sidOf(await login(app, "alice", PASSWORD))}`;

    clock.now = NOW + WEEK - 1000;
    expect((await request(app).get("/auth/me").set("Cookie", cookie)).status).toBe(200);

    expect(db.select().from(sessions).get()?.expiresAt).toBe(NOW + WEEK);
    clock.now = NOW + WEEK;
    expect((await request(app).get("/auth/me").set("Cookie", cookie)).status).toBe(401);
  });

  it("ignores the letter case of the username", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD, { username: "alice" });

    const res = await login(app, "AlIcE", PASSWORD);
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe("alice");
  });

  it("does not ignore the letter case of the password", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);
    expect((await login(app, "alice", PASSWORD.toUpperCase())).status).toBe(401);
  });

  it("gives the same 401 for an unknown username, a wrong password and a Deactivated account", async () => {
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD, { username: "alice" });
    await insertAccountWithPassword(db, PASSWORD, { username: "gone", isActive: 0 });

    const responses = [
      await login(app, "nobody", PASSWORD),
      await login(app, "alice", "the wrong password"),
      await login(app, "gone", PASSWORD),
    ];

    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(INVALID);
      expect(res.headers["set-cookie"]).toBeUndefined();
    }
    expect(responses[1]?.text).toBe(responses[0]?.text);
    expect(responses[2]?.text).toBe(responses[0]?.text);
    expect(db.select().from(sessions).all()).toHaveLength(0);
  });

  it("creates no Session when the Account is deactivated after the password check", async () => {
    const { db } = setup();
    const id = await insertAccountWithPassword(db, PASSWORD);
    // The server reads the clock after the password check and before the write.
    const racing = () => {
      db.update(users).set({ isActive: 0 }).where(eq(users.id, id)).run();
      return NOW;
    };
    const app = createApp(db, { config: testConfig, clock: racing, hashing: testHashing });

    const res = await login(app, "alice", PASSWORD);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(INVALID);
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(db.select().from(sessions).all()).toHaveLength(0);
  });

  it("returns the Role the Account has when the Session is created, not the one read before the password check", async () => {
    const { db } = setup();
    const id = await insertAccountWithPassword(db, PASSWORD, { role: "viewer" });
    // The server reads the clock after the password check and before the write.
    const racing = () => {
      db.update(users).set({ role: "admin" }).where(eq(users.id, id)).run();
      return NOW;
    };
    const app = createApp(db, { config: testConfig, clock: racing, hashing: testHashing });

    const res = await login(app, "alice", PASSWORD);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: { id, username: "alice", role: "admin" } });
  });

  it("creates no Session when the password hash changes after the password check", async () => {
    const { db } = setup();
    const id = await insertAccountWithPassword(db, PASSWORD);
    const racing = () => {
      db.update(users).set({ passwordHash: "scrypt$16$1$1$AAAA$AAAA" }).where(eq(users.id, id)).run();
      return NOW;
    };
    const app = createApp(db, { config: testConfig, clock: racing, hashing: testHashing });

    const res = await login(app, "alice", PASSWORD);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(INVALID);
    expect(db.select().from(sessions).all()).toHaveLength(0);
  });

  it("never logs the password or the token", async () => {
    const logs = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "info").mockImplementation(() => {}),
    ];
    const { app, db } = setup();
    await insertAccountWithPassword(db, PASSWORD);

    const ok = await login(app, "alice", PASSWORD);
    await login(app, "alice", "a wrong password");

    const logged = JSON.stringify(logs.map((l) => l.mock.calls));
    expect(logged).not.toContain(PASSWORD);
    expect(logged).not.toContain("a wrong password");
    expect(logged).not.toContain(sidOf(ok));
  });
});

describe("POST /auth/login request validation", () => {
  it("returns 415 for a body that is not application/json", async () => {
    const { app } = setup();
    const res = await request(app)
      .post("/auth/login")
      .set("Content-Type", "text/plain")
      .send("username=alice&password=x");
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: "unsupported_media_type" });
  });

  it("returns 415 for a form body", async () => {
    const { app } = setup();
    const res = await request(app).post("/auth/login").type("form").send({ username: "a", password: "b" });
    expect(res.status).toBe(415);
  });

  it.each([
    ["invalid JSON", '{"username": '],
    ["a JSON array", "[]"],
    ["a JSON string", '"text"'],
    ["null", "null"],
    ["missing password", '{"username":"alice"}'],
    ["missing username", '{"password":"abcdefghijkl"}'],
    ["non-string username", '{"username":1,"password":"abcdefghijkl"}'],
    ["non-string password", '{"username":"alice","password":["x"]}'],
    ["empty username", '{"username":"","password":"abcdefghijkl"}'],
    ["empty password", '{"username":"alice","password":""}'],
    ["too long password", JSON.stringify({ username: "alice", password: "a".repeat(129) })],
  ])("returns 400 for %s", async (_name, body) => {
    const { app } = setup();
    const res = await request(app).post("/auth/login").set("Content-Type", "application/json").send(body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid_request" });
  });

  it("returns 400 when there is no body at all", async () => {
    const { app } = setup();
    const res = await request(app).post("/auth/login");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid_request" });
  });

  it("limits the body to 10 KB", async () => {
    const { app } = setup();
    const ok = await request(app)
      .post("/auth/login")
      .send({ username: "alice", password: "x", pad: "a".repeat(9 * 1024) });
    // Not rejected for size (that would be 413): the body is read and parsed.
    // The padding is an unknown field, so the answer is 400 invalid_request. That
    // is all this proves about the 9 KB body. The 11 KB body below is the limit.
    expect(ok.status).toBe(400);
    expect(ok.body).toEqual({ error: "invalid_request" });

    const big = await request(app)
      .post("/auth/login")
      .send({ username: "alice", password: "x", pad: "a".repeat(11 * 1024) });
    expect(big.status).toBe(413);
    expect(big.body).toEqual({ error: "payload_too_large" });
  });
});

describe("GET /auth/me", () => {
  it.each(["admin", "manager", "viewer"] as const)("returns the signed-in %s", async (role) => {
    const { app, db } = setup();
    const id = await insertAccountWithPassword(db, PASSWORD, { username: "someone", role });
    const cookie = `sid=${sidOf(await login(app, "someone", PASSWORD))}`;

    const res = await request(app).get("/auth/me").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: { id, username: "someone", role } });
  });

  it("returns 401 without a Session", async () => {
    const { app } = setup();
    const res = await request(app).get("/auth/me");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "unauthorized" });
  });

  it("reflects a Role change on the next request", async () => {
    const { app, db } = setup();
    const id = await insertAccountWithPassword(db, PASSWORD, { role: "viewer" });
    const cookie = `sid=${sidOf(await login(app, "alice", PASSWORD))}`;

    db.update(users).set({ role: "admin" }).where(eq(users.id, id)).run();

    const res = await request(app).get("/auth/me").set("Cookie", cookie);
    expect(res.body.user.role).toBe("admin");
  });
});
