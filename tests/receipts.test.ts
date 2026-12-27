import { eq } from "drizzle-orm";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { products, stockMovements } from "../src/db/schema.js";
import {
  createClock,
  insertAccount,
  insertSession,
  NOW,
  testConfig,
  testHashing,
} from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

type R = "admin" | "manager" | "viewer";

function setup() {
  const db = createTestDb();
  const clock = createClock();
  const app = createApp(db, { config: testConfig, clock, hashing: testHashing });
  const accounts: Record<string, number> = {};
  const cookieFor = (role: R) => {
    accounts[role] ??= insertAccount(db, { username: role, role });
    return `sid=${insertSession(db, accounts[role])}`;
  };
  const productId = db
    .insert(products)
    .values({ sku: "a-1", name: "n", unit: "pcs", createdAt: NOW, updatedAt: NOW })
    .returning({ id: products.id })
    .get().id;
  const stockOf = () => db.select().from(products).where(eq(products.id, productId)).get()!.quantity;
  const movements = () => db.select().from(stockMovements).all();
  const receipt = (cookie: string, body: unknown, id: number | string = productId) =>
    request(app).post(`/products/${id}/receipts`).set("Cookie", cookie).send(body as never);
  return { db, clock, app, cookieFor, accounts, productId, stockOf, movements, receipt };
}

describe("access control of POST /products/:id/receipts", () => {
  it("answers 401 to an anonymous caller", async () => {
    const { app, productId } = setup();
    const res = await request(app).post(`/products/${productId}/receipts`).send({ quantity: 1 }).expect(401);
    expect(res.body).toEqual({ error: "unauthorized" });
  });

  it("answers 403 to a viewer and records nothing", async () => {
    const { cookieFor, receipt, movements, stockOf } = setup();
    const res = await receipt(cookieFor("viewer"), { quantity: 1 }).expect(403);
    expect(res.body).toEqual({ error: "forbidden" });
    expect(movements()).toHaveLength(0);
    expect(stockOf()).toBe(0);
  });

  it.each(["admin", "manager"] as const)("lets a %s record a Receipt", async (role) => {
    const { cookieFor, receipt } = setup();
    await receipt(cookieFor(role), { quantity: 1 }).expect(201);
  });

  it("checks the Role before the media type", async () => {
    const { app, cookieFor, productId } = setup();
    await request(app)
      .post(`/products/${productId}/receipts`)
      .set("Cookie", cookieFor("viewer"))
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(403);
  });
});

