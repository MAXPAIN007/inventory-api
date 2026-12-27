import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  createClock,
  insertAccount,
  insertSession,
  testConfig,
  testHashing,
} from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

type R = "admin" | "manager" | "viewer";

function setup() {
  const db = createTestDb();
  const app = createApp(db, { config: testConfig, clock: createClock(), hashing: testHashing });
  const ids: Record<string, number> = {};
  const cookieFor = (role: R) => {
    ids[role] ??= insertAccount(db, { username: role, role });
    return `sid=${insertSession(db, ids[role])}`;
  };
  const create = async (sku: string, name = sku, unit = "pcs") => {
    const res = await request(app)
      .post("/products")
      .set("Cookie", cookieFor("admin"))
      .send({ sku, name, unit })
      .expect(201);
    return res.body.id as number;
  };
  const move = (id: number, path: "receipts" | "write-offs", quantity: number) =>
    request(app).post(`/products/${id}/${path}`).set("Cookie", cookieFor("manager")).send({ quantity });
  const stock = (role: R = "viewer") => request(app).get("/stock").set("Cookie", cookieFor(role));
  return { app, create, move, stock, cookieFor };
}

describe("GET /stock", () => {
  it("answers 401 to an anonymous caller", async () => {
    const { app } = setup();
    const res = await request(app).get("/stock").expect(401);
    expect(res.body).toEqual({ error: "unauthorized" });
  });

  it.each(["admin", "manager", "viewer"] as const)("lets a %s read", async (role) => {
    const { stock } = setup();
    await stock(role).expect(200);
  });

  it("returns an empty list when there are no Products", async () => {
    const { stock } = setup();
    const res = await stock().expect(200);
    expect(res.body).toEqual({ items: [] });
  });

  it("shows a Product with no movements with a quantity of 0", async () => {
    const { create, stock } = setup();
    const id = await create("a-1", "Widget", "box");
    const res = await stock().expect(200);
    expect(res.body).toEqual({
      items: [{ id, sku: "a-1", name: "Widget", unit: "box", quantity: 0 }],
    });
  });

  it("lists several Products ordered by SKU, with the Stock level after mixed movements", async () => {
    const { create, move, stock } = setup();
    const b = await create("b-2");
    const a10 = await create("a-10");
    const a2 = await create("a-2");
    const last: Record<number, number> = {};
    for (const [id, path, quantity] of [
      [b, "receipts", 20],
      [a10, "receipts", 5],
      [b, "write-offs", 8],
      [a10, "write-offs", 5],
      [b, "receipts", 1],
    ] as const) {
      const res = await move(id, path, quantity).expect(201);
      last[id] = res.body.stockLevel;
    }
    const res = await stock().expect(200);
    expect(res.body.items.map((i: { sku: string }) => i.sku)).toEqual(["a-10", "a-2", "b-2"]);
    expect(res.body.items.map((i: { quantity: number }) => i.quantity)).toEqual([0, 0, 13]);
    // `quantity` equals the Stock level returned by the last movement of the Product.
    expect(res.body.items[0].quantity).toBe(last[a10]);
    expect(res.body.items[2].quantity).toBe(last[b]);
    expect(res.body.items[1].id).toBe(a2);
  });

  it("is not changed by a refused Write-off or a refused Receipt", async () => {
    const { create, move, stock } = setup();
    const id = await create("a-1");
    await move(id, "receipts", 5).expect(201);
    await move(id, "write-offs", 6).expect(409);
    await move(id, "receipts", 1_000_000_000).expect(409);
    const res = await stock().expect(200);
    expect(res.body.items[0].quantity).toBe(5);
  });

  it("has exactly the fields id, sku, name, unit and quantity", async () => {
    const { create, stock } = setup();
    await create("a-1");
    const res = await stock().expect(200);
    expect(Object.keys(res.body.items[0]).sort()).toEqual(["id", "name", "quantity", "sku", "unit"]);
  });

  it("leaves the Stock level out of GET /products", async () => {
    const { app, create, move, cookieFor } = setup();
    const id = await create("a-1");
    await move(id, "receipts", 5).expect(201);
    const res = await request(app).get("/products").set("Cookie", cookieFor("viewer")).expect(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).not.toHaveProperty("quantity");
  });
});
