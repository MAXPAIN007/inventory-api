import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { validatePassword, validateUsername } from "./credentials.js";
import { hashPassword, type ScryptParams } from "./passwords.js";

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