describe("POST /products/:id/receipts", () => {
  it("returns the movement and the new Stock level", async () => {
    const { cookieFor, receipt, accounts, productId, clock } = setup();
    clock.now = NOW + 4000;
    const res = await receipt(cookieFor("manager"), { quantity: 5, note: "inv-1" }).expect(201);
    expect(res.body).toEqual({
      movement: {
        id: expect.any(Number),
        productId,
        kind: "receipt",
        quantity: 5,
        note: "inv-1",
        recordedBy: { id: accounts.manager, username: "manager" },
        createdAt: NOW + 4000,
      },
      stockLevel: 5,
    });
  });

  it("adds up over several Receipts and stores each movement", async () => {
    const { cookieFor, receipt, stockOf, movements } = setup();
    const cookie = cookieFor("admin");
    await receipt(cookie, { quantity: 5 }).expect(201);
    const res = await receipt(cookie, { quantity: 7 }).expect(201);
    expect(res.body.stockLevel).toBe(12);
    expect(stockOf()).toBe(12);
    expect(movements().map((m) => m.quantity)).toEqual([5, 7]);
  });

  it("stores a missing note and an empty note as null", async () => {
    const { cookieFor, receipt, movements } = setup();
    const cookie = cookieFor("admin");
    const a = await receipt(cookie, { quantity: 1 }).expect(201);
    const b = await receipt(cookie, { quantity: 1, note: "" }).expect(201);
    expect(a.body.movement.note).toBeNull();
    expect(b.body.movement.note).toBeNull();
    expect(movements().map((m) => m.note)).toEqual([null, null]);
  });

  it("takes the recorder from the Session, not from the body", async () => {
    const { cookieFor, receipt, accounts } = setup();
    const res = await receipt(cookieFor("manager"), { quantity: 1 }).expect(201);
    expect(res.body.movement.recordedBy.id).toBe(accounts.manager);
  });

  it.each([
    ["recordedBy", { recordedBy: 1 }],
    ["recorded_by", { recorded_by: 1 }],
    ["createdAt", { createdAt: 1 }],
    ["kind", { kind: "write_off" }],
    ["productId", { productId: 2 }],
  ])("answers 400 for the body field %s", async (_name, extra) => {
    const { cookieFor, receipt, movements } = setup();
    const res = await receipt(cookieFor("admin"), { quantity: 1, ...extra }).expect(400);
    expect(res.body).toEqual({ error: "invalid_request" });
    expect(movements()).toHaveLength(0);
  });

  it.each([
    ["missing quantity", {}],
    ["string quantity", { quantity: "5" }],
    ["fractional quantity", { quantity: 1.5 }],
    ["zero quantity", { quantity: 0 }],
    ["negative quantity", { quantity: -1 }],
    ["quantity over the limit", { quantity: 1_000_000_001 }],
    ["null quantity", { quantity: null }],
    ["boolean quantity", { quantity: true }],
    ["note of wrong type", { quantity: 1, note: 5 }],
    ["null note", { quantity: 1, note: null }],
    ["note too long", { quantity: 1, note: "n".repeat(501) }],
    ["array body", [{ quantity: 1 }]],
    ["null body", null],
  ])("answers 400 for %s", async (_name, body) => {
    const { cookieFor, receipt, movements, stockOf } = setup();
    const res = await receipt(cookieFor("admin"), body).expect(400);
    expect(res.body).toEqual({ error: "invalid_request" });
    expect(movements()).toHaveLength(0);
    expect(stockOf()).toBe(0);
  });

  it("accepts the largest quantity and the longest note", async () => {
    const { cookieFor, receipt } = setup();
    const res = await receipt(cookieFor("admin"), {
      quantity: 1_000_000_000,
      note: "n".repeat(500),
    }).expect(201);
    expect(res.body.stockLevel).toBe(1_000_000_000);
  });

  it("answers 400 for a request without a body", async () => {
    const { app, cookieFor, productId } = setup();
    await request(app)
      .post(`/products/${productId}/receipts`)
      .set("Cookie", cookieFor("admin"))
      .expect(400);
  });

  it("answers 415 for a body that is not JSON", async () => {
    const { app, cookieFor, productId } = setup();
    const res = await request(app)
      .post(`/products/${productId}/receipts`)
      .set("Cookie", cookieFor("admin"))
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(415);
    expect(res.body).toEqual({ error: "unsupported_media_type" });
  });

  it("answers 413 for a body over 10 KB", async () => {
    const { cookieFor, receipt } = setup();
    const res = await receipt(cookieFor("admin"), { quantity: 1, note: "n".repeat(11_000) }).expect(413);
    expect(res.body).toEqual({ error: "payload_too_large" });
  });

  it.each(["999", "0", "-1", "abc", "1.5", "99999999999999999999"])(
    "answers 404 for the Product id %s",
    async (id) => {
      const { cookieFor, receipt, movements } = setup();
      const res = await receipt(cookieFor("admin"), { quantity: 1 }, id).expect(404);
      expect(res.body).toEqual({ error: "not_found" });
      expect(movements()).toHaveLength(0);
    },
  );

  it("answers 409 for a Receipt over the limit and changes nothing", async () => {
    const { cookieFor, receipt, stockOf, movements } = setup();
    const cookie = cookieFor("admin");
    await receipt(cookie, { quantity: 1_000_000_000 }).expect(201);
    const res = await receipt(cookie, { quantity: 1 }).expect(409);
    expect(res.body).toEqual({ error: "quantity_limit_exceeded" });
    expect(stockOf()).toBe(1_000_000_000);
    expect(movements()).toHaveLength(1);
  });

  it("leaves the Stock level and the movements unchanged when storing the movement fails", async () => {
    const { db, cookieFor, receipt, stockOf, movements } = setup();
    const cookie = cookieFor("admin");
    await receipt(cookie, { quantity: 3 }).expect(201);
    db.$client.exec(
      "CREATE TRIGGER fail_insert BEFORE INSERT ON stock_movements BEGIN SELECT RAISE(ABORT, 'forced failure'); END",
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await receipt(cookie, { quantity: 5 }).expect(500);
      expect(res.body).toEqual({ error: "internal_error" });
    } finally {
      log.mockRestore();
    }
    expect(stockOf()).toBe(3);
    expect(movements()).toHaveLength(1);
  });

  it("does not show the Stock level in the Product view", async () => {
    const { cookieFor, receipt, productId, app } = setup();
    await receipt(cookieFor("admin"), { quantity: 9 }).expect(201);
    const res = await request(app)
      .get(`/products/${productId}`)
      .set("Cookie", cookieFor("viewer"))
      .expect(200);
    expect(res.body).not.toHaveProperty("quantity");
  });
});
