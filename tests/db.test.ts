import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/db/client.js";

let db: Db | undefined;
let tmpDir: string | undefined;

afterEach(() => {
  if (db?.$client.open) db.$client.close();
  db = undefined;
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = undefined;
});

describe("createDb", () => {
  it("enables foreign keys on an in-memory database", () => {
    db = createDb(":memory:");
    expect(db.$client.pragma("foreign_keys", { simple: true })).toBe(1);
  });

  it("enables foreign keys, WAL and a busy timeout on a file database", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "inventory-db-"));
    db = createDb(join(tmpDir, "test.db"));

    expect(db.$client.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(db.$client.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.$client.pragma("busy_timeout", { simple: true })).toBe(5000);
  });
});
