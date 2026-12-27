import { Router, type RequestHandler } from "express";
import { requireRole } from "../auth/middleware.js";
import type { Db } from "../db/client.js";
import { jsonBody } from "../http/json-body.js";
import { createProduct, getProduct, listProducts, parseNewProduct } from "../products/service.js";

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

/** Product routes. Mount behind `authenticate`. Reads are open to every Role. */
export function productsRouter(db: Db, options: ProductsOptions): Router {
  const router = Router();

  router.post("/products", ...createHandlers(db, options));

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
