import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createDb, type Db } from "../src/db/client.js";
import { createClock, testConfig, testHashing } from "./helpers/auth.js";

const options = { config: testConfig, clock: createClock(), hashing: testHashing };

let db: Db | undefined;
let tmpDir: string | undefined;

afterEach(() => {
  if (db?.$client.open) db.$client.close();
  db = undefined;
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = undefined;
  vi.restoreAllMocks();
});

describe("GET /health", () => {
  it("responds 200 with status ok when the database is reachable", async () => {
    db = createDb(":memory:");
    const res = await request(createApp(db, options)).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("responds 503 without internal details when the database is unreachable", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "inventory-health-"));
    const file = join(tmpDir, "secret-name.db");
    db = createDb(file);
    const app = createApp(db, options);
    db.$client.close();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await request(app).get("/health");

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "error" });
    expect(res.text).not.toContain("secret-name");
    expect(res.text).not.toContain(tmpDir);
    // The server-side log carries the reason, without a stack trace.
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]?.join(" ")).not.toContain("\n    at ");
  });
});
