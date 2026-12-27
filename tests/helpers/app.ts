import { createApp } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import type { Db } from "../../src/db/client.js";
import { products } from "../../src/db/schema.js";
import {
  createClock,
  insertAccount,
  insertSession,
  NOW,
  testConfig,
  testHashing,
} from "./auth.js";
import { createTestDb } from "./db.js";

export type TestRole = "admin" | "manager" | "viewer";

/**
 * An application on an in-memory database, with a controllable clock and cheap
 * hashing. `cookieFor(role)` creates an Account named like the Role (or
 * `username`) on first use and returns a Cookie header with a fresh Session.
 */
export function createTestApp(config: Partial<Config> = {}) {
  const db = createTestDb();
  const clock = createClock();
  const app = createApp(db, { config: { ...testConfig, ...config }, clock, hashing: testHashing });
  const accounts: Record<string, number> = {};
  const cookieFor = (role: TestRole, username: string = role): string => {
    accounts[username] ??= insertAccount(db, { username, role });
    return `sid=${insertSession(db, accounts[username])}`;
  };
  return { db, clock, app, accounts, cookieFor };
}

/** Inserts a Product directly, with the Stock level the test needs. Returns its id. */
export function insertProduct(
  db: Db,
  opts: { sku?: string; name?: string; unit?: string; quantity?: number } = {},
): number {
  return db
    .insert(products)
    .values({
      sku: opts.sku ?? "a-1",
      name: opts.name ?? "Widget",
      unit: opts.unit ?? "pcs",
      quantity: opts.quantity ?? 0,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .returning({ id: products.id })
    .get().id;
}
