import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createApp } from "./app.js";
import { loadConfig, type Config } from "./config.js";
import { createDb, type Db } from "./db/client.js";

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

let db: Db;
try {
  if (config.databaseFile !== ":memory:") {
    mkdirSync(dirname(config.databaseFile), { recursive: true });
  }
  db = createDb(config.databaseFile);
} catch (err) {
  console.error("failed to open the database:", messageOf(err));
  process.exit(1);
}

const server = createApp(db).listen(config.port);
server.on("listening", () => {
  console.log(`inventory-api listening on port ${config.port}`);
});

let shuttingDown = false;

function closeDb(): boolean {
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
