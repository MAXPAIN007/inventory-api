import { describe, expect, it } from "vitest";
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

  it("rolls back the movement when the Stock level update fails", () => {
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
