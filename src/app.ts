import express, {
  type ErrorRequestHandler,
  type Express,
  type RequestHandler,
} from "express";
import { authenticate } from "./auth/middleware.js";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import { healthRouter } from "./routes/health.js";

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: "not_found" });
};

// Express recognises error handlers by their four-argument signature.
export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    // The response has started; let Express close the connection.
    next(err);
    return;
  }
  // Log only the message: no stack trace, and nothing internal goes to the client.
  console.error(
    "unhandled error:",
    err instanceof Error ? err.message : "unknown error",
  );
  res.status(500).json({ error: "internal_error" });
};

export interface AppOptions {
  /** Not read yet: later authentication tickets use it (cookie, proxy settings). */
  config: Config;
  /** Current time in milliseconds since the Unix epoch. */
  clock: () => number;
}

export function createApp(db: Db, options: AppOptions): Express {
  const app = express();
  app.disable("x-powered-by");

  // Public routes. Name each one here, before `authenticate`.
  app.use(healthRouter(db));

  // Everything mounted below this line requires a valid Session.
  app.use(authenticate(db, options.clock));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
