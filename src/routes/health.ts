import { Router } from "express";
import { sql } from "drizzle-orm";
import type { Db } from "../db/client.js";

export function healthRouter(db: Db): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    try {
      db.run(sql`SELECT 1`);
      res.status(200).json({ status: "ok" });
    } catch (err) {
      // Log only the message: no stack trace, and nothing goes to the client.
      console.error(
        "health check failed:",
        err instanceof Error ? err.message : "unknown error",
      );
      res.status(503).json({ status: "error" });
    }
  });

  return router;
}
