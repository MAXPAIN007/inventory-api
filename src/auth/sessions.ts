import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { sessions, users } from "../db/schema.js";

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
