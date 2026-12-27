import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createDb } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { insertProduct } from "./helpers/app.js";
import {
  createClock,
  insertAccount,
  insertSession,
  testConfig,
  testHashing,
} from "./helpers/auth.js";

// A second connection holds the write lock while the app tries to write. The
// app connection waits 0 ms, so the lock failure is immediate.
describe("a write that meets a locked database", () => {
  function setup() {
    const dir = mkdtempSync(join(tmpdir(), "inv-"));
    const file = join(dir, "t.db");
    const db = createDb(file);
    runMigrations(db);
    db.$client.pragma("busy_timeout = 0");
    const other = createDb(file);
    const app = createApp(db, { config: testConfig, clock: createClock(), hashing: testHashing });
    const cookie = `sid=${insertSession(db, insertAccount(db, { username: "mia", role: "manager" }))}`;
    const productId = insertProduct(db, { quantity: 10 });
    const close = () => {
      db.$client.close();
      other.$client.close();
      rmSync(dir, { recursive: true, force: true });
    };
    return { db, other, app, cookie, productId, close };
  }

  const counts = (db: ReturnType<typeof setup>["db"]) => ({
    quantity: (db.$client.prepare("SELECT quantity FROM products").get() as { quantity: number })
      .quantity,
    movements: (db.$client.prepare("SELECT count(*) c FROM stock_movements").get() as { c: number }).c,
    products: (db.$client.prepare("SELECT count(*) c FROM products").get() as { c: number }).c,
  });

  it.each(["receipts", "write-offs"])(
    "answers 503 with Retry-After for %s, and changes nothing",
    async (path) => {
      const { db, other, app, cookie, productId, close } = setup();
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        other.$client.exec("BEGIN IMMEDIATE");
        const res = await request(app)
          .post(`/products/${productId}/${path}`)
          .set("Cookie", cookie)
          .send({ quantity: 3 });
        expect(res.status).toBe(503);
        expect(res.headers["retry-after"]).toBe("1");
        expect(res.body).toEqual({ error: "service_busy" });
        expect(counts(db)).toEqual({ quantity: 10, movements: 0, products: 1 });

        // Once the lock is gone the same request works: nothing was left half done.
        other.$client.exec("ROLLBACK");
        const retry = await request(app)
          .post(`/products/${productId}/${path}`)
          .set("Cookie", cookie)
          .send({ quantity: 3 })
          .expect(201);
        expect(retry.body.stockLevel).toBe(path === "receipts" ? 13 : 7);
        expect(counts(db).movements).toBe(1);
      } finally {
        log.mockRestore();
        close();
      }
    },
  );

  it("answers 503 for creating a Product and for changing one", async () => {
    const { db, other, app, productId, close } = setup();
    const admin = `sid=${insertSession(db, insertAccount(db, { username: "root", role: "admin" }))}`;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      other.$client.exec("BEGIN IMMEDIATE");
      const created = await request(app)
        .post("/products")
        .set("Cookie", admin)
        .send({ sku: "b-2", name: "n", unit: "u" });
      const patched = await request(app)
        .patch(`/products/${productId}`)
        .set("Cookie", admin)
        .send({ name: "Changed" });
      expect([created.status, patched.status]).toEqual([503, 503]);
      expect(created.headers["retry-after"]).toBe("1");
      expect(counts(db).products).toBe(1);
      expect(db.$client.prepare("SELECT name FROM products").get()).toEqual({ name: "Widget" });
    } finally {
      log.mockRestore();
      close();
    }
  });

  it("still serves reads while another connection holds the write lock", async () => {
    const { other, app, cookie, close } = setup();
    try {
      other.$client.exec("BEGIN IMMEDIATE");
      await request(app).get("/products").set("Cookie", cookie).expect(200);
    } finally {
      close();
    }
  });
});
