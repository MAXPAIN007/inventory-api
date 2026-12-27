import { eq } from "drizzle-orm";
import request from "supertest";
import { describe, expect, it } from "vitest";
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
  const ids: Record<string, number> = {};
  const cookieFor = (role: R) => {
    ids[role] ??= insertAccount(db, { username: role, role });
    return `sid=${insertSession(db, ids[role])}`;
  };
  const productId = db
    .insert(products)
    .values({ sku: "a-1", name: "Widget", unit: "pcs", createdAt: NOW, updatedAt: NOW })
    .returning({ id: products.id })
    .get().id;
  const row = () => db.select().from(products).where(eq(products.id, productId)).get()!;
  const patch = (cookie: string, body: unknown, id: number | string = productId) =>
    request(app).patch(`/products/${id}`).set("Cookie", cookie).send(body as never);
  const receipt = (quantity: number) =>
    request(app)
      .post(`/products/${productId}/receipts`)
      .set("Cookie", cookieFor("manager"))
      .send({ quantity })
      .expect(201);
  return { db, clock, app, cookieFor, productId, row, patch, receipt };
}

describe("access control of PATCH /products/:id", () => {
  it("answers 401 to an anonymous caller", async () => {
    const { app, productId } = setup();
    const res = await request(app).patch(`/products/${productId}`).send({ name: "x" }).expect(401);
    expect(res.body).toEqual({ error: "unauthorized" });
  });

  it.each(["manager", "viewer"] as const)("answers 403 to a %s and changes nothing", async (role) => {
    const { cookieFor, patch, row } = setup();
    const res = await patch(cookieFor(role), { name: "Changed" }).expect(403);
    expect(res.body).toEqual({ error: "forbidden" });
    expect(row()).toMatchObject({ name: "Widget", updatedAt: NOW });
  });

  it("lets an admin change a Product", async () => {
    const { cookieFor, patch } = setup();
    await patch(cookieFor("admin"), { name: "Changed" }).expect(200);
  });

  it("checks the Role before the media type", async () => {
    const { app, cookieFor, productId } = setup();
    await request(app)
      .patch(`/products/${productId}`)
      .set("Cookie", cookieFor("manager"))
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(403);
  });
});

describe("PATCH /products/:id", () => {
  it("changes the name and returns the view with a new updatedAt", async () => {
    const { cookieFor, patch, clock, productId } = setup();
    clock.now = NOW + 9000;
    const res = await patch(cookieFor("admin"), { name: "  Gadget  " }).expect(200);
    expect(res.body).toEqual({
      id: productId,
      sku: "a-1",
      name: "Gadget",
      unit: "pcs",
      createdAt: NOW,
      updatedAt: NOW + 9000,
    });
  });

  it("changes the unit of a Product with no movements, as sent", async () => {
    const { cookieFor, patch } = setup();
    const res = await patch(cookieFor("admin"), { unit: " Box " }).expect(200);
    expect(res.body.unit).toBe(" Box ");
  });

  it("changes the name and the unit together", async () => {
    const { cookieFor, patch, row } = setup();
    await patch(cookieFor("admin"), { name: "Gadget", unit: "kg" }).expect(200);
    expect(row()).toMatchObject({ name: "Gadget", unit: "kg" });
  });

  it("never changes the SKU", async () => {
    const { cookieFor, patch, row } = setup();
    await patch(cookieFor("admin"), { name: "Gadget" }).expect(200);
    expect(row().sku).toBe("a-1");
  });

  it.each([
    ["sku", { sku: "b-2" }],
    ["sku with a valid name", { name: "Gadget", sku: "a-1" }],
    ["unknown field", { name: "Gadget", quantity: 5 }],
    ["only an unknown field", { color: "red" }],
    ["no field", {}],
    ["empty name", { name: "" }],
    ["blank name", { name: "   " }],
    ["name too long", { name: "n".repeat(201) }],
    ["name of wrong type", { name: 1 }],
    ["null name", { name: null }],
    ["empty unit", { unit: "" }],
    ["blank unit", { unit: "   " }],
    ["unit too long", { unit: "u".repeat(21) }],
    ["unit of wrong type", { unit: 1 }],
    ["valid name and invalid unit", { name: "Gadget", unit: "" }],
    ["array body", [{ name: "x" }]],
    ["null body", null],
  ])("answers 400 for %s and changes nothing", async (_name, body) => {
    const { cookieFor, patch, row } = setup();
    const res = await patch(cookieFor("admin"), body).expect(400);
    expect(res.body).toEqual({ error: "invalid_request" });
    expect(row()).toMatchObject({ sku: "a-1", name: "Widget", unit: "pcs", updatedAt: NOW });
  });

  it("answers 400 for a request without a body", async () => {
    const { app, cookieFor, productId } = setup();
    await request(app).patch(`/products/${productId}`).set("Cookie", cookieFor("admin")).expect(400);
  });

  it("accepts the maximum lengths", async () => {
    const { cookieFor, patch } = setup();
    await patch(cookieFor("admin"), { name: "n".repeat(200), unit: "u".repeat(20) }).expect(200);
  });

  it("answers 415 for a body that is not JSON", async () => {
    const { app, cookieFor, productId } = setup();
    const res = await request(app)
      .patch(`/products/${productId}`)
      .set("Cookie", cookieFor("admin"))
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(415);
    expect(res.body).toEqual({ error: "unsupported_media_type" });
  });

  it("answers 413 for a body over 10 KB", async () => {
    const { cookieFor, patch } = setup();
    const res = await patch(cookieFor("admin"), { name: "n".repeat(11_000) }).expect(413);
    expect(res.body).toEqual({ error: "payload_too_large" });
  });

  it.each(["999", "0", "-1", "abc", "1.5", "99999999999999999999"])(
    "answers 404 for the Product id %s",
    async (id) => {
      const { cookieFor, patch } = setup();
      const res = await patch(cookieFor("admin"), { name: "x" }, id).expect(404);
      expect(res.body).toEqual({ error: "not_found" });
    },
  );
});

