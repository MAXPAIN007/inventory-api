import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { validatePassword, validateUsername } from "./credentials.js";
import { hashPassword, type ScryptParams } from "./passwords.js";
import type { Role } from "./sessions.js";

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
