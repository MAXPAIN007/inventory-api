import { eq } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import { accountColumns, insertAccount, toAccountView } from "../auth/accounts.js";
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
