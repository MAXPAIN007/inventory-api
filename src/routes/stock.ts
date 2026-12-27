import { Router } from "express";
import type { Db } from "../db/client.js";
import { listStock } from "../stock/service.js";

/** Stock routes. Mount behind `authenticate`. Reads are open to every Role. */
export function stockRouter(db: Db): Router {
  const router = Router();

  router.get("/stock", (_req, res) => {
    res.status(200).json({ items: listStock(db) });
  });

  return router;
}
