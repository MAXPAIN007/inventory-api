import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { updateAccount } from "../src/auth/accounts.js";
import { createDb } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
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

type R = "admin" | "manager" | "viewer";

function setup() {
  const db = createTestDb();
  const clock = createClock();
  const app = createApp(db, { config: testConfig, clock, hashing: testHashing });
  const adminId = insertAccount(db, { username: "root", role: "admin" });
  const admin = `sid=${insertSession(db, adminId)}`;
  return { db, clock, app, admin, adminId };
}

const roleOf = (db: ReturnType<typeof createTestDb>, id: number) =>
  db.select().from(users).where(eq(users.id, id)).get()!;

describe("PATCH /users/:id access", () => {
  it("answers 401 to an anonymous caller", async () => {
    const { app } = setup();
    const res = await request(app).patch("/users/1").send({ role: "viewer" }).expect(401);
    expect(res.body).toEqual({ error: "unauthorized" });
  });

  it.each(["manager", "viewer"] as const)("answers 403 to a %s", async (role) => {
    const { app, db } = setup();
    const target = insertAccount(db, { username: "t", role: "viewer" });
    const cookie = `sid=${insertSession(db, insertAccount(db, { username: role, role }))}`;
    const res = await request(app)
      .patch(`/users/${target}`)
      .set("Cookie", cookie)
      .send({ role: "admin" })
      .expect(403);
    expect(res.body).toEqual({ error: "forbidden" });
    expect(roleOf(db, target).role).toBe("viewer");
  });
});

