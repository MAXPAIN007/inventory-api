import { createHash, randomBytes } from "node:crypto";
import { eq, lte } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { sessions, users } from "../db/schema.js";

/** A Session lasts exactly 7 days from creation. Use never extends it. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type Role = "admin" | "manager" | "viewer";

export interface AuthContext {
  user: { id: number; username: string; role: Role };
  /** SHA-256 of the token: the Session's identifier. */
  sessionId: string;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Finds the valid Session for a raw token. Returns undefined when the token is
 * unknown, the Session has expired, or the Account is Deactivated. An expired
 * Session row is deleted. Role and active status come from the database.
 */
export function findSession(db: Db, token: string, now: number): AuthContext | undefined {
  const tokenHash = hashToken(token);
  const row = db
    .select({
      expiresAt: sessions.expiresAt,
      id: users.id,
      username: users.username,
      role: users.role,
      isActive: users.isActive,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, tokenHash))
    .get();
  if (!row) return undefined;

  if (row.expiresAt <= now) {
    db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
    return undefined;
  }
  if (row.isActive !== 1) return undefined;

  return {
    user: { id: row.id, username: row.username, role: row.role },
    sessionId: tokenHash,
  };
}

/**
 * Stores a new Session for an Account and returns the raw token for the cookie.
 * Only the SHA-256 of the token is stored. `db` may be a transaction.
 */
export function createSession(
  db: Pick<Db, "insert">,
  userId: number,
  now: number,
): string {
  const token = randomBytes(32).toString("base64url");
  db.insert(sessions)
    .values({
      tokenHash: hashToken(token),
      userId,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
    })
    .run();
  return token;
}

/** Deletes one Session by the SHA-256 of its token. A missing Session is not an error. */
export function deleteSession(db: Pick<Db, "delete">, tokenHash: string): void {
  db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
}

/** Deletes every Session of one Account. `db` may be a transaction. */
export function deleteSessionsOfUser(db: Pick<Db, "delete">, userId: number): void {
  db.delete(sessions).where(eq(sessions.userId, userId)).run();
}

/** Deletes every Session that has expired at `now`. Returns how many it removed. */
export function deleteExpiredSessions(db: Db, now: number): number {
  return db.delete(sessions).where(lte(sessions.expiresAt, now)).run().changes;
}
