import express, {
  type ErrorRequestHandler,
  type Express,
  type RequestHandler,
} from "express";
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

export function createApp(db: Db): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(healthRouter(db));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
