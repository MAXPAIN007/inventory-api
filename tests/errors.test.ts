import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, errorHandler, notFoundHandler } from "../src/app.js";
import { createDb, type Db } from "../src/db/client.js";
import {
  createClock,
  insertAccount,
  insertSession,
  testConfig,
  testHashing,
} from "./helpers/auth.js";
import { createTestDb } from "./helpers/db.js";

const options = { config: testConfig, clock: createClock(), hashing: testHashing };

let db: Db | undefined;

afterEach(() => {
  if (db?.$client.open) db.$client.close();
  db = undefined;
  vi.restoreAllMocks();
});

describe("error handling", () => {
  it("responds 404 with a JSON error for an unknown route", async () => {
    // Unknown paths are behind authentication, so the caller needs a Session.
    const testDb = createTestDb();
    const token = insertSession(testDb, insertAccount(testDb));
    const res = await request(createApp(testDb, options))
      .get("/nope")
      .set("Cookie", `sid=${token}`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_found" });
  });

  it("does not advertise the framework", async () => {
    db = createDb(":memory:");
    const res = await request(createApp(db, options)).get("/health");

    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("responds 500 without internal details when a handler throws", async () => {
    // A separate test app: no test-only endpoints live in production code.
    const app = express();
    app.get("/boom", () => {
      throw new Error("secret failure at C:\\private\\path.ts");
    });
    app.use(notFoundHandler);
    app.use(errorHandler);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await request(app).get("/boom");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "internal_error" });
    expect(res.text).not.toContain("secret");
    expect(res.text).not.toContain("private");
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]?.join(" ")).not.toContain("\n    at ");
  });
});