describe("PATCH /users/:id", () => {
  it("changes the Role, returns the Account and a new updatedAt", async () => {
    const { app, db, admin, clock } = setup();
    const target = insertAccount(db, { username: "bob", role: "viewer" });
    clock.now = NOW + 9000;
    const res = await request(app)
      .patch(`/users/${target}`)
      .set("Cookie", admin)
      .send({ role: "manager" })
      .expect(200);
    expect(res.body).toEqual({
      id: target,
      username: "bob",
      role: "manager",
      isActive: true,
      createdAt: NOW,
      updatedAt: NOW + 9000,
    });
  });

  it("applies a Role change on the target's next request without sign-in", async () => {
    const { app, db, admin } = setup();
    const target = insertAccount(db, { username: "bob", role: "viewer" });
    const cookie = `sid=${insertSession(db, target)}`;
    await request(app).get("/users").set("Cookie", cookie).expect(403);
    await request(app).patch(`/users/${target}`).set("Cookie", admin).send({ role: "admin" }).expect(200);
    await request(app).get("/users").set("Cookie", cookie).expect(200);
  });

  it("deactivates, deletes all Sessions, and blocks the next request and sign-in", async () => {
    const { app, db, admin } = setup();
    const target = await insertAccountWithPassword(db, "correct horse battery", { username: "bob" });
    const c1 = `sid=${insertSession(db, target)}`;
    const c2 = `sid=${insertSession(db, target)}`;
    const res = await request(app)
      .patch(`/users/${target}`)
      .set("Cookie", admin)
      .send({ isActive: false })
      .expect(200);
    expect(res.body.isActive).toBe(false);
    expect(db.select().from(sessions).where(eq(sessions.userId, target)).all()).toHaveLength(0);
    await request(app).get("/auth/me").set("Cookie", c1).expect(401);
    await request(app).get("/auth/me").set("Cookie", c2).expect(401);
    await request(app)
      .post("/auth/login")
      .send({ username: "bob", password: "correct horse battery" })
      .expect(401);
  });

  it("reactivates an Account, which can then sign in", async () => {
    const { app, db, admin } = setup();
    const target = await insertAccountWithPassword(db, "correct horse battery", {
      username: "bob",
      isActive: 0,
    });
    await request(app).patch(`/users/${target}`).set("Cookie", admin).send({ isActive: true }).expect(200);
    await request(app)
      .post("/auth/login")
      .send({ username: "bob", password: "correct horse battery" })
      .expect(200);
  });

  it("rolls back the deactivation when deleting the Sessions fails", () => {
    const db = createTestDb();
    insertAccount(db, { username: "root", role: "admin" });
    const target = insertAccount(db, { username: "bob", role: "manager" });
    insertSession(db, target);
    // Make the Session delete fail, to prove both writes are one transaction.
    db.$client.exec(
      "CREATE TRIGGER fail_delete BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    expect(() => updateAccount(db, target, { isActive: false }, NOW + 1)).toThrow(/boom/);
    expect(roleOf(db, target)).toMatchObject({ isActive: 1, updatedAt: NOW });
    expect(db.select().from(sessions).where(eq(sessions.userId, target)).all()).toHaveLength(1);
  });

  it("accepts Role and status together", async () => {
    const { app, db, admin } = setup();
    const target = insertAccount(db, { username: "bob", role: "manager" });
    const res = await request(app)
      .patch(`/users/${target}`)
      .set("Cookie", admin)
      .send({ role: "viewer", isActive: false })
      .expect(200);
    expect(res.body).toMatchObject({ role: "viewer", isActive: false });
  });

  it.each([
    ["empty object", {}],
    ["unknown role", { role: "owner" }],
    ["role of wrong type", { role: 1 }],
    ["isActive of wrong type", { isActive: "no" }],
    ["isActive as number", { isActive: 0 }],
    ["unknown field", { role: "viewer", username: "x" }],
    ["array", ["viewer"]],
    ["null", null],
  ])("answers 400 invalid_request for %s", async (_n, body) => {
    const { app, db, admin } = setup();
    const target = insertAccount(db, { username: "bob", role: "manager" });
    const res = await request(app)
      .patch(`/users/${target}`)
      .set("Cookie", admin)
      .send(body as object)
      .expect(400);
    expect(res.body).toEqual({ error: "invalid_request" });
    expect(roleOf(db, target).role).toBe("manager");
  });

  it("answers 400 for no body", async () => {
    const { app, db, admin } = setup();
    const target = insertAccount(db, { username: "bob" });
    await request(app).patch(`/users/${target}`).set("Cookie", admin).expect(400);
  });

  it.each(["999", "abc", "-1", "1.5", "99999999999999999999"])("answers 404 for id %s", async (id) => {
    const { app, admin } = setup();
    const res = await request(app).patch(`/users/${id}`).set("Cookie", admin).send({ role: "viewer" }).expect(404);
    expect(res.body).toEqual({ error: "not_found" });
  });

  it("answers 403 cannot_modify_self and changes nothing", async () => {
    const { app, db, admin, adminId } = setup();
    insertAccount(db, { username: "second", role: "admin" });
    for (const body of [{ role: "viewer" }, { isActive: false }]) {
      const res = await request(app).patch(`/users/${adminId}`).set("Cookie", admin).send(body).expect(403);
      expect(res.body).toEqual({ error: "cannot_modify_self" });
    }
    expect(roleOf(db, adminId)).toMatchObject({ role: "admin", isActive: 1, updatedAt: NOW });
  });
});

describe("last Admin rule", () => {
  it("allows demoting a Deactivated Admin and refuses the last active one", () => {
    const db = createTestDb();
    const a = insertAccount(db, { username: "a", role: "admin" });
    const b = insertAccount(db, { username: "b", role: "admin", isActive: 0 });
    expect(updateAccount(db, a, { role: "viewer" }, NOW)).toEqual({ ok: false, reason: "last_admin" });
    expect(updateAccount(db, a, { isActive: false }, NOW)).toEqual({ ok: false, reason: "last_admin" });
    expect(roleOf(db, a)).toMatchObject({ role: "admin", isActive: 1, updatedAt: NOW });
    expect(updateAccount(db, b, { role: "viewer" }, NOW).ok).toBe(true);
  });

  it("holds when a competing Admin change lands between the check and the write", () => {
    const dir = mkdtempSync(join(tmpdir(), "inv-"));
    const file = join(dir, "t.db");
    const a = createDb(file);
    runMigrations(a);
    const b = createDb(file);
    b.$client.pragma("busy_timeout = 0");
    try {
      const idA = insertAccount(a, { username: "a", role: "admin" });
      const idB = insertAccount(a, { username: "b", role: "admin" });
      let competing: string | undefined;
      // A demotes B. In the gap after A's check, the other connection tries to demote A.
      const first = updateAccount(a, idB, { role: "viewer" }, NOW, {
        afterCheck: () => {
          try {
            updateAccount(b, idA, { role: "viewer" }, NOW);
            competing = "applied";
          } catch (e) {
            competing = (e as { code?: string }).code;
          }
        },
      });
      expect(first.ok).toBe(true);
      // The write lock was held, so the competing change could not start.
      expect(competing).toBe("SQLITE_BUSY");
      // Retried after A committed, it sees one active Admin and is refused.
      expect(updateAccount(b, idA, { role: "viewer" }, NOW)).toEqual({ ok: false, reason: "last_admin" });
      expect(roleOf(a, idA).role).toBe("admin");
    } finally {
      a.$client.close();
      b.$client.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
