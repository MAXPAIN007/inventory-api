import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createDb, type Db } from "./client.js";
import { runMigrations } from "./migrate.js";

/**
 * Opens the database file and applies migrations. Throws on any failure, and
 * closes the connection first, so the caller can log the message and exit.
 */
export function openMigratedDb(
  file: string,
  migrate: (db: Db) => void = runMigrations,
): Db {
  if (file !== ":memory:") {
    mkdirSync(dirname(file), { recursive: true });
  }
  const db = createDb(file);
  try {
    migrate(db);
  } catch (err) {
    db.$client.close();
    throw err;
  }
  return db;
}
