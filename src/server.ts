import { createApp } from "./app.js";
import { startSessionCleanup } from "./auth/session-cleanup.js";
import { loadConfig, startupWarnings, type Config } from "./config.js";
import type { Db } from "./db/client.js";
import { openServerDb } from "./db/open.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "unknown error";
}

let config: Config;
try {
  config = loadConfig(process.env);
} catch (err) {
  console.error(messageOf(err));
  process.exit(1);
}

for (const warning of startupWarnings(config, process.env)) console.warn(`warning: ${warning}`);

let db: Db;
try {
  db = openServerDb(config.databaseFile, Date.now);
} catch (err) {
  // Nothing listens yet, so no request is accepted on a broken schema.
  console.error("failed to prepare the database:", messageOf(err));
  process.exit(1);
}

const server = createApp(db, { config, clock: Date.now }).listen(config.port);
// Deletes expired Sessions while the server runs. Stopped before the database closes.
const sessionCleanup = startSessionCleanup(db, Date.now);
server.on("listening", () => {
  console.log(`inventory-api listening on port ${config.port}`);
});

let shuttingDown = false;

function closeDb(): boolean {
  sessionCleanup.stop();
  try {
    db.$client.close();
    return true;
  } catch (err) {
    console.error("failed to close the database:", messageOf(err));
    return false;
  }
}

function shutdown(signal: string): void {
  if (shuttingDown) return; // ignore repeated signals
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);

  const forceTimer = setTimeout(() => {
    console.error("graceful shutdown timed out, forcing exit");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);

  // Stop accepting connections; the callback runs once active requests finish.
  server.close((err) => {
    clearTimeout(forceTimer);
    if (err) console.error("failed to close the HTTP server:", messageOf(err));
    const dbClosed = closeDb();
    process.exit(err || !dbClosed ? 1 : 0);
  });
}

server.on("error", (err) => {
  console.error("server error:", messageOf(err));
  closeDb();
  process.exit(1);
});

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
