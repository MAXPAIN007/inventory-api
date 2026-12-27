import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { products } from "../src/db/schema.js";
import {
  createClock,
  insertAccount,
  insertSession,
  NOW,
  testConfig,
  testHashing,
} from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

function setup() {
  const db = createTestDb();
  const clock = createClock();
  const app = createApp(db, { config: testConfig, clock, hashing: testHashing });
  const cookieFor = (role: "admin" | "manager" | "viewer") =>
    `sid=${insertSession(db, insertAccount(db, { username: role, role }))}`;
  return { db, clock, app, cookieFor };
}

const valid = { sku: "ab-1", name: "Widget", unit: "pcs" };

describe("access control of /products", () => {
  it("answers 401 to an anonymous caller on every route", async () => {
    const { app } = setup();
    for (const req of [
      request(app).post("/products").send(valid),
      request(app).get("/products"),
      request(app).get("/products/1"),
    ]) {
      const res = await req.expect(401);
      expect(res.body).toEqual({ error: "unauthorized" });
    }
  });

  it("answers 403 to a viewer on POST and creates nothing", async () => {
    const { app, cookieFor, db } = setup();
    const res = await request(app)
      .post("/products")
      .set("Cookie", cookieFor("viewer"))
      .send(valid)
      .expect(403);
    expect(res.body).toEqual({ error: "forbidden" });
    expect(db.select().from(products).all()).toHaveLength(0);
  });

  it.each(["admin", "manager"] as const)("lets a %s create a Product", async (role) => {
    const { app, cookieFor } = setup();
    await request(app).post("/products").set("Cookie", cookieFor(role)).send(valid).expect(201);
  });

  it.each(["admin", "manager", "viewer"] as const)("lets a %s read", async (role) => {
    const { app, cookieFor } = setup();
    const cookie = cookieFor(role);
    await request(app).get("/products").set("Cookie", cookie).expect(200);
    await request(app).get("/products/1").set("Cookie", cookie).expect(404);
  });
});

