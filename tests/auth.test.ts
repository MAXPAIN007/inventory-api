import request from "supertest";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { sessions, users } from "../src/db/schema.js";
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
  return { db, clock, app };
}

const UNAUTHORIZED = { error: "unauthorized" };

describe("default-closed routes", () => {
  it("keeps GET /health public", async () => {
    const { app } = setup();
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("returns 401 without a cookie, also for a path that does not exist", async () => {
    const { app } = setup();
    for (const path of ["/nope", "/users", "/auth/me"]) {
      const res = await request(app).get(path);
      expect(res.status).toBe(401);
      expect(res.body).toEqual(UNAUTHORIZED);
    }
  });

  it("returns 401 for a malformed or unknown sid", async () => {
    const { app } = setup();
    for (const cookie of ["sid=", "sid=%%%", "sid=unknown-token", "other=1", "sid=a=b;;sid"]) {
      const res = await request(app).get("/nope").set("Cookie", cookie);
      expect(res.status).toBe(401);
      expect(res.body).toEqual(UNAUTHORIZED);
    }
  });

  it("lets a valid Session of an active Account reach the rest of the app", async () => {
    const { app, db } = setup();
    const token = insertSession(db, insertAccount(db));
    const res = await request(app).get("/nope").set("Cookie", `sid=${token}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_found" });
  });

  it("returns 401 for an expired Session and deletes its row", async () => {
    const { app, db, clock } = setup();
    const token = insertSession(db, insertAccount(db), { expiresAt: NOW + 1000 });

    clock.now = NOW + 999;
    expect((await request(app).get("/nope").set("Cookie", `sid=${token}`)).status).toBe(404);

    clock.now = NOW + 1000;
    const res = await request(app).get("/nope").set("Cookie", `sid=${token}`);
    expect(res.status).toBe(401);
    expect(res.body).toEqual(UNAUTHORIZED);
    expect(db.select().from(sessions).all()).toHaveLength(0);
  });

  it("returns 401 for a valid Session of a Deactivated account", async () => {
    const { app, db } = setup();
    const token = insertSession(db, insertAccount(db, { isActive: 0 }));
    const res = await request(app).get("/nope").set("Cookie", `sid=${token}`);
    expect(res.status).toBe(401);
    expect(res.body).toEqual(UNAUTHORIZED);
  });

  it("reads active status from the database on every request", async () => {
    const { app, db } = setup();
    const id = insertAccount(db);
    const token = insertSession(db, id);
    const cookie = `sid=${token}`;
    expect((await request(app).get("/nope").set("Cookie", cookie)).status).toBe(404);

    db.update(users).set({ isActive: 0 }).where(eq(users.id, id)).run();
    expect((await request(app).get("/nope").set("Cookie", cookie)).status).toBe(401);
  });

  it("matches the cookie by its SHA-256 hash, never the raw value", async () => {
    const { app, db } = setup();
    const token = insertSession(db, insertAccount(db));
    const stored = db.select().from(sessions).get();
    expect(stored?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored?.tokenHash).not.toBe(token);

    // Presenting the stored hash as a cookie must not work.
    const res = await request(app).get("/nope").set("Cookie", `sid=${stored?.tokenHash}`);
    expect(res.status).toBe(401);
  });
});
