import express, {
  type ErrorRequestHandler,
  type Express,
  type RequestHandler,
} from "express";
import { authenticate } from "./auth/middleware.js";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import type { ScryptParams } from "./auth/passwords.js";
import { authRouter, loginHandlers } from "./routes/auth.js";
import { healthRouter } from "./routes/health.js";
import { productsRouter } from "./routes/products.js";
import { stockRouter } from "./routes/stock.js";
import { usersRouter } from "./routes/users.js";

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
  config: Config;
  /** Current time in milliseconds since the Unix epoch. */
  clock: () => number;
  /**
   * Password hashing cost. For tests only: production leaves it out, and it is
   * never read from the environment.
   */
  hashing?: ScryptParams;
}

export function createApp(db: Db, options: AppOptions): Express {
  const app = express();
  app.disable("x-powered-by");
  // `req.ip` is the socket address unless the operator names trusted proxies.
  // Forwarding headers are ignored otherwise.
  if (options.config.trustProxy > 0) app.set("trust proxy", options.config.trustProxy);

  // Public routes. Name each one here, before `authenticate`.
  app.use(healthRouter(db));
  app.post("/auth/login", ...loginHandlers(db, options));

  // Everything mounted below this line requires a valid Session.
  app.use(authenticate(db, options.clock));
  app.use(authRouter(db, options));
  app.use(usersRouter(db, options));
  app.use(productsRouter(db, options));
  app.use(stockRouter(db));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
