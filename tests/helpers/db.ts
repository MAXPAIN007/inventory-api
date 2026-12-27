import { onTestFinished } from "vitest";
import { createDb, type Db } from "../../src/db/client.js";
import { runMigrations } from "../../src/db/migrate.js";

/** In-memory database with all migrations applied. Closed after the test. */
export function createTestDb(): Db {
  const db = createDb(":memory:");
  runMigrations(db);
  onTestFinished(() => {
    if (db.$client.open) db.$client.close();
  });
  return db;
}
