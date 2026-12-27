import { eq } from "drizzle-orm";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { resetPassword } from "../src/auth/accounts.js";
import { sessions, users } from "../src/db/schema.js";
import {
  createClock,
  insertAccount,
  insertAccountWithPassword,
  insertSession,
  NOW,
  testConfig,
  testHashing,
} from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

const OLD_PASSWORD = "old password phrase";
const NEW_PASSWORD = "a brand new passphrase";

function setup() {
  const db = createTestDb();
  const clock = createClock();
  const app = createApp(db, { config: testConfig, clock, hashing: testHashing });
  const adminId = insertAccount(db, { username: "root", role: "admin" });
  const admin = `sid=${insertSession(db, adminId)}`;
  return { db, clock, app, admin, adminId };
}

type App = ReturnType<typeof setup>["app"];

const reset = (app: App, id: number | string, cookie?: string, body: unknown = { newPassword: NEW_PASSWORD }) => {
  const req = request(app).put(`/users/${id}/password`);
  if (cookie) req.set("Cookie", cookie);
  return req.send(body as object);
};

const login = (app: App, username: string, password: string) =>
  request(app).post("/auth/login").send({ username, password });

const sessionCount = (db: ReturnType<typeof createTestDb>, userId: number) =>
  db.select().from(sessions).where(eq(sessions.userId, userId)).all().length;

describe("PUT /users/:id/password access", () => {
  it("answers 401 to an anonymous caller", async () => {
    const { app } = setup();
    const res = await reset(app, 1).expect(401);
    expect(res.body).toEqual({ error: "unauthorized" });
  });

  it.each(["manager", "viewer"] as const)("answers 403 to a %s", async (role) => {
    const { app, db } = setup();
    const target = await insertAccountWithPassword(db, OLD_PASSWORD, { username: "t" });
    const cookie = `sid=${insertSession(db, insertAccount(db, { username: role, role }))}`;
    const res = await reset(app, target, cookie).expect(403);
    expect(res.body).toEqual({ error: "forbidden" });
    await login(app, "t", OLD_PASSWORD).expect(200);
  });
});

describe("PUT /users/:id/password", () => {
  it("replaces the password: the new one signs in, the old one does not", async () => {
    const { app, db, admin } = setup();
    const target = await insertAccountWithPassword(db, OLD_PASSWORD, { username: "bob" });
    await reset(app, target, admin).expect(204);
    await login(app, "bob", NEW_PASSWORD).expect(200);
    await login(app, "bob", OLD_PASSWORD).expect(401);
  });

  it("returns an empty body", async () => {
    const { app, db, admin } = setup();
    const target = await insertAccountWithPassword(db, OLD_PASSWORD, { username: "bob" });
    const res = await reset(app, target, admin).expect(204);
    expect(res.text).toBe("");
  });

  it("deletes every Session of the target and leaves other Sessions", async () => {
    const { app, db, admin, adminId } = setup();
    const target = await insertAccountWithPassword(db, OLD_PASSWORD, { username: "bob" });
    const other = insertAccount(db, { username: "carol" });
    const bobCookie = `sid=${insertSession(db, target)}`;
    insertSession(db, target);
    insertSession(db, other);
    await request(app).get("/auth/me").set("Cookie", bobCookie).expect(200);

    await reset(app, target, admin).expect(204);

    expect(sessionCount(db, target)).toBe(0);
    expect(sessionCount(db, other)).toBe(1);
    expect(sessionCount(db, adminId)).toBe(1);
    await request(app).get("/auth/me").set("Cookie", bobCookie).expect(401);
  });

  it("sets updatedAt", async () => {
    const { app, db, admin, clock } = setup();
    const target = await insertAccountWithPassword(db, OLD_PASSWORD, { username: "bob" });
    clock.now = NOW + 5000;
    await reset(app, target, admin).expect(204);
    const row = db.select().from(users).where(eq(users.id, target)).get()!;
    expect(row.updatedAt).toBe(NOW + 5000);
  });

  it("resets a Deactivated account and does not reactivate it", async () => {
    const { app, db, admin } = setup();
    const target = await insertAccountWithPassword(db, OLD_PASSWORD, {
      username: "bob",
      isActive: 0,
    });
    await reset(app, target, admin).expect(204);
    const row = db.select().from(users).where(eq(users.id, target)).get()!;
    expect(row.isActive).toBe(0);
    await login(app, "bob", NEW_PASSWORD).expect(401);
  });

  it("refuses the caller's own Account and changes nothing", async () => {
    const { app, db, admin, adminId } = setup();
    const before = db.select().from(users).where(eq(users.id, adminId)).get()!;
    const res = await reset(app, adminId, admin).expect(403);
    expect(res.body).toEqual({ error: "cannot_modify_self" });
    expect(db.select().from(users).where(eq(users.id, adminId)).get()).toEqual(before);
    expect(sessionCount(db, adminId)).toBe(1);
  });

  it.each(["abc", "-1", "1.5", "99999999999999999999", "1e3"])(
    "answers 404 to the id %s",
    async (id) => {
      const { app, admin } = setup();
      const res = await reset(app, id, admin).expect(404);
      expect(res.body).toEqual({ error: "not_found" });
    },
  );

  it("answers 404 to an unknown id", async () => {
    const { app, admin } = setup();
    const res = await reset(app, 9999, admin).expect(404);
    expect(res.body).toEqual({ error: "not_found" });
  });
});

