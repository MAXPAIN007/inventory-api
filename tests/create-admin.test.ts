import { describe, expect, it } from "vitest";
import { createAdmin } from "../src/auth/accounts.js";
import { verifyPassword } from "../src/auth/passwords.js";
import { users } from "../src/db/schema.js";
import { createClock, insertAccount, NOW, testHashing } from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

const options = { clock: createClock(), hashing: testHashing };

describe("createAdmin", () => {
  it("creates the first Admin with a hashed password", async () => {
    const db = createTestDb();
    const created = await createAdmin(db, "Boss", "a long enough password", options);

    expect(created.username).toBe("boss");
    const row = db.select().from(users).get();
    expect(row).toMatchObject({
      id: created.id,
      username: "boss",
      role: "admin",
      isActive: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(row?.passwordHash).not.toContain("a long enough password");
    expect(await verifyPassword("a long enough password", row?.passwordHash ?? "")).toBe(true);
  });

  it("refuses when an admin Account exists", async () => {
    const db = createTestDb();
    insertAccount(db, { username: "first", role: "admin" });
    await expect(createAdmin(db, "second", "a long enough password", options)).rejects.toThrow(
      /already exists/,
    );
    expect(db.select().from(users).all()).toHaveLength(1);
  });

  it("refuses when the only admin Account is Deactivated", async () => {
    const db = createTestDb();
    insertAccount(db, { username: "first", role: "admin", isActive: 0 });
    await expect(createAdmin(db, "second", "a long enough password", options)).rejects.toThrow(
      /already exists/,
    );
  });

  it("is allowed when only other Roles exist, and refuses a taken username", async () => {
    const db = createTestDb();
    insertAccount(db, { username: "mgr", role: "manager" });
    await expect(createAdmin(db, "MGR", "a long enough password", options)).rejects.toThrow(
      /username/,
    );
    await createAdmin(db, "boss", "a long enough password", options);
    expect(db.select().from(users).all()).toHaveLength(2);
  });

  it("uses the shared username and password rules", async () => {
    const db = createTestDb();
    await expect(createAdmin(db, "x", "a long enough password", options)).rejects.toThrow(/username/);
    await expect(createAdmin(db, "boss", "short", options)).rejects.toThrow(/password/);
    await expect(createAdmin(db, "warehouse.boss", "warehouse.boss", options)).rejects.toThrow(
      /password/,
    );
    expect(db.select().from(users).all()).toHaveLength(0);
  });

  it("does not put the password into error messages", async () => {
    const db = createTestDb();
    insertAccount(db, { role: "admin" });
    await expect(createAdmin(db, "boss", "super secret password", options)).rejects.not.toThrow(
      /super secret/,
    );
  });
});
