import { and, eq, ne } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { validatePassword, validateUsername } from "./credentials.js";
import { hashPassword, type ScryptParams } from "./passwords.js";
import { deleteSessionsOfUser, type Role } from "./sessions.js";

/** A rule was broken. The message is safe to show to the person at the terminal. */
export class AccountRuleError extends Error {}

export interface CreateAdminOptions {
  clock?: () => number;
  /** Hashing cost. Tests pass cheap values; production leaves it out. */
  hashing?: ScryptParams;
}

/**
 * Creates an Account with the Role `admin`, only if no such Account exists
 * (a Deactivated one counts). Throws `AccountRuleError` when a rule is broken.
 */
export async function createAdmin(
  db: Db,
  username: string,
  password: string,
  options: CreateAdminOptions = {},
): Promise<{ id: number; username: string }> {
  const name = validateUsername(username);
  if (!name.ok) throw new AccountRuleError(name.message);
  const pass = validatePassword(password, name.value);
  if (!pass.ok) throw new AccountRuleError(pass.message);

  // Hashing is asynchronous, so it runs before the synchronous transaction.
  const passwordHash = await hashPassword(pass.value, options.hashing);
  const now = (options.clock ?? Date.now)();

  return db.transaction(
    (tx) => {
      if (tx.select({ id: users.id }).from(users).where(eq(users.role, "admin")).get()) {
        throw new AccountRuleError("an admin Account already exists");
      }
      if (tx.select({ id: users.id }).from(users).where(eq(users.username, name.value)).get()) {
        throw new AccountRuleError("this username is already taken");
      }
      return tx
        .insert(users)
        .values({
          username: name.value,
          passwordHash,
          role: "admin",
          isActive: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: users.id, username: users.username })
        .get();
    },
    { behavior: "immediate" },
  );
}



/**
 * Sets a new password for an existing Account with the Role `admin` and deletes
 * all its Sessions in one transaction. It does not reactivate a Deactivated
 * Account. Throws `AccountRuleError` for an unknown username, an Account that is
 * not an Admin, or a password that breaks the rules. The messages never contain
 * the password.
 */
export async function resetAdminPassword(
  db: Db,
  username: string,
  password: string,
  options: CreateAdminOptions = {},
): Promise<{ id: number; username: string }> {
  const name = username.toLowerCase();
  const pass = validatePassword(password, name);
  if (!pass.ok) throw new AccountRuleError(pass.message);

  // Hashing is asynchronous, so it runs before the synchronous transaction.
  const passwordHash = await hashPassword(pass.value, options.hashing);
  const now = (options.clock ?? Date.now)();

  return db.transaction(
    (tx) => {
      // The Role is checked by the same statement that writes, so it cannot change in between.
      const row = tx
        .update(users)
        .set({ passwordHash, updatedAt: now })
        .where(and(eq(users.username, name), eq(users.role, "admin")))
        .returning({ id: users.id, username: users.username })
        .get();
      if (!row) throw new AccountRuleError("no Account with the Role admin has this username");
      deleteSessionsOfUser(tx, row.id);
      return row;
    },
    { behavior: "immediate" },
  );
}

/** An Account as the API shows it. It never carries the password hash. */
export interface AccountView {
  id: number;
  username: string;
  role: Role;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
}

export const accountColumns = {
  id: users.id,
  username: users.username,
  role: users.role,
  isActive: users.isActive,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

export function toAccountView(row: {
  id: number;
  username: string;
  role: Role;
  isActive: number;
  createdAt: number;
  updatedAt: number;
}): AccountView {
  return { ...row, isActive: row.isActive === 1 };
}

/**
 * Creates an active Account. `username` and `passwordHash` must already be
 * validated and hashed. Returns undefined when the username is taken.
 */
export function insertAccount(
  db: Db,
  input: { username: string; passwordHash: string; role: Role },
  now: number,
): AccountView | undefined {
  return db.transaction(
    (tx) => {
      if (tx.select({ id: users.id }).from(users).where(eq(users.username, input.username)).get()) {
        return undefined;
      }
      const row = tx
        .insert(users)
        .values({ ...input, isActive: 1, createdAt: now, updatedAt: now })
        .returning(accountColumns)
        .get();
      return toAccountView(row);
    },
    { behavior: "immediate" },
  );
}

export type UpdateAccountResult =
  | { ok: true; account: AccountView }
  | { ok: false; reason: "not_found" | "last_admin" };

/** Test seam: runs after the last-Admin check and before the write. */
export interface UpdateAccountHooks {
  afterCheck?: () => void;
}

/**
 * Changes the Role and/or active status of one Account. One transaction that
 * takes the write lock first: the last-Admin check and the write cannot be
 * split by another writer. Deactivation deletes all the Account's Sessions in
 * the same transaction. A change that would leave no active Admin is refused.
 */
export function updateAccount(
  db: Db,
  id: number,
  patch: { role?: Role; isActive?: boolean },
  now: number,
  hooks: UpdateAccountHooks = {},
): UpdateAccountResult {
  return db.transaction(
    (tx): UpdateAccountResult => {
      const current = tx
        .select({ role: users.role, isActive: users.isActive })
        .from(users)
        .where(eq(users.id, id))
        .get();
      if (!current) return { ok: false, reason: "not_found" };

      const nextRole = patch.role ?? current.role;
      const nextActive = patch.isActive === undefined ? current.isActive === 1 : patch.isActive;
      const losesAdmin =
        current.role === "admin" && current.isActive === 1 && (nextRole !== "admin" || !nextActive);
      if (losesAdmin) {
        const other = tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.role, "admin"), eq(users.isActive, 1), ne(users.id, id)))
          .get();
        if (!other) return { ok: false, reason: "last_admin" };
      }
      hooks.afterCheck?.();

      const row = tx
        .update(users)
        .set({ role: nextRole, isActive: nextActive ? 1 : 0, updatedAt: now })
        .where(eq(users.id, id))
        .returning(accountColumns)
        .get();
      if (!nextActive) deleteSessionsOfUser(tx, id);
      return { ok: true, account: toAccountView(row) };
    },
    { behavior: "immediate" },
  );
}

/**
 * Replaces the password hash of one Account and deletes all its Sessions, in
 * one transaction. `passwordHash` must already be hashed. It does not change
 * the Role or the active status. Returns false when the Account does not exist.
 */
export function resetPassword(db: Db, id: number, passwordHash: string, now: number): boolean {
  return db.transaction(
    (tx) => {
      const row = tx
        .update(users)
        .set({ passwordHash, updatedAt: now })
        .where(eq(users.id, id))
        .returning({ id: users.id })
        .get();
      if (!row) return false;
      deleteSessionsOfUser(tx, id);
      return true;
    },
    { behavior: "immediate" },
  );
}
