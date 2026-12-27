import request from "supertest";
import { describe, expect, it } from "vitest";
import { createTestApp, insertProduct } from "./helpers/app.js";

const LONE_HIGH = "\ud800";
const LONE_LOW = "\udc00";

describe("text fields of Inventory", () => {
  describe("are refused when they hold a lone surrogate or a NUL", () => {
    const bad = [
      ["a lone high surrogate", LONE_HIGH],
      ["a lone low surrogate", LONE_LOW],
      ["a reversed surrogate pair", "\udc00\ud800"],
      ["a NUL", "a\u0000b"],
    ] as const;

    it.each(bad)("POST /products: sku with %s", async (_n, text) => {
      const { app, cookieFor, db } = createTestApp();
      await request(app)
        .post("/products")
        .set("Cookie", cookieFor("admin"))
        .send({ sku: `a${text}`, name: "n", unit: "u" })
        .expect(400);
      expect(db.$client.prepare("SELECT count(*) c FROM products").get()).toEqual({ c: 0 });
    });

    it.each(bad)("POST /products: name with %s", async (_n, text) => {
      const { app, cookieFor } = createTestApp();
      await request(app)
        .post("/products")
        .set("Cookie", cookieFor("admin"))
        .send({ sku: "a-1", name: `n${text}`, unit: "u" })
        .expect(400);
    });

    it.each(bad)("POST /products: unit with %s", async (_n, text) => {
      const { app, cookieFor } = createTestApp();
      await request(app)
        .post("/products")
        .set("Cookie", cookieFor("admin"))
        .send({ sku: "a-1", name: "n", unit: `u${text}` })
        .expect(400);
    });

    it.each(bad)("PATCH /products/:id: name and unit with %s", async (_n, text) => {
      const { app, cookieFor, db } = createTestApp();
      const id = insertProduct(db);
      const cookie = cookieFor("admin");
      await request(app).patch(`/products/${id}`).set("Cookie", cookie).send({ name: `n${text}` }).expect(400);
      await request(app).patch(`/products/${id}`).set("Cookie", cookie).send({ unit: `u${text}` }).expect(400);
      expect(db.$client.prepare("SELECT name, unit FROM products").get()).toEqual({
        name: "Widget",
        unit: "pcs",
      });
    });

    it.each(bad)("receipts and write-offs: note with %s", async (_n, text) => {
      const { app, cookieFor, db } = createTestApp();
      const id = insertProduct(db, { quantity: 5 });
      const cookie = cookieFor("admin");
      for (const path of ["receipts", "write-offs"]) {
        await request(app)
          .post(`/products/${id}/${path}`)
          .set("Cookie", cookie)
          .send({ quantity: 1, note: `x${text}` })
          .expect(400);
      }
      expect(db.$client.prepare("SELECT count(*) c FROM stock_movements").get()).toEqual({ c: 0 });
      expect(db.$client.prepare("SELECT quantity FROM products").get()).toEqual({ quantity: 5 });
    });
  });

  describe("keep valid values exactly as sent", () => {
    it("accepts a valid surrogate pair (an emoji) in name and unit, and stores the unit as sent", async () => {
      const { app, cookieFor } = createTestApp();
      const res = await request(app)
        .post("/products")
        .set("Cookie", cookieFor("admin"))
        .send({ sku: "a-1", name: "Box 😀", unit: " 😀 " })
        .expect(201);
      expect(res.body).toMatchObject({ name: "Box 😀", unit: " 😀 " });
    });

    it("stores a note with new lines, tabs and an emoji as sent", async () => {
      const { app, cookieFor, db } = createTestApp();
      const id = insertProduct(db);
      const note = "inv-1\n\tline two 😀 ";
      const res = await request(app)
        .post(`/products/${id}/receipts`)
        .set("Cookie", cookieFor("admin"))
        .send({ quantity: 1, note })
        .expect(201);
      expect(res.body.movement.note).toBe(note);
    });
  });
});