describe("POST /products", () => {
  it("creates a Product and returns the view without the Stock level", async () => {
    const { app, cookieFor, clock } = setup();
    clock.now = NOW + 5000;
    const res = await request(app)
      .post("/products")
      .set("Cookie", cookieFor("manager"))
      .send(valid)
      .expect(201);
    expect(res.body).toEqual({
      id: expect.any(Number),
      sku: "ab-1",
      name: "Widget",
      unit: "pcs",
      createdAt: NOW + 5000,
      updatedAt: NOW + 5000,
    });
  });

  it("lower-cases the SKU, trims the name and keeps the unit as sent", async () => {
    const { app, cookieFor } = setup();
    const res = await request(app)
      .post("/products")
      .set("Cookie", cookieFor("admin"))
      .send({ sku: "AB-1", name: "  Widget  ", unit: "Box" })
      .expect(201);
    expect(res.body).toMatchObject({ sku: "ab-1", name: "Widget", unit: "Box" });
  });

  it.each([["ab-1"], ["AB-1"], ["aB-1"]])("rejects the duplicate SKU %s with 409", async (sku) => {
    const { app, cookieFor, db } = setup();
    const cookie = cookieFor("admin");
    await request(app).post("/products").set("Cookie", cookie).send(valid).expect(201);
    const res = await request(app)
      .post("/products")
      .set("Cookie", cookie)
      .send({ ...valid, sku })
      .expect(409);
    expect(res.body).toEqual({ error: "sku_taken" });
    expect(db.select().from(products).all()).toHaveLength(1);
  });

  it("allows two Products with the same name", async () => {
    const { app, cookieFor } = setup();
    const cookie = cookieFor("admin");
    await request(app).post("/products").set("Cookie", cookie).send(valid).expect(201);
    await request(app)
      .post("/products")
      .set("Cookie", cookie)
      .send({ ...valid, sku: "ab-2" })
      .expect(201);
  });

  it.each([
    ["missing sku", { name: "n", unit: "u" }],
    ["missing name", { sku: "a", unit: "u" }],
    ["missing unit", { sku: "a", name: "n" }],
    ["unknown field", { ...valid, quantity: 5 }],
    ["empty sku", { ...valid, sku: "" }],
    ["sku too long", { ...valid, sku: "a".repeat(65) }],
    ["sku with leading space", { ...valid, sku: " a" }],
    ["sku with trailing space", { ...valid, sku: "a " }],
    ["sku of wrong type", { ...valid, sku: 1 }],
    ["empty name", { ...valid, name: "" }],
    ["blank name", { ...valid, name: "   " }],
    ["name too long", { ...valid, name: "n".repeat(201) }],
    ["name of wrong type", { ...valid, name: 1 }],
    ["empty unit", { ...valid, unit: "" }],
    ["blank unit", { ...valid, unit: "   " }],
    ["unit of only tabs and line breaks", { ...valid, unit: "\t\n " }],
    ["unit too long", { ...valid, unit: "u".repeat(21) }],
    ["unit of wrong type", { ...valid, unit: 1 }],
    ["array body", [valid]],
    ["null body", null],
  ])("answers 400 for %s", async (_name, body) => {
    const { app, cookieFor, db } = setup();
    const res = await request(app)
      .post("/products")
      .set("Cookie", cookieFor("admin"))
      .send(body as never)
      .expect(400);
    expect(res.body).toEqual({ error: "invalid_request" });
    expect(db.select().from(products).all()).toHaveLength(0);
  });

  it("stores a valid unit without normalisation", async () => {
    const { app, cookieFor } = setup();
    const res = await request(app)
      .post("/products")
      .set("Cookie", cookieFor("admin"))
      .send({ ...valid, unit: " Pcs " })
      .expect(201);
    expect(res.body.unit).toBe(" Pcs ");
  });

  it("accepts the maximum lengths", async () => {
    const { app, cookieFor } = setup();
    await request(app)
      .post("/products")
      .set("Cookie", cookieFor("admin"))
      .send({ sku: "a".repeat(64), name: "n".repeat(200), unit: "u".repeat(20) })
      .expect(201);
  });

  it("answers 415 for a body that is not JSON", async () => {
    const { app, cookieFor } = setup();
    const res = await request(app)
      .post("/products")
      .set("Cookie", cookieFor("admin"))
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(415);
    expect(res.body).toEqual({ error: "unsupported_media_type" });
  });

  it("answers 413 for a body over 10 KB", async () => {
    const { app, cookieFor } = setup();
    const res = await request(app)
      .post("/products")
      .set("Cookie", cookieFor("admin"))
      .send({ ...valid, name: "n".repeat(11_000) })
      .expect(413);
    expect(res.body).toEqual({ error: "payload_too_large" });
  });

  it("answers 400 for malformed JSON", async () => {
    const { app, cookieFor } = setup();
    await request(app)
      .post("/products")
      .set("Cookie", cookieFor("admin"))
      .set("Content-Type", "application/json")
      .send("{bad")
      .expect(400);
  });

  it("checks the Role before the media type", async () => {
    const { app, cookieFor } = setup();
    await request(app)
      .post("/products")
      .set("Cookie", cookieFor("viewer"))
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(403);
  });
});

describe("GET /products", () => {
  it("returns an empty list when there are no Products", async () => {
    const { app, cookieFor } = setup();
    const res = await request(app).get("/products").set("Cookie", cookieFor("viewer")).expect(200);
    expect(res.body).toEqual({ items: [] });
  });

  it("lists Products ordered by SKU, without the Stock level", async () => {
    const { app, cookieFor } = setup();
    const admin = cookieFor("admin");
    for (const sku of ["b-2", "a-10", "a-2"]) {
      await request(app).post("/products").set("Cookie", admin).send({ ...valid, sku }).expect(201);
    }
    const res = await request(app).get("/products").set("Cookie", cookieFor("viewer")).expect(200);
    expect(res.body.items.map((p: { sku: string }) => p.sku)).toEqual(["a-10", "a-2", "b-2"]);
    for (const item of res.body.items) {
      expect(Object.keys(item).sort()).toEqual(
        ["createdAt", "id", "name", "sku", "unit", "updatedAt"],
      );
    }
  });
});

describe("GET /products/:id", () => {
  it("returns the Product view", async () => {
    const { app, cookieFor } = setup();
    const created = await request(app)
      .post("/products")
      .set("Cookie", cookieFor("admin"))
      .send(valid)
      .expect(201);
    const res = await request(app)
      .get(`/products/${created.body.id}`)
      .set("Cookie", cookieFor("viewer"))
      .expect(200);
    expect(res.body).toEqual(created.body);
  });

  it.each(["999", "0", "-1", "abc", "1.5", "1e3", "99999999999999999999"])(
    "answers 404 for the id %s",
    async (id) => {
      const { app, cookieFor } = setup();
      const res = await request(app)
        .get(`/products/${id}`)
        .set("Cookie", cookieFor("viewer"))
        .expect(404);
      expect(res.body).toEqual({ error: "not_found" });
    },
  );
});