describe("the Unit of measure lock", () => {
  it("refuses a change of unit after the first movement and changes nothing", async () => {
    const { cookieFor, patch, receipt, row } = setup();
    await receipt(5);
    const res = await patch(cookieFor("admin"), { name: "Gadget", unit: "kg" }).expect(409);
    expect(res.body).toEqual({ error: "unit_locked" });
    expect(row()).toMatchObject({ name: "Widget", unit: "pcs", updatedAt: NOW });
  });

  it("accepts the unit that is already stored, together with a new name", async () => {
    const { cookieFor, patch, receipt, clock, row } = setup();
    await receipt(5);
    clock.now = NOW + 5000;
    const res = await patch(cookieFor("admin"), { name: "Gadget", unit: "pcs" }).expect(200);
    expect(res.body).toMatchObject({ name: "Gadget", unit: "pcs", updatedAt: NOW + 5000 });
    expect(row().unit).toBe("pcs");
  });

  it("accepts the stored unit alone after a movement", async () => {
    const { cookieFor, patch, receipt } = setup();
    await receipt(5);
    await patch(cookieFor("admin"), { unit: "pcs" }).expect(200);
  });

  it("refuses a unit that differs only in letter case", async () => {
    const { cookieFor, patch, receipt } = setup();
    await receipt(5);
    await patch(cookieFor("admin"), { unit: "PCS" }).expect(409);
  });

  it("allows a change of name at any time, without touching the Stock level or the history", async () => {
    const { db, cookieFor, patch, receipt, row } = setup();
    await receipt(5);
    const before = db.select().from(stockMovements).all();
    await patch(cookieFor("admin"), { name: "Gadget" }).expect(200);
    expect(row()).toMatchObject({ name: "Gadget", quantity: 5 });
    expect(db.select().from(stockMovements).all()).toEqual(before);
  });

  it("allows a change of unit again while there are still no movements", async () => {
    const { cookieFor, patch, row } = setup();
    await patch(cookieFor("admin"), { unit: "kg" }).expect(200);
    await patch(cookieFor("admin"), { unit: "box" }).expect(200);
    expect(row().unit).toBe("box");
  });

  it("locks the unit after a Write-off too", async () => {
    const { app, cookieFor, patch, receipt } = setup();
    await receipt(5);
    await request(app)
      .post("/products/1/write-offs")
      .set("Cookie", cookieFor("manager"))
      .send({ quantity: 5 })
      .expect(201);
    await patch(cookieFor("admin"), { unit: "kg" }).expect(409);
  });
});
