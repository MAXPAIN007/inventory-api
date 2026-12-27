import { parse } from "cookie";
import { and, eq, gt } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import { clearedSessionCookie, sessionCookie } from "../auth/cookies.js";
import type { Throttles } from "../auth/login-throttle.js";
import { PASSWORD_MAX, USERNAME_MAX, validatePassword } from "../auth/credentials.js";
import { SESSION_COOKIE } from "../auth/middleware.js";
import {
  dummyHashFor,
  hashPassword,
  verifyPassword,
  type ScryptParams,
} from "../auth/passwords.js";
import {
  createSession,
  deleteSession,
  deleteSessionsOfUser,
  hashToken,
} from "../auth/sessions.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { sessions, users } from "../db/schema.js";
import { asRecord } from "../http/body.js";
import { isBusyError } from "../http/busy.js";
import { jsonBody } from "../http/json-body.js";

function parseLogin(body: unknown): { username: string; password: string } | undefined {
  const record = asRecord(body, ["username", "password"]);
  if (!record) return undefined;
  const { username, password } = record;
  if (typeof username !== "string" || typeof password !== "string") return undefined;
  if (username === "" || username.length > USERNAME_MAX) return undefined;
  if (password === "" || [...password].length > PASSWORD_MAX) return undefined;
  return { username, password };
}

export interface LoginOptions {
  config: Config;
  clock: () => number;
  hashing?: ScryptParams;
  /** Failed-attempt counters, shared by sign-in and password change. */
  throttles: Throttles;
}

/** `POST /auth/login`. Public: mount it before `authenticate`. */
export function loginHandlers(db: Db, options: LoginOptions): RequestHandler[] {
  // Checked against when the username is unknown, so that an existing and a
  // missing Account cost about the same. Same parameters as real hashes.
  const dummyHash = dummyHashFor(options.hashing);
  const throttle = options.throttles.login;

  const handler: RequestHandler = async (req, res) => {
    const input = parseLogin(req.body);
    if (!input) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    const invalid = (): void => {
      res.status(401).json({ error: "invalid_credentials" });
    };

    const username = input.username.toLowerCase();
    // Before any lookup or hashing, so a blocked attempt costs almost nothing.
    const address = req.ip ?? "unknown";
    const decision = throttle.begin(username, address);
    if (!decision.allowed) {
      res.set("Retry-After", String(decision.retryAfterSeconds));
      res.status(429).json({ error: "too_many_attempts" });
      return;
    }
    // Until the attempt is settled, a busy refusal is not a failed sign-in.
    let counted = true;
    try {
      const account = db.select().from(users).where(eq(users.username, username)).get();

      if (!account) {
        await verifyPassword(input.password, dummyHash);
        invalid();
        return;
      }
      // A Deactivated account is checked too, so it costs the same.
      const passwordOk = await verifyPassword(input.password, account.passwordHash);
      if (!passwordOk || account.isActive !== 1) {
        invalid();
        return;
      }

      // The password check was asynchronous. Before the write, confirm in one
      // transaction that nothing changed in the meantime.
      const now = options.clock();
      const oldToken = parse(req.headers.cookie ?? "")[SESSION_COOKIE];
      const signedIn = db.transaction(
        (tx) => {
          const current = tx
            .select({ id: users.id, username: users.username, role: users.role })
            .from(users)
            .where(
              and(
                eq(users.id, account.id),
                eq(users.isActive, 1),
                eq(users.passwordHash, account.passwordHash),
              ),
            )
            .get();
          if (!current) return undefined;
          // Signing in again on this device replaces the Session it carried.
          if (oldToken) deleteSession(tx, hashToken(oldToken));
          return { user: current, token: createSession(tx, account.id, now) };
        },
        { behavior: "immediate" },
      );
      if (!signedIn) {
        invalid();
        return;
      }
      counted = false;
      throttle.reset(username, address);

      res.append("Set-Cookie", sessionCookie(options.config, signedIn.token));
      // Id, username and Role are those read inside the transaction.
      res.status(200).json({ user: signedIn.user });

    } catch (err) {
      // The password was not checked, so the attempt is taken back.
      if (counted && isBusyError(err)) throttle.refund(username, address);
      throw err;
    }
  };

  return [...jsonBody, handler] as RequestHandler[];
}

function parsePasswordChange(
  body: unknown,
): { currentPassword: string; newPassword: string } | undefined {
  const record = asRecord(body, ["currentPassword", "newPassword"]);
  if (!record) return undefined;
  const { currentPassword, newPassword } = record;
  if (typeof currentPassword !== "string" || typeof newPassword !== "string") return undefined;
  if (currentPassword === "" || [...currentPassword].length > PASSWORD_MAX) return undefined;
  return { currentPassword, newPassword };
}

