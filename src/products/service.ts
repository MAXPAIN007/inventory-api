import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { products, stockMovements } from "../db/schema.js";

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

/** The trimmed name, or `undefined` when it breaks the rules. */
function validName(name: unknown): string | undefined {
  if (typeof name !== "string") return undefined;
  const trimmed = name.trim();
  return trimmed.length === 0 || length(trimmed) > NAME_MAX ? undefined : trimmed;
}

/** The unit as sent, or `undefined` when it breaks the rules. */
function validUnit(unit: unknown): string | undefined {
  if (typeof unit !== "string") return undefined;
  // Trimming is only for the emptiness check; the stored value is not changed.
  return unit.trim().length === 0 || length(unit) > UNIT_MAX ? undefined : unit;
}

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
  const validatedName = validName(name);
  const validatedUnit = validUnit(unit);
  if (validatedName === undefined || validatedUnit === undefined) return undefined;
  return { sku: lowerSku, name: validatedName, unit: validatedUnit };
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

/**
 * Checks a `PATCH` body: `name` and/or `unit`, at least one, nothing else.
 * Returns `undefined` when a rule is broken. The `sku` can never be changed.
 */
export function parseProductPatch(body: unknown): { name?: string; unit?: string } | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const record = body as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== "name" && key !== "unit")) return undefined;
  const patch: { name?: string; unit?: string } = {};
  if ("name" in record) {
    patch.name = validName(record.name);
    if (patch.name === undefined) return undefined;
  }
  if ("unit" in record) {
    patch.unit = validUnit(record.unit);
    if (patch.unit === undefined) return undefined;
  }
  return patch.name === undefined && patch.unit === undefined ? undefined : patch;
}

export type UpdateProductResult =
  | { ok: true; product: ProductView }
  | { ok: false; reason: "not_found" | "unit_locked" };

/**
 * Changes the name and/or the Unit of measure of a Product. One transaction
 * that takes the write lock first, so a Stock movement cannot be recorded
 * between the lock check and the write. A different unit is refused once the
 * Product has a Stock movement; the stored unit is always accepted.
 */
export function updateProduct(
  db: Db,
  id: number,
  patch: { name?: string; unit?: string },
  now: number,
): UpdateProductResult {
  return db.transaction(
    (tx): UpdateProductResult => {
      const current = tx
        .select({ unit: products.unit })
        .from(products)
        .where(eq(products.id, id))
        .get();
      if (!current) return { ok: false, reason: "not_found" };

      if (patch.unit !== undefined && patch.unit !== current.unit) {
        const moved = tx
          .select({ id: stockMovements.id })
          .from(stockMovements)
          .where(eq(stockMovements.productId, id))
          .limit(1)
          .get();
        if (moved) return { ok: false, reason: "unit_locked" };
      }

      const product = tx
        .update(products)
        .set({ ...patch, updatedAt: now })
        .where(eq(products.id, id))
        .returning(productColumns)
        .get();
      return { ok: true, product };
    },
    { behavior: "immediate" },
  );
}
