import { eq } from "drizzle-orm";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { resetAdminPassword } from "../src/auth/accounts.js";
import { verifyPassword } from "../src/auth/passwords.js";
import { sessions, users } from "../src/db/schema.js";
import {
  createClock,
  testConfig,
  insertAccount,
  insertAccountWithPassword,
  insertSession,
  NOW,
  testHashing,
} from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

const OLD = "old password phrase";
const NEW = "a brand new passphrase";
const clock = createClock(NOW + 5000);
const options = { clock, hashing: testHashing };

const row = (db: ReturnType<typeof createTestDb>, id: number) =>
  db.select().from(users).where(eq(users.id, id)).get()!;
const sessionCount = (db: ReturnType<typeof createTestDb>, id: number) =>
  db.select().from(sessions).where(eq(sessions.userId, id)).all().length;

describe("resetAdminPassword", () => {
  it("replaces the password hash and deletes only that Account's Sessions", async () => {
    const db = createTestDb();
    const id = await insertAccountWithPassword(db, OLD, { username: "boss", role: "admin" });
    const other = insertAccount(db, { username: "mgr", role: "manager" });
    insertSession(db, id);
    insertSession(db, id);
    insertSession(db, other);

    await resetAdminPassword(db, "boss", NEW, options);

    const after = row(db, id);
    expect(await verifyPassword(NEW, after.passwordHash)).toBe(true);
    expect(await verifyPassword(OLD, after.passwordHash)).toBe(false);
    expect(after.updatedAt).toBe(NOW + 5000);
    expect(sessionCount(db, id)).toBe(0);
    expect(sessionCount(db, other)).toBe(1);
  });

  it("is visible through the API: new password signs in, old does not, old Session gets 401", async () => {
    const db = createTestDb();
    const app = createApp(db, { config: testConfig, clock, hashing: testHashing });
    const id = await insertAccountWithPassword(db, OLD, { username: "boss", role: "admin" });
    const cookie = `sid=${insertSession(db, id, { createdAt: clock() })}`;
    await request(app).get("/auth/me").set("Cookie", cookie).expect(200);

    await resetAdminPassword(db, "boss", NEW, options);

    await request(app).post("/auth/login").send({ username: "boss", password: NEW }).expect(200);
    await request(app).post("/auth/login").send({ username: "boss", password: OLD }).expect(401);
    await request(app).get("/auth/me").set("Cookie", cookie).expect(401);
  });

  it("rolls back the new hash when deleting the Sessions fails", async () => {
    const db = createTestDb();
    const id = await insertAccountWithPassword(db, OLD, { username: "boss", role: "admin" });
    insertSession(db, id);
    const before = row(db, id);
    db.$client.exec(
      "CREATE TRIGGER fail_delete BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    await expect(resetAdminPassword(db, "boss", NEW, options)).rejects.toThrow(/boom/);
    expect(row(db, id)).toEqual(before);
    expect(sessionCount(db, id)).toBe(1);
  });

  it("matches the username case-insensitively", async () => {
    const db = createTestDb();
    const id = await insertAccountWithPassword(db, OLD, { username: "boss", role: "admin" });
    await resetAdminPassword(db, "BOSS", NEW, options);
    expect(await verifyPassword(NEW, row(db, id).passwordHash)).toBe(true);
  });

  it("resets a Deactivated Admin and does not reactivate it", async () => {
    const db = createTestDb();
    const id = await insertAccountWithPassword(db, OLD, {
      username: "boss",
      role: "admin",
      isActive: 0,
    });
    await resetAdminPassword(db, "boss", NEW, options);
    expect(row(db, id).isActive).toBe(0);
    expect(await verifyPassword(NEW, row(db, id).passwordHash)).toBe(true);
  });

  it("refuses an unknown username and changes nothing", async () => {
    const db = createTestDb();
    const id = await insertAccountWithPassword(db, OLD, { username: "boss", role: "admin" });
    const before = row(db, id);
    await expect(resetAdminPassword(db, "ghost", NEW, options)).rejects.toThrow(/admin/);
    expect(row(db, id)).toEqual(before);
  });

  it.each(["manager", "viewer"] as const)("refuses a %s and changes nothing", async (role) => {
    const db = createTestDb();
    const id = await insertAccountWithPassword(db, OLD, { username: "emp", role });
    insertSession(db, id);
    const before = row(db, id);
    await expect(resetAdminPassword(db, "emp", NEW, options)).rejects.toThrow(/admin/);
    expect(row(db, id)).toEqual(before);
    expect(sessionCount(db, id)).toBe(1);
  });

  it("refuses a password that breaks the rules and changes nothing", async () => {
    const db = createTestDb();
    const id = await insertAccountWithPassword(db, OLD, { username: "boss", role: "admin" });
    insertSession(db, id);
    const before = row(db, id);
    await expect(resetAdminPassword(db, "boss", "short", options)).rejects.toThrow(/password/);
    await expect(resetAdminPassword(db, "boss", "boss", options)).rejects.toThrow(/password/);
    expect(row(db, id)).toEqual(before);
    expect(sessionCount(db, id)).toBe(1);
  });

  it("does not put the password into error messages", async () => {
    const db = createTestDb();
    await expect(resetAdminPassword(db, "ghost", "super secret password", options)).rejects.not.toThrow(
      /super secret/,
    );
  });
});
