import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { products, users } from "../src/db/schema.js";
import { eq } from "drizzle-orm";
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
  const cookieFor = (name: string, role: R = "manager") => {
    ids[name] ??= insertAccount(db, { username: name, role });
    return `sid=${insertSession(db, ids[name])}`;
  };
  const newProduct = (sku: string) =>
    db
      .insert(products)
      .values({ sku, name: sku, unit: "pcs", createdAt: NOW, updatedAt: NOW })
      .returning({ id: products.id })
      .get().id;
  const record = (cookie: string, productId: number, path: "receipts" | "write-offs", quantity: number, note?: string) =>
    request(app)
      .post(`/products/${productId}/${path}`)
      .set("Cookie", cookie)
      .send(note === undefined ? { quantity } : { quantity, note })
      .expect(201);
  const history = (cookie: string, productId: number | string, query = "") =>
    request(app).get(`/products/${productId}/movements${query}`).set("Cookie", cookie);
  return { db, clock, app, ids, cookieFor, newProduct, record, history };
}

describe("GET /products/:id/movements", () => {
  it("answers 401 to an anonymous caller", async () => {
    const { app } = setup();
    const res = await request(app).get("/products/1/movements").expect(401);
    expect(res.body).toEqual({ error: "unauthorized" });
  });

  it("lists movements newest first, for a viewer, with the recorder of each", async () => {
    const { cookieFor, newProduct, record, history, ids, clock } = setup();
    const p = newProduct("a-1");
    clock.now = NOW + 1;
    await record(cookieFor("ann"), p, "receipts", 10, "inv-1");
    clock.now = NOW + 2;
    await record(cookieFor("bob", "admin"), p, "write-offs", 3);
    const res = await history(cookieFor("vic", "viewer"), p).expect(200);
    expect(res.body).toEqual({
      items: [
        {
          id: 2,
          productId: p,
          kind: "write_off",
          quantity: 3,
          note: null,
          recordedBy: { id: ids.bob, username: "bob" },
          createdAt: NOW + 2,
        },
        {
          id: 1,
          productId: p,
          kind: "receipt",
          quantity: 10,
          note: "inv-1",
          recordedBy: { id: ids.ann, username: "ann" },
          createdAt: NOW + 1,
        },
      ],
      total: 2,
    });
  });

  it("returns an empty list and total 0 for a Product with no movements", async () => {
    const { cookieFor, newProduct, history } = setup();
    const res = await history(cookieFor("vic", "viewer"), newProduct("a-1")).expect(200);
    expect(res.body).toEqual({ items: [], total: 0 });
  });

  it("shows only the movements of the requested Product", async () => {
    const { cookieFor, newProduct, record, history } = setup();
    const a = newProduct("a-1");
    const b = newProduct("b-1");
    const cookie = cookieFor("ann");
    await record(cookie, a, "receipts", 1);
    await record(cookie, b, "receipts", 2);
    await record(cookie, b, "receipts", 3);
    const res = await history(cookie, b).expect(200);
    expect(res.body.total).toBe(2);
    expect(res.body.items.map((m: { quantity: number }) => m.quantity)).toEqual([3, 2]);
  });

  it("still shows a recorder whose Account was later deactivated", async () => {
    const { db, cookieFor, newProduct, record, history, ids } = setup();
    const p = newProduct("a-1");
    await record(cookieFor("ann"), p, "receipts", 1);
    db.update(users).set({ isActive: 0 }).where(eq(users.id, ids.ann!)).run();
    const res = await history(cookieFor("vic", "viewer"), p).expect(200);
    expect(res.body.items[0].recordedBy).toEqual({ id: ids.ann, username: "ann" });
  });

  describe("paging", () => {
    async function withMovements(count: number) {
      const ctx = setup();
      const p = ctx.newProduct("a-1");
      const cookie = ctx.cookieFor("ann");
      for (let i = 1; i <= count; i++) await ctx.record(cookie, p, "receipts", i);
      return { ...ctx, p, cookie };
    }
    const quantities = (body: { items: Array<{ quantity: number }> }) =>
      body.items.map((m) => m.quantity);

    it("returns a page that crosses the limit and the total of all movements", async () => {
      const { history, p, cookie } = await withMovements(5);
      const res = await history(cookie, p, "?limit=2&offset=1").expect(200);
      expect(quantities(res.body)).toEqual([4, 3]);
      expect(res.body.total).toBe(5);
    });

    it("returns the short last page and an empty page past the end", async () => {
      const { history, p, cookie } = await withMovements(5);
      expect(quantities((await history(cookie, p, "?limit=2&offset=4").expect(200)).body)).toEqual([1]);
      const past = await history(cookie, p, "?offset=99").expect(200);
      expect(past.body).toEqual({ items: [], total: 5 });
    });

    it("defaults the limit to 50", async () => {
      const { history, p, cookie } = await withMovements(52);
      const res = await history(cookie, p).expect(200);
      expect(res.body.items).toHaveLength(50);
      expect(res.body.total).toBe(52);
    });

    it("accepts the maximum limit of 200", async () => {
      const { history, p, cookie } = await withMovements(3);
      await history(cookie, p, "?limit=200").expect(200);
    });

    it.each([
      "?limit=0",
      "?limit=201",
      "?limit=-1",
      "?limit=1.5",
      "?limit=abc",
      "?limit=",
      "?limit=1e2",
      "?limit=1&limit=2",
      "?offset=-1",
      "?offset=1.5",
      "?offset=abc",
      "?offset=",
      "?offset=99999999999999999999",
    ])("answers 400 for %s", async (query) => {
      const { history, p, cookie } = await withMovements(1);
      const res = await history(cookie, p, query).expect(400);
      expect(res.body).toEqual({ error: "invalid_request" });
    });
  });

  it.each(["999", "0", "-1", "abc", "1.5", "99999999999999999999"])(
    "answers 404 for the Product id %s",
    async (id) => {
      const { cookieFor, history } = setup();
      const res = await history(cookieFor("vic", "viewer"), id).expect(404);
      expect(res.body).toEqual({ error: "not_found" });
    },
  );
});
