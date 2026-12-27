import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { products } from "../db/schema.js";

export const SKU_MAX = 64;
export const NAME_MAX = 200;
export const UNIT_MAX = 20;

export interface NewProduct {
  sku: string;
  name: string;
  unit: string;
}

export interface ProductView {
  id: number;
  sku: string;
  name: string;
  unit: string;
  createdAt: number;
  updatedAt: number;
}

// The Stock level is not selected: it is not part of the Product view.
const productColumns = {
  id: products.id,
  sku: products.sku,
  name: products.name,
  unit: products.unit,
  createdAt: products.createdAt,
  updatedAt: products.updatedAt,
};

const length = (text: string): number => [...text].length;

/**
 * Checks a request body and returns the normalised input, or `undefined` when
 * a rule is broken. The SKU is lower-cased before it is checked; the name is
 * trimmed; the Unit of measure is kept as sent (it must not be blank).
 */
export function parseNewProduct(body: unknown): NewProduct | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const record = body as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== "sku" && key !== "name" && key !== "unit")) {
    return undefined;
  }
  const { sku, name, unit } = record;
  if (typeof sku !== "string" || typeof name !== "string" || typeof unit !== "string") {
    return undefined;
  }
  const lowerSku = sku.toLowerCase();
  if (lowerSku.length === 0 || lowerSku !== lowerSku.trim() || length(lowerSku) > SKU_MAX) {
    return undefined;
  }
  const trimmedName = name.trim();
  if (trimmedName.length === 0 || length(trimmedName) > NAME_MAX) return undefined;
  // Trimming is only for the emptiness check; the stored value is not changed.
  if (unit.trim().length === 0 || length(unit) > UNIT_MAX) return undefined;
  return { sku: lowerSku, name: trimmedName, unit };
}

/** Inserts a Product. Returns `undefined` when the SKU is already taken. */
export function createProduct(db: Db, input: NewProduct, now: number): ProductView | undefined {
  return db
    .insert(products)
    .values({ ...input, createdAt: now, updatedAt: now })
    .onConflictDoNothing({ target: products.sku })
    .returning(productColumns)
    .get();
}

export function listProducts(db: Db): ProductView[] {
  return db.select(productColumns).from(products).orderBy(asc(products.sku)).all();
}

export function getProduct(db: Db, id: number): ProductView | undefined {
  return db.select(productColumns).from(products).where(eq(products.id, id)).get();
}
