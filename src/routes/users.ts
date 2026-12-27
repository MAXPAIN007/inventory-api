import { eq } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import {
  accountColumns,
  insertAccount,
  resetPassword,
  toAccountView,
  updateAccount,
} from "../auth/accounts.js";
import { PASSWORD_MAX, USERNAME_MAX, validatePassword, validateUsername } from "../auth/credentials.js";
import { requireRole } from "../auth/middleware.js";
import { hashPassword, type ScryptParams } from "../auth/passwords.js";
import type { Role } from "../auth/sessions.js";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { jsonBody } from "../http/json-body.js";

const ROLES: readonly Role[] = ["admin", "manager", "viewer"];

export interface UsersOptions {
  clock: () => number;
  hashing?: ScryptParams;
}

function parseNewAccount(
  body: unknown,
): { username: string; password: string; role: Role } | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { username, password, role } = body as Record<string, unknown>;
  if (typeof username !== "string" || typeof password !== "string") return undefined;
  if (typeof role !== "string" || !ROLES.includes(role as Role)) return undefined;
  // Cheap bounds first, so oversize input is never hashed.
  if (username.length > USERNAME_MAX || [...password].length > PASSWORD_MAX) return undefined;
  const name = validateUsername(username);
  if (!name.ok) return undefined;
  const pass = validatePassword(password, name.value);
  if (!pass.ok) return undefined;
  return { username: name.value, password: pass.value, role: role as Role };
}

function parsePatch(body: unknown): { role?: Role; isActive?: boolean } | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const record = body as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== "role" && key !== "isActive")) return undefined;
  const patch: { role?: Role; isActive?: boolean } = {};
  if ("role" in record) {
    if (typeof record.role !== "string" || !ROLES.includes(record.role as Role)) return undefined;
    patch.role = record.role as Role;
  }
  if ("isActive" in record) {
    if (typeof record.isActive !== "boolean") return undefined;
    patch.isActive = record.isActive;
  }
  return patch.role === undefined && patch.isActive === undefined ? undefined : patch;
}

/** `PATCH /users/:id`. Admin only. */
function updateHandlers(db: Db, options: UsersOptions): RequestHandler[] {
  const handler: RequestHandler = (req, res) => {
    const raw = String(req.params.id);
    const id = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(id)) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const patch = parsePatch(req.body);
    if (!patch) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    if (req.auth?.user.id === id) {
      res.status(403).json({ error: "cannot_modify_self" });
      return;
    }
    const result = updateAccount(db, id, patch, options.clock());
    if (!result.ok) {
      if (result.reason === "not_found") res.status(404).json({ error: "not_found" });
      else res.status(409).json({ error: "last_admin" });
      return;
    }
    res.status(200).json(result.account);
  };
  return [requireRole("admin"), ...jsonBody, handler] as RequestHandler[];
}

/** `PUT /users/:id/password`. Admin only. */
function resetPasswordHandlers(db: Db, options: UsersOptions): RequestHandler[] {
  const handler: RequestHandler = async (req, res) => {
    const raw = String(req.params.id);
    const id = /^\d+$/.test(raw) ? Number(raw) : NaN;
    const target = Number.isSafeInteger(id)
      ? db.select({ username: users.username }).from(users).where(eq(users.id, id)).get()
      : undefined;
    if (!target) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (req.auth?.user.id === id) {
      res.status(403).json({ error: "cannot_modify_self" });
      return;
    }
    const newPassword =
      typeof req.body === "object" && req.body !== null
        ? (req.body as Record<string, unknown>).newPassword
        : undefined;
    // Cheap bound first, so oversize input is never hashed.
    const rules =
      typeof newPassword === "string" && [...newPassword].length <= PASSWORD_MAX
        ? validatePassword(newPassword, target.username)
        : undefined;
    if (!rules?.ok) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    // Hashing is asynchronous, so it runs before the synchronous transaction.
    const passwordHash = await hashPassword(rules.value, options.hashing);
    if (!resetPassword(db, id, passwordHash, options.clock())) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.status(204).end();
  };
  return [requireRole("admin"), ...jsonBody, handler] as RequestHandler[];
}

/** `POST /users`. Admin only. */
function createHandlers(db: Db, options: UsersOptions): RequestHandler[] {
  const handler: RequestHandler = async (req, res) => {
    const input = parseNewAccount(req.body);
    if (!input) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    // Hashing is asynchronous, so it runs before the synchronous transaction.
    const passwordHash = await hashPassword(input.password, options.hashing);
    const account = insertAccount(
      db,
      { username: input.username, passwordHash, role: input.role },
      options.clock(),
    );
    if (!account) {
      res.status(409).json({ error: "username_taken" });
      return;
    }
    res.status(201).json(account);
  };
  return [requireRole("admin"), ...jsonBody, handler] as RequestHandler[];
}

/** Account management routes. Mount behind `authenticate`. Admin only. */
export function usersRouter(db: Db, options: UsersOptions): Router {
  const router = Router();

  router.post("/users", ...createHandlers(db, options));

  router.patch("/users/:id", ...updateHandlers(db, options));

  router.put("/users/:id/password", ...resetPasswordHandlers(db, options));

  router.get("/users", requireRole("admin"), (_req, res) => {
    const rows = db.select(accountColumns).from(users).orderBy(users.id).all();
    res.status(200).json(rows.map(toAccountView));
  });

  router.get("/users/:id", requireRole("admin"), (req, res) => {
    const raw = String(req.params.id);
    const id = /^\d+$/.test(raw) ? Number(raw) : NaN;
    const row = Number.isSafeInteger(id)
      ? db.select(accountColumns).from(users).where(eq(users.id, id)).get()
      : undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.status(200).json(toAccountView(row));
  });

  return router;
}
