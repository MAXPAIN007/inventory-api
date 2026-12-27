import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { products, stockMovements } from "../src/db/schema.js";
import { recordMovement } from "../src/stock/service.js";
import { insertAccount, NOW } from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

function setup(quantity = 0) {
  const db = createTestDb();
  const accountId = insertAccount(db, { username: "mia", role: "manager" });
  const productId = db
    .insert(products)
    .values({ sku: "a-1", name: "n", unit: "pcs", quantity, createdAt: NOW, updatedAt: NOW })
    .returning({ id: products.id })
    .get().id;
  const stockOf = () => db.select().from(products).get()!.quantity;
  const movements = () => db.select().from(stockMovements).all();
  return { db, accountId, productId, stockOf, movements };
}

describe("recordMovement (receipt)", () => {
  it("raises the Stock level and stores the movement", () => {
    const { db, accountId, productId, stockOf, movements } = setup(10);
    const result = recordMovement(db, productId, accountId, "receipt", 5, "inv-1", NOW + 7);
    expect(result).toEqual({
      ok: true,
      movement: {
        id: expect.any(Number),
        productId,
        kind: "receipt",
        quantity: 5,
        note: "inv-1",
        recordedBy: { id: accountId, username: "mia" },
        createdAt: NOW + 7,
      },
      stockLevel: 15,
    });
    expect(stockOf()).toBe(15);
    expect(movements()).toHaveLength(1);
  });

  it("stores a missing note as null", () => {
    const { db, accountId, productId } = setup();
    const result = recordMovement(db, productId, accountId, "receipt", 1, null, NOW);
    expect(result).toMatchObject({ ok: true, movement: { note: null } });
  });

  it("does not touch updatedAt of the Product", () => {
    const { db, accountId, productId } = setup();
    recordMovement(db, productId, accountId, "receipt", 1, null, NOW + 99);
    expect(db.select().from(products).get()!.updatedAt).toBe(NOW);
  });

  it("answers not_found for an unknown Product and stores nothing", () => {
    const { db, accountId, movements } = setup();
    expect(recordMovement(db, 999, accountId, "receipt", 1, null, NOW)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(movements()).toHaveLength(0);
  });

  it("accepts a Receipt that reaches the limit exactly", () => {
    const { db, accountId, productId, stockOf } = setup(999_999_999);
    expect(recordMovement(db, productId, accountId, "receipt", 1, null, NOW)).toMatchObject({
      ok: true,
      stockLevel: 1_000_000_000,
    });
    expect(stockOf()).toBe(1_000_000_000);
  });

  it("refuses a Receipt over the limit and changes nothing", () => {
    const { db, accountId, productId, stockOf, movements } = setup(999_999_999);
    expect(recordMovement(db, productId, accountId, "receipt", 2, null, NOW)).toEqual({
      ok: false,
      reason: "quantity_limit_exceeded",
    });
    expect(stockOf()).toBe(999_999_999);
    expect(movements()).toHaveLength(0);
  });

  it("rolls back the Stock level when the movement insert fails", () => {
    const { db, accountId, productId, stockOf, movements } = setup(10);
    db.$client.exec(
      "CREATE TRIGGER fail_insert BEFORE INSERT ON stock_movements BEGIN SELECT RAISE(ABORT, 'forced failure'); END",
    );
    expect(() => recordMovement(db, productId, accountId, "receipt", 5, null, NOW)).toThrow(
      /forced failure/,
    );
    expect(stockOf()).toBe(10);
    expect(movements()).toHaveLength(0);
  });

  // The update runs before the insert, so when it fails no movement was ever
  // written. This test shows that a failed update leaves nothing behind. It does
  // not prove the transaction: that is done by "rolls back the Stock level when
  // the movement insert fails" (Receipt and Write-off), where the quantity is
  // already changed when the insert fails and must come back.
  it("stores no movement and keeps the Stock level when the Stock level update fails", () => {
    const { db, accountId, productId, stockOf, movements } = setup(10);
    db.$client.exec(
      "CREATE TRIGGER fail_update BEFORE UPDATE OF quantity ON products BEGIN SELECT RAISE(ABORT, 'forced failure'); END",
    );
    expect(() => recordMovement(db, productId, accountId, "receipt", 5, null, NOW)).toThrow(
      /forced failure/,
    );
    expect(stockOf()).toBe(10);
    expect(movements()).toHaveLength(0);
  });
});

describe("recordMovement (write-off)", () => {
  it("lowers the Stock level and stores a write_off movement", () => {
    const { db, accountId, productId, stockOf, movements } = setup(10);
    const result = recordMovement(db, productId, accountId, "write_off", 4, "broken", NOW + 3);
    expect(result).toEqual({
      ok: true,
      movement: {
        id: expect.any(Number),
        productId,
        kind: "write_off",
        quantity: 4,
        note: "broken",
        recordedBy: { id: accountId, username: "mia" },
        createdAt: NOW + 3,
      },
      stockLevel: 6,
    });
    expect(stockOf()).toBe(6);
    expect(movements()).toHaveLength(1);
  });

  it("accepts a Write-off equal to the Stock level and leaves 0", () => {
    const { db, accountId, productId, stockOf } = setup(10);
    expect(recordMovement(db, productId, accountId, "write_off", 10, null, NOW)).toMatchObject({
      ok: true,
      stockLevel: 0,
    });
    expect(stockOf()).toBe(0);
  });

  it("refuses a Write-off larger than the Stock level and changes nothing", () => {
    const { db, accountId, productId, stockOf, movements } = setup(10);
    expect(recordMovement(db, productId, accountId, "write_off", 11, null, NOW)).toEqual({
      ok: false,
      reason: "insufficient_stock",
      available: 10,
    });
    expect(stockOf()).toBe(10);
    expect(movements()).toHaveLength(0);
  });

  it("refuses any Write-off of a Product with Stock level 0", () => {
    const { db, accountId, productId } = setup();
    expect(recordMovement(db, productId, accountId, "write_off", 1, null, NOW)).toEqual({
      ok: false,
      reason: "insufficient_stock",
      available: 0,
    });
  });

  it("answers not_found for an unknown Product", () => {
    const { db, accountId } = setup(10);
    expect(recordMovement(db, 999, accountId, "write_off", 1, null, NOW)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("rolls back the Stock level when the movement insert fails", () => {
    const { db, accountId, productId, stockOf, movements } = setup(10);
    db.$client.exec(
      "CREATE TRIGGER fail_insert BEFORE INSERT ON stock_movements BEGIN SELECT RAISE(ABORT, 'forced failure'); END",
    );
    expect(() => recordMovement(db, productId, accountId, "write_off", 4, null, NOW)).toThrow(
      /forced failure/,
    );
    expect(stockOf()).toBe(10);
    expect(movements()).toHaveLength(0);
  });

  it("holds when a competing Write-off lands between the check and the write", () => {
    const dir = mkdtempSync(join(tmpdir(), "inv-"));
    const a = createDb(join(dir, "t.db"));
    runMigrations(a);
    const b = createDb(join(dir, "t.db"));
    b.$client.pragma("busy_timeout = 0");
    try {
      const accountId = insertAccount(a, { username: "mia", role: "manager" });
      const productId = a
        .insert(products)
        .values({ sku: "a-1", name: "n", unit: "pcs", quantity: 10, createdAt: NOW, updatedAt: NOW })
        .returning({ id: products.id })
        .get().id;
      let competing: string | undefined;
      // A writes off 8. In the gap after A's check, the other connection writes off 8 too.
      const first = recordMovement(a, productId, accountId, "write_off", 8, null, NOW, {
        afterCheck: () => {
          try {
            recordMovement(b, productId, accountId, "write_off", 8, null, NOW);
            competing = "applied";
          } catch (e) {
            competing = (e as { code?: string }).code;
          }
        },
      });
      expect(first).toMatchObject({ ok: true, stockLevel: 2 });
      // The write lock was held, so the competing Write-off could not start.
      expect(competing).toBe("SQLITE_BUSY");
      // Retried after A committed, it sees the new Stock level and is refused.
      expect(recordMovement(b, productId, accountId, "write_off", 8, null, NOW)).toEqual({
        ok: false,
        reason: "insufficient_stock",
        available: 2,
      });
      expect(a.select().from(products).get()!.quantity).toBe(2);
      expect(a.select().from(stockMovements).all()).toHaveLength(1);
    } finally {
      a.$client.close();
      b.$client.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps the Stock level equal to Receipts minus Write-offs over a mixed series", () => {
    const { db, accountId, productId, stockOf, movements } = setup();
    const series: Array<["receipt" | "write_off", number]> = [
      ["receipt", 100],
      ["write_off", 30],
      ["write_off", 80], // refused
      ["receipt", 1_000_000_000], // refused: over the limit
      ["write_off", 70],
      ["receipt", 5],
      ["write_off", 6], // refused
      ["write_off", 5],
      ["receipt", 12],
    ];
    for (const [kind, quantity] of series) {
      recordMovement(db, productId, accountId, kind, quantity, null, NOW);
    }
    const sum = (kind: string) =>
      movements()
        .filter((m) => m.kind === kind)
        .reduce((total, m) => total + m.quantity, 0);
    expect(movements()).toHaveLength(6);
    expect(sum("receipt") - sum("write_off")).toBe(12);
    expect(stockOf()).toBe(12);
  });
});