describe("resetPassword", () => {
  it("rolls back the new hash when deleting the Sessions fails", () => {
    const db = createTestDb();
    const target = insertAccount(db, { username: "bob" });
    insertSession(db, target);
    const before = db.select().from(users).where(eq(users.id, target)).get()!;
    // Make the Session delete fail, to prove both writes are one transaction.
    db.$client.exec(
      "CREATE TRIGGER fail_delete BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    expect(() => resetPassword(db, target, "new-hash", NOW + 1)).toThrow(/boom/);
    const after = db.select().from(users).where(eq(users.id, target)).get()!;
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.updatedAt).toBe(NOW);
    expect(sessionCount(db, target)).toBe(1);
  });
});

describe("PUT /users/:id/password validation", () => {
  it.each([
    ["too short", { newPassword: "short" }],
    ["too long", { newPassword: "x".repeat(129) }],
    ["equal to the username", { newPassword: "bob.the.builder" }],
    ["not a string", { newPassword: 123456789012 }],
    ["missing", {}],
    ["not an object", ["a brand new passphrase"]],
  ])("answers 400 when the password is %s", async (_name, body) => {
    const { app, db, admin } = setup();
    const target = await insertAccountWithPassword(db, OLD_PASSWORD, { username: "bob.the.builder" });
    insertSession(db, target);
    const res = await reset(app, target, admin, body).expect(400);
    expect(res.body).toEqual({ error: "invalid_request" });
    await login(app, "bob.the.builder", OLD_PASSWORD).expect(200);
    expect(sessionCount(db, target)).toBe(2);
  });

  it("answers 415 to a body that is not application/json", async () => {
    const { app, db, admin } = setup();
    const target = await insertAccountWithPassword(db, OLD_PASSWORD, { username: "bob" });
    const res = await request(app)
      .put(`/users/${target}/password`)
      .set("Cookie", admin)
      .set("Content-Type", "text/plain")
      .send(`newPassword=${NEW_PASSWORD}`)
      .expect(415);
    expect(res.body).toEqual({ error: "unsupported_media_type" });
    await login(app, "bob", OLD_PASSWORD).expect(200);
  });

  it("answers 400 to a malformed JSON body", async () => {
    const { app, db, admin } = setup();
    const target = await insertAccountWithPassword(db, OLD_PASSWORD, { username: "bob" });
    await request(app)
      .put(`/users/${target}/password`)
      .set("Cookie", admin)
      .set("Content-Type", "application/json")
      .send("{not json")
      .expect(400);
  });
});

describe("PUT /users/:id/password secrecy", () => {
  it("shows no password or hash in the response or in logs", async () => {
    const logs = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "info").mockImplementation(() => {}),
    ];
    const { app, db, admin } = setup();
    const target = await insertAccountWithPassword(db, OLD_PASSWORD, { username: "bob" });
    const res = await reset(app, target, admin).expect(204);
    const row = db.select().from(users).where(eq(users.id, target)).get()!;
    const seen = JSON.stringify([res.headers, res.text, logs.map((l) => l.mock.calls)]);
    expect(seen).not.toContain(NEW_PASSWORD);
    expect(seen).not.toContain(row.passwordHash);
    vi.restoreAllMocks();
  });
});
