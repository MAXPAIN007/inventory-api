import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { sessions, users } from "../src/db/schema.js";
import { insertAccount, insertSession, NOW } from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

const base = {
  passwordHash: "h",
  role: "viewer" as const,
  createdAt: NOW,
  updatedAt: NOW,
};

describe("users and sessions constraints", () => {
  it("rejects a duplicate username", () => {
    const db = createTestDb();
    insertAccount(db, { username: "bob" });
    expect(() => insertAccount(db, { username: "bob" })).toThrow(/UNIQUE/);
  });

  it("rejects an upper-case username", () => {
    const db = createTestDb();
    expect(() => insertAccount(db, { username: "Bob" })).toThrow(/CHECK/);
  });

  it("rejects an unknown role", () => {
    const db = createTestDb();
    expect(() =>
      db.$client
        .prepare(
          "INSERT INTO users (username, password_hash, role, created_at, updated_at) VALUES ('x','h','owner',1,1)",
        )
        .run(),
    ).toThrow(/CHECK/);
  });

  it("rejects is_active other than 0 or 1", () => {
    const db = createTestDb();
    expect(() =>
      db.$client
        .prepare(
          "INSERT INTO users (username, password_hash, role, is_active, created_at, updated_at) VALUES ('x','h','viewer',2,1,1)",
        )
        .run(),
    ).toThrow(/CHECK/);
  });

  it("defaults is_active to 1", () => {
    const db = createTestDb();
    const row = db.insert(users).values({ ...base, username: "carol" }).returning().get();
    expect(row.isActive).toBe(1);
  });

  it("rejects a Session for a missing Account", () => {
    const db = createTestDb();
    expect(() => insertSession(db, 999)).toThrow(/FOREIGN KEY/);
  });

  it("deletes the Sessions of a deleted Account", () => {
    const db = createTestDb();
    const id = insertAccount(db);
    const other = insertAccount(db, { username: "dave" });
    insertSession(db, id);
    insertSession(db, id);
    insertSession(db, other);

    db.delete(users).where(eq(users.id, id)).run();

    const left = db.select().from(sessions).all();
    expect(left).toHaveLength(1);
    expect(left[0]?.userId).toBe(other);
  });

  it("indexes sessions by user_id and expires_at", () => {
    const db = createTestDb();
    const names = db.$client
      .prepare("SELECT name FROM pragma_index_list('sessions')")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(names).toEqual(
      expect.arrayContaining(["sessions_user_id_idx", "sessions_expires_at_idx"]),
    );
  });
});
