import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { openMigratedDb } from "../src/db/open.js";

let db: Db | undefined;
let tmpDir: string | undefined;

afterEach(() => {
  if (db?.$client.open) db.$client.close();
  db = undefined;
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = undefined;
});

const tables = (d: Db) =>
  d.$client
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((r) => (r as { name: string }).name);

describe("migrations", () => {
  it("apply to an empty database and can run again", () => {
    db = createDb(":memory:");
    runMigrations(db);
    runMigrations(db);
    expect(tables(db)).toEqual(expect.arrayContaining(["sessions", "users"]));
  });

  it("openMigratedDb creates the folder and applies migrations", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "inventory-open-"));
    db = openMigratedDb(join(tmpDir, "nested", "app.db"));
    expect(tables(db)).toEqual(expect.arrayContaining(["sessions", "users"]));
  });

  it("openMigratedDb throws the migration error and closes the database", () => {
    const opened: Db[] = [];
    expect(() =>
      openMigratedDb(":memory:", (d) => {
        opened.push(d);
        throw new Error("migration boom");
      }),
    ).toThrow("migration boom");
    expect(opened[0]?.$client.open).toBe(false);
  });
});
