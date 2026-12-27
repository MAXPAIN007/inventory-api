import { describe, expect, it } from "vitest";
import { createTestDb } from "./helpers/db.js";

function insert(db: ReturnType<typeof createTestDb>, sku: string, quantity?: number) {
  const cols = quantity === undefined ? "" : ", quantity";
  const vals = quantity === undefined ? "" : `, ${quantity}`;
  return db.$client
    .prepare(
      `INSERT INTO products (sku, name, unit, created_at, updated_at${cols}) VALUES ('${sku}', 'n', 'pcs', 1, 1${vals})`,
    )
    .run();
}

describe("products constraints", () => {
  it("defaults the Stock level to 0", () => {
    const db = createTestDb();
    insert(db, "a-1");
    const row = db.$client.prepare("SELECT quantity FROM products").get() as { quantity: number };
    expect(row.quantity).toBe(0);
  });

  it("rejects a duplicate SKU", () => {
    const db = createTestDb();
    insert(db, "a-1");
    expect(() => insert(db, "a-1")).toThrow(/UNIQUE/);
  });

  it("rejects a SKU that is not lower case", () => {
    const db = createTestDb();
    expect(() => insert(db, "A-1")).toThrow(/CHECK/);
  });

  it.each([-1, 1_000_000_001])("rejects a Stock level of %i", (q) => {
    const db = createTestDb();
    expect(() => insert(db, "a-1", q)).toThrow(/CHECK/);
  });

  it.each([0, 1_000_000_000])("accepts a Stock level of %i", (q) => {
    const db = createTestDb();
    expect(() => insert(db, "a-1", q)).not.toThrow();
  });

  it("rejects an update of the Stock level out of range", () => {
    const db = createTestDb();
    insert(db, "a-1");
    expect(() => db.$client.prepare("UPDATE products SET quantity = -1").run()).toThrow(/CHECK/);
    expect(() =>
      db.$client.prepare("UPDATE products SET quantity = 1000000001").run(),
    ).toThrow(/CHECK/);
  });
});
