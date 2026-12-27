import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, errorHandler, notFoundHandler } from "../src/app.js";
import { ServerBusyError } from "../src/auth/concurrency.js";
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

describe("busy server", () => {
  function appThrowing(err: unknown) {
    const app = express();
    app.get("/x", () => {
      throw err;
    });
    app.use(errorHandler);
    return app;
  }

  function sqliteError(code: string): Error {
    return Object.assign(new Error("database is locked"), { code });
  }

  it.each(["SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT"])(
    "answers 503 with Retry-After for %s",
    async (code) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await request(appThrowing(sqliteError(code))).get("/x");
      expect(res.status).toBe(503);
      expect(res.headers["retry-after"]).toBe("1");
      expect(res.body).toEqual({ error: "service_busy" });
    },
  );

  it("answers 503 with Retry-After when the password hashing queue is full", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await request(appThrowing(new ServerBusyError())).get("/x");
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe("1");
    expect(res.body).toEqual({ error: "service_busy" });
  });

  it.each(["SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CORRUPT", "SQLITE_LOCKED", "SQLITE_IOERR"])(
    "does not hide %s behind 503",
    async (code) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await request(appThrowing(sqliteError(code))).get("/x");
      expect(res.status).toBe(500);
      expect(res.headers["retry-after"]).toBeUndefined();
      expect(res.body).toEqual({ error: "internal_error" });
    },
  );

  it("does not treat a message or a plain string as busy", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const err of [new Error("SQLITE_BUSY"), "SQLITE_BUSY"]) {
      const res = await request(appThrowing(err)).get("/x");
      expect(res.status).toBe(500);
    }
  });
});
