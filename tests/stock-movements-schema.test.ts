import { describe, expect, it } from "vitest";
import { insertAccount } from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

function setup() {
  const db = createTestDb();
  const accountId = insertAccount(db);
  db.$client
    .prepare(
      "INSERT INTO products (sku, name, unit, created_at, updated_at) VALUES ('a-1', 'n', 'pcs', 1, 1)",
    )
    .run();
  const insert = (
    values: { productId?: number; kind?: string; quantity?: number; recordedBy?: number } = {},
  ) =>
    db.$client
      .prepare(
        "INSERT INTO stock_movements (product_id, kind, quantity, recorded_by, created_at) VALUES (?, ?, ?, ?, 1)",
      )
      .run(
        values.productId ?? 1,
        values.kind ?? "receipt",
        values.quantity ?? 5,
        values.recordedBy ?? accountId,
      );
  return { db, accountId, insert };
}

describe("stock_movements constraints", () => {
  it("accepts a valid movement and stores a missing note as NULL", () => {
    const { db, insert } = setup();
    insert();
    const row = db.$client.prepare("SELECT note FROM stock_movements").get() as { note: unknown };
    expect(row.note).toBeNull();
  });

  it.each(["receipt", "write_off"])("accepts the kind %s", (kind) => {
    const { insert } = setup();
    expect(() => insert({ kind })).not.toThrow();
  });

  it("rejects an unknown kind", () => {
    const { insert } = setup();
    expect(() => insert({ kind: "transfer" })).toThrow(/CHECK/);
  });

  it.each([0, -1, 1_000_000_001])("rejects a quantity of %i", (quantity) => {
    const { insert } = setup();
    expect(() => insert({ quantity })).toThrow(/CHECK/);
  });

  it.each([1, 1_000_000_000])("accepts a quantity of %i", (quantity) => {
    const { insert } = setup();
    expect(() => insert({ quantity })).not.toThrow();
  });

  it("rejects a movement for a missing Product", () => {
    const { insert } = setup();
    expect(() => insert({ productId: 999 })).toThrow(/FOREIGN KEY/);
  });

  it("rejects a movement recorded by a missing Account", () => {
    const { insert } = setup();
    expect(() => insert({ recordedBy: 999 })).toThrow(/FOREIGN KEY/);
  });

  it("refuses to delete a Product that has a movement", () => {
    const { db, insert } = setup();
    insert();
    expect(() => db.$client.prepare("DELETE FROM products").run()).toThrow(/FOREIGN KEY/);
  });

  it("refuses to delete an Account that recorded a movement", () => {
    const { db, insert } = setup();
    insert();
    expect(() => db.$client.prepare("DELETE FROM users").run()).toThrow(/FOREIGN KEY/);
  });

  it("indexes movements by product_id and id", () => {
    const { db } = setup();
    const cols = db.$client
      .prepare(
        "SELECT ii.name FROM pragma_index_list('stock_movements') il, pragma_index_info(il.name) ii WHERE il.origin = 'c' ORDER BY ii.seqno",
      )
      .all()
      .map((r) => (r as { name: string }).name);
    expect(cols).toEqual(["product_id", "id"]);
  });
});
