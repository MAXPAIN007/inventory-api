import { asc, count, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { parseId } from "../http/ids.js";
import { products, stockMovements, users } from "../db/schema.js";

export const QUANTITY_MAX = 1_000_000_000;
export const NOTE_MAX = 500;

export type MovementKind = "receipt" | "write_off";

export interface MovementView {
  id: number;
  productId: number;
  kind: MovementKind;
  quantity: number;
  note: string | null;
  recordedBy: { id: number; username: string };
  createdAt: number;
}

export type RecordResult =
  | { ok: true; movement: MovementView; stockLevel: number }
  | { ok: false; reason: "not_found" | "quantity_limit_exceeded" }
  | { ok: false; reason: "insufficient_stock"; available: number };

/** Test seam: runs after the Stock level check and before the write. */
export interface RecordMovementHooks {
  afterCheck?: () => void;
}

/**
 * Checks a movement request body. Returns `undefined` when a rule is broken.
 * An empty note is stored as `null`. The recorder and the time are never read
 * from the body, so a field that names them is an unknown field.
 */
export function parseMovementBody(
  body: unknown,
): { quantity: number; note: string | null } | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const record = body as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== "quantity" && key !== "note")) return undefined;
  const { quantity, note } = record;
  if (typeof quantity !== "number" || !Number.isSafeInteger(quantity)) return undefined;
  if (quantity < 1 || quantity > QUANTITY_MAX) return undefined;
  if (note === undefined) return { quantity, note: null };
  if (typeof note !== "string" || [...note].length > NOTE_MAX) return undefined;
  return { quantity, note: note === "" ? null : note };
}

/**
 * Records one Stock movement and changes the Stock level of the Product in one
 * transaction. The transaction takes the write lock before the Stock level is
 * read, so a competing writer never causes a decision on a stale value. If any
 * step throws, the whole change is rolled back.
 */
export function recordMovement(
  db: Db,
  productId: number,
  accountId: number,
  kind: MovementKind,
  quantity: number,
  note: string | null,
  now: number,
  hooks: RecordMovementHooks = {},
): RecordResult {
  return db.transaction(
    (tx) => {
      const product = tx
        .select({ quantity: products.quantity })
        .from(products)
        .where(eq(products.id, productId))
        .get();
      if (!product) return { ok: false, reason: "not_found" };

      const stockLevel = kind === "receipt" ? product.quantity + quantity : product.quantity - quantity;
      if (stockLevel > QUANTITY_MAX) return { ok: false, reason: "quantity_limit_exceeded" };
      if (stockLevel < 0) {
        return { ok: false, reason: "insufficient_stock", available: product.quantity };
      }
      hooks.afterCheck?.();

      tx.update(products).set({ quantity: stockLevel }).where(eq(products.id, productId)).run();
      const row = tx
        .insert(stockMovements)
        .values({ productId, kind, quantity, note, recordedBy: accountId, createdAt: now })
        .returning({ id: stockMovements.id })
        .get();
      const recorder = tx
        .select({ id: users.id, username: users.username })
        .from(users)
        .where(eq(users.id, accountId))
        .get();

      return {
        ok: true,
        movement: {
          id: row.id,
          productId,
          kind,
          quantity,
          note,
          recordedBy: { id: accountId, username: recorder!.username },
          createdAt: now,
        },
        stockLevel,
      };
    },
    { behavior: "immediate" },
  );
}

export const HISTORY_LIMIT_DEFAULT = 50;
export const HISTORY_LIMIT_MAX = 200;

function wholeNumber(raw: unknown, fallback: number): number | undefined {
  if (raw === undefined) return fallback;
  // A repeated query value is an array, not a string.
  return typeof raw === "string" ? parseId(raw) : undefined;
}

/**
 * Checks the `limit` and `offset` query values. Returns `undefined` when one is
 * not a whole number in range, or is given more than once.
 */
export function parsePaging(query: {
  limit?: unknown;
  offset?: unknown;
}): { limit: number; offset: number } | undefined {
  const limit = wholeNumber(query.limit, HISTORY_LIMIT_DEFAULT);
  const offset = wholeNumber(query.offset, 0);
  if (limit === undefined || offset === undefined) return undefined;
  if (limit < 1 || limit > HISTORY_LIMIT_MAX) return undefined;
  return { limit, offset };
}

/**
 * One page of the Movement history of a Product, newest first, and the number
 * of all its movements. Returns `undefined` for an unknown Product.
 */
export function listMovements(
  db: Db,
  productId: number,
  paging: { limit: number; offset: number },
): { items: MovementView[]; total: number } | undefined {
  return db.transaction((tx) => {
    if (!tx.select({ id: products.id }).from(products).where(eq(products.id, productId)).get()) {
      return undefined;
    }
    const rows = tx
      .select({
        id: stockMovements.id,
        productId: stockMovements.productId,
        kind: stockMovements.kind,
        quantity: stockMovements.quantity,
        note: stockMovements.note,
        recorderId: users.id,
        recorderName: users.username,
        createdAt: stockMovements.createdAt,
      })
      .from(stockMovements)
      .innerJoin(users, eq(users.id, stockMovements.recordedBy))
      .where(eq(stockMovements.productId, productId))
      .orderBy(desc(stockMovements.id))
      .limit(paging.limit)
      .offset(paging.offset)
      .all();
    const total = tx
      .select({ value: count() })
      .from(stockMovements)
      .where(eq(stockMovements.productId, productId))
      .get()!.value;
    return {
      items: rows.map(({ recorderId, recorderName, ...row }) => ({
        ...row,
        recordedBy: { id: recorderId, username: recorderName },
      })),
      total,
    };
  });
}

export interface StockItem {
  id: number;
  sku: string;
  name: string;
  unit: string;
  quantity: number;
}

/** The Stock level of every Product, ordered by SKU. A new Product has 0. */
export function listStock(db: Db): StockItem[] {
  return db
    .select({
      id: products.id,
      sku: products.sku,
      name: products.name,
      unit: products.unit,
      quantity: products.quantity,
    })
    .from(products)
    .orderBy(asc(products.sku))
    .all();
}
