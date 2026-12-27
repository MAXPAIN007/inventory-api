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

function setup(stock = 10) {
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
    .values({ sku: "a-1", name: "n", unit: "pcs", quantity: stock, createdAt: NOW, updatedAt: NOW })
    .returning({ id: products.id })
    .get().id;
  const stockOf = () => db.select().from(products).where(eq(products.id, productId)).get()!.quantity;
  const movements = () => db.select().from(stockMovements).all();
  const writeOff = (cookie: string, body: unknown, id: number | string = productId) =>
    request(app).post(`/products/${id}/write-offs`).set("Cookie", cookie).send(body as never);
  return { db, clock, app, cookieFor, accounts, productId, stockOf, movements, writeOff };
}

describe("access control of POST /products/:id/write-offs", () => {
  it("answers 401 to an anonymous caller", async () => {
    const { app, productId } = setup();
    const res = await request(app)
      .post(`/products/${productId}/write-offs`)
      .send({ quantity: 1 })
      .expect(401);
    expect(res.body).toEqual({ error: "unauthorized" });
  });

  it("answers 403 to a viewer and records nothing", async () => {
    const { cookieFor, writeOff, movements, stockOf } = setup();
    const res = await writeOff(cookieFor("viewer"), { quantity: 1 }).expect(403);
    expect(res.body).toEqual({ error: "forbidden" });
    expect(movements()).toHaveLength(0);
    expect(stockOf()).toBe(10);
  });

  it.each(["admin", "manager"] as const)("lets a %s record a Write-off", async (role) => {
    const { cookieFor, writeOff } = setup();
    await writeOff(cookieFor(role), { quantity: 1 }).expect(201);
  });
});

describe("POST /products/:id/write-offs", () => {
  it("returns the movement and the new Stock level", async () => {
    const { cookieFor, writeOff, accounts, productId, clock, stockOf } = setup();
    clock.now = NOW + 4000;
    const res = await writeOff(cookieFor("manager"), { quantity: 4, note: "broken" }).expect(201);
    expect(res.body).toEqual({
      movement: {
        id: expect.any(Number),
        productId,
        kind: "write_off",
        quantity: 4,
        note: "broken",
        recordedBy: { id: accounts.manager, username: "manager" },
        createdAt: NOW + 4000,
      },
      stockLevel: 6,
    });
    expect(stockOf()).toBe(6);
  });

  it("accepts a Write-off equal to the Stock level and leaves 0", async () => {
    const { cookieFor, writeOff, stockOf } = setup();
    const res = await writeOff(cookieFor("admin"), { quantity: 10 }).expect(201);
    expect(res.body.stockLevel).toBe(0);
    expect(stockOf()).toBe(0);
  });

  it("refuses a Write-off larger than the Stock level and reports what is available", async () => {
    const { cookieFor, writeOff, stockOf, movements } = setup();
    const res = await writeOff(cookieFor("admin"), { quantity: 11 }).expect(409);
    expect(res.body).toEqual({ error: "insufficient_stock", available: 10 });
    expect(stockOf()).toBe(10);
    expect(movements()).toHaveLength(0);
  });

  it("takes the recorder from the Session, not from the body", async () => {
    const { cookieFor, writeOff, accounts } = setup();
    const res = await writeOff(cookieFor("manager"), { quantity: 1 }).expect(201);
    expect(res.body.movement.recordedBy.id).toBe(accounts.manager);
    const bad = await writeOff(cookieFor("manager"), { quantity: 1, recordedBy: 1 }).expect(400);
    expect(bad.body).toEqual({ error: "invalid_request" });
  });

  it.each([
    ["time field", { quantity: 1, createdAt: 1 }],
    ["missing quantity", {}],
    ["string quantity", { quantity: "5" }],
    ["fractional quantity", { quantity: 1.5 }],
    ["zero quantity", { quantity: 0 }],
    ["negative quantity", { quantity: -1 }],
    ["quantity over the limit", { quantity: 1_000_000_001 }],
    ["note too long", { quantity: 1, note: "n".repeat(501) }],
    ["note of wrong type", { quantity: 1, note: 5 }],
  ])("answers 400 for %s", async (_name, body) => {
    const { cookieFor, writeOff, movements, stockOf } = setup();
    const res = await writeOff(cookieFor("admin"), body).expect(400);
    expect(res.body).toEqual({ error: "invalid_request" });
    expect(movements()).toHaveLength(0);
    expect(stockOf()).toBe(10);
  });

  it("stores an empty note as null", async () => {
    const { cookieFor, writeOff } = setup();
    const res = await writeOff(cookieFor("admin"), { quantity: 1, note: "" }).expect(201);
    expect(res.body.movement.note).toBeNull();
  });

  it("answers 415 for a body that is not JSON", async () => {
    const { app, cookieFor, productId } = setup();
    const res = await request(app)
      .post(`/products/${productId}/write-offs`)
      .set("Cookie", cookieFor("admin"))
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(415);
    expect(res.body).toEqual({ error: "unsupported_media_type" });
  });

  it.each(["999", "0", "-1", "abc", "1.5"])("answers 404 for the Product id %s", async (id) => {
    const { cookieFor, writeOff } = setup();
    const res = await writeOff(cookieFor("admin"), { quantity: 1 }, id).expect(404);
    expect(res.body).toEqual({ error: "not_found" });
  });

  it("leaves the Stock level and the movements unchanged when storing the movement fails", async () => {
    const { db, cookieFor, writeOff, stockOf, movements } = setup();
    const cookie = cookieFor("admin");
    await writeOff(cookie, { quantity: 3 }).expect(201);
    db.$client.exec(
      "CREATE TRIGGER fail_insert BEFORE INSERT ON stock_movements BEGIN SELECT RAISE(ABORT, 'forced failure'); END",
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await writeOff(cookie, { quantity: 5 }).expect(500);
      expect(res.body).toEqual({ error: "internal_error" });
    } finally {
      log.mockRestore();
    }
    expect(stockOf()).toBe(7);
    expect(movements()).toHaveLength(1);
  });

  it("keeps the Stock level consistent over a mixed series of requests", async () => {
    const { cookieFor, app, productId, stockOf, movements } = setup(0);
    const cookie = cookieFor("manager");
    const post = (path: string, quantity: number) =>
      request(app).post(`/products/${productId}/${path}`).set("Cookie", cookie).send({ quantity });
    await post("receipts", 50).expect(201);
    await post("write-offs", 20).expect(201);
    await post("write-offs", 40).expect(409);
    await post("receipts", 1_000_000_000).expect(409);
    await post("write-offs", 30).expect(201);
    await post("receipts", 7).expect(201);
    const sum = (kind: string) =>
      movements()
        .filter((m) => m.kind === kind)
        .reduce((total, m) => total + m.quantity, 0);
    expect(sum("receipt") - sum("write_off")).toBe(7);
    expect(stockOf()).toBe(7);
  });
});
