import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createDb, type Db } from "./client.js";
import { deleteExpiredSessions } from "../auth/sessions.js";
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

/**
 * Prepares the database for the server: opens it, applies migrations, then
 * deletes the Sessions that have expired. Throws on any failure, after closing
 * the connection.
 */
export function openServerDb(
  file: string,
  clock: () => number,
  migrate: (db: Db) => void = runMigrations,
): Db {
  const db = openMigratedDb(file, migrate);
  try {
    deleteExpiredSessions(db, clock());
  } catch (err) {
    db.$client.close();
    throw err;
  }
  return db;
}