/** `PUT /auth/password`. Mount behind `authenticate`. Open to every Role. */
function changePasswordHandlers(db: Db, options: LoginOptions): RequestHandler[] {
  const throttle = options.throttles.passwordChange;
  const handler: RequestHandler = async (req, res) => {
    // `authenticate` always sets `req.auth` before this runs.
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    const unauthorized = (): void => {
      res.status(401).json({ error: "unauthorized" });
    };

    const input = parsePasswordChange(req.body);
    const rules = input && validatePassword(input.newPassword, auth.user.username);
    if (!input || !rules?.ok) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }

    const account = db
      .select({ passwordHash: users.passwordHash, isActive: users.isActive })
      .from(users)
      .where(eq(users.id, auth.user.id))
      .get();
    if (!account || account.isActive !== 1) {
      unauthorized();
      return;
    }
    // Per Account and per address, before the costly check. Another Session or
    // another address does not give a new budget.
    const subject = String(auth.user.id);
    const address = req.ip ?? "unknown";
    const decision = throttle.begin(subject, address);
    if (!decision.allowed) {
      res.set("Retry-After", String(decision.retryAfterSeconds));
      res.status(429).json({ error: "too_many_attempts" });
      return;
    }
    // Until the current password is proven right, a busy refusal is not a failure.
    let counted = true;
    try {
      if (!(await verifyPassword(input.currentPassword, account.passwordHash))) {
        res.status(403).json({ error: "invalid_current_password" });
        return;
      }
      // The current password was right: this attempt was not a failure.
      counted = false;
      throttle.reset(subject, address);
      // Hashing is asynchronous, so it runs before the synchronous transaction.
      const newHash = await hashPassword(rules.value, options.hashing);

      const now = options.clock();
      const outcome = db.transaction(
        (tx) => {
          const current = tx
            .select({ passwordHash: users.passwordHash, isActive: users.isActive })
            .from(users)
            .where(eq(users.id, auth.user.id))
            .get();
          if (!current || current.isActive !== 1) return { status: "unauthorized" } as const;
          // The Session of this request must still exist, belong to this Account
          // and not be expired. It may have ended while the password was hashed.
          const session = tx
            .select({ tokenHash: sessions.tokenHash })
            .from(sessions)
            .where(
              and(
                eq(sessions.tokenHash, auth.sessionId),
                eq(sessions.userId, auth.user.id),
                gt(sessions.expiresAt, now),
              ),
            )
            .get();
          if (!session) return { status: "unauthorized" } as const;
          // Compare-and-set: the hash must still be the one that was checked.
          if (current.passwordHash !== account.passwordHash) return { status: "conflict" } as const;
          tx.update(users)
            .set({ passwordHash: newHash, updatedAt: now })
            .where(eq(users.id, auth.user.id))
            .run();
          deleteSessionsOfUser(tx, auth.user.id);
          return { status: "changed", token: createSession(tx, auth.user.id, now) } as const;
        },
        { behavior: "immediate" },
      );

      if (outcome.status === "unauthorized") {
        unauthorized();
        return;
      }
      if (outcome.status === "conflict") {
        res.status(409).json({ error: "conflict" });
        return;
      }
      res.append("Set-Cookie", sessionCookie(options.config, outcome.token));
      res.status(204).end();
    } catch (err) {
      if (counted && isBusyError(err)) throttle.refund(subject, address);
      throw err;
    }
  };

  return [...jsonBody, handler] as RequestHandler[];
}

/** Routes of the signed-in Employee. Mount behind `authenticate`. */
export function authRouter(db: Db, options: LoginOptions): Router {
  const { config } = options;
  const router = Router();

  // Needs no body, so it skips the JSON checks.
  router.post("/auth/logout", (req, res) => {
    // `authenticate` always sets `req.auth` before this runs.
    if (req.auth) deleteSession(db, req.auth.sessionId);
    res.append("Set-Cookie", clearedSessionCookie(config));
    res.status(204).end();
  });

  router.get("/auth/me", (req, res) => {
    // `authenticate` always sets `req.auth` before this runs.
    res.status(200).json({ user: req.auth?.user });
  });

  // Open to every Role: it changes the caller's own password, so no `requireRole`.
  router.put("/auth/password", ...changePasswordHandlers(db, options));

  return router;
}
