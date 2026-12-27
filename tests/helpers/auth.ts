import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { hashPassword } from "../../src/auth/passwords.js";
import type { Config } from "../../src/config.js";
import type { Db } from "../../src/db/client.js";
import { sessions, users } from "../../src/db/schema.js";

export const NOW = 1_800_000_000_000;
export const testConfig: Config = { port: 0, databaseFile: ":memory:", cookieSecure: false, trustProxy: 0 };

/** A controllable clock. Move it with `clock.now = ...`. */
export function createClock(start = NOW): { now: number; (): number } {
  const clock = Object.assign(() => clock.now, { now: start });
  return clock;
}

export function insertAccount(
  db: Db,
  opts: {
    username?: string;
    role?: "admin" | "manager" | "viewer";
    isActive?: 0 | 1;
  } = {},
): number {
  const row = db
    .insert(users)
    .values({
      username: opts.username ?? "alice",
      passwordHash: "not-a-real-hash",
      role: opts.role ?? "viewer",
      isActive: opts.isActive ?? 1,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .returning({ id: users.id })
    .get();
  return row.id;
}

// Deliberately independent of src/auth/sessions.ts: an oracle for the stored hash.
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Inserts a Session and returns the raw token for the cookie. */
export function insertSession(
  db: Db,
  userId: number,
  opts: { createdAt?: number; expiresAt?: number } = {},
): string {
  const token = randomBytes(32).toString("base64url");
  const createdAt = opts.createdAt ?? NOW;
  db.insert(sessions)
    .values({
      tokenHash: hashToken(token),
      userId,
      createdAt,
      expiresAt: opts.expiresAt ?? createdAt + 7 * 24 * 60 * 60 * 1000,
    })
    .run();
  return token;
}

/** Cheap scrypt parameters, so tests stay fast. */
export const testHashing = { N: 16, r: 1, p: 1 };

/** Inserts an Account whose password is really hashed (cheap parameters). */
export async function insertAccountWithPassword(
  db: Db,
  password: string,
  opts: Parameters<typeof insertAccount>[1] = {},
): Promise<number> {
  const id = insertAccount(db, opts);
  const passwordHash = await hashPassword(password, testHashing);
  db.update(users).set({ passwordHash }).where(eq(users.id, id)).run();
  return id;
}
