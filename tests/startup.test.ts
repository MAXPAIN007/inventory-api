import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { openServerDb } from "../src/db/open.js";
import { sessions } from "../src/db/schema.js";
import { insertAccount, insertSession, NOW } from "./helpers/auth.js";

let dir: string | undefined;
let open: Db | undefined;

afterEach(() => {
  if (open?.$client.open) open.$client.close();
  open = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("server start", () => {
  it("deletes expired Sessions and keeps unexpired ones", () => {
    dir = mkdtempSync(join(tmpdir(), "inventory-start-"));
    const file = join(dir, "app.db");

    const before = createDb(file);
    runMigrations(before);
    const id = insertAccount(before);
    insertSession(before, id, { expiresAt: NOW - 1 });
    insertSession(before, id, { expiresAt: NOW }); // expires exactly now: expired
    insertSession(before, id, { expiresAt: NOW + 1 });
    before.$client.close();

    open = openServerDb(file, () => NOW);

    const rows = open.select().from(sessions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.expiresAt).toBe(NOW + 1);
  });

  it("throws when a migration fails", () => {
    expect(() =>
      openServerDb(
        ":memory:",
        () => NOW,
        () => {
          throw new Error("migration failed");
        },
      ),
    ).toThrow(/migration failed/);
  });
});
