import { Router, type RequestHandler } from "express";
import { requireRole } from "../auth/middleware.js";
import type { Db } from "../db/client.js";
import { jsonBody } from "../http/json-body.js";
import { createProduct, getProduct, listProducts, parseNewProduct } from "../products/service.js";
import { parseMovementBody, recordMovement, type MovementKind } from "../stock/service.js";

export interface ProductsOptions {
  clock: () => number;
}

/** `POST /products`. Admin and Manager. */
function createHandlers(db: Db, options: ProductsOptions): RequestHandler[] {
  const handler: RequestHandler = (req, res) => {
    const input = parseNewProduct(req.body);
    if (!input) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    const product = createProduct(db, input, options.clock());
    if (!product) {
      res.status(409).json({ error: "sku_taken" });
      return;
    }
    res.status(201).json(product);
  };
  return [requireRole("admin", "manager"), ...jsonBody, handler] as RequestHandler[];
}

/** `POST /products/:id/receipts` and `/write-offs`. Admin and Manager. */
function movementHandlers(db: Db, options: ProductsOptions, kind: MovementKind): RequestHandler[] {
  const handler: RequestHandler = (req, res) => {
    const raw = String(req.params.id);
    const id = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(id)) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const input = parseMovementBody(req.body);
    if (!input) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    // The recorder is the Account of the Session, never a value from the body.
    const accountId = req.auth!.user.id;
    const result = recordMovement(db, id, accountId, kind, input.quantity, input.note, options.clock());
    if (!result.ok) {
      if (result.reason === "not_found") res.status(404).json({ error: "not_found" });
      else if (result.reason === "insufficient_stock") {
        res.status(409).json({ error: result.reason, available: result.available });
      } else res.status(409).json({ error: result.reason });
      return;
    }
    res.status(201).json({ movement: result.movement, stockLevel: result.stockLevel });
  };
  return [requireRole("admin", "manager"), ...jsonBody, handler] as RequestHandler[];
}

/** Product routes. Mount behind `authenticate`. Reads are open to every Role. */
export function productsRouter(db: Db, options: ProductsOptions): Router {
  const router = Router();

  router.post("/products", ...createHandlers(db, options));

  router.post("/products/:id/receipts", ...movementHandlers(db, options, "receipt"));

  router.post("/products/:id/write-offs", ...movementHandlers(db, options, "write_off"));

  router.get("/products", (_req, res) => {
    res.status(200).json({ items: listProducts(db) });
  });

  router.get("/products/:id", (req, res) => {
    const raw = String(req.params.id);
    const id = /^\d+$/.test(raw) ? Number(raw) : NaN;
    const product = Number.isSafeInteger(id) ? getProduct(db, id) : undefined;
    if (!product) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.status(200).json(product);
  });

  return router;
}
