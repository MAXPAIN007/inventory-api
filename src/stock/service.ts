import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { products, stockMovements, users } from "../db/schema.js";

export const QUANTITY_MAX = 1_000_000_000;
export const NOTE_MAX = 500;

/** Only Receipts exist so far. The Write-off ticket adds `"write_off"`. */
export type MovementKind = "receipt";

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
  | { ok: false; reason: "not_found" | "quantity_limit_exceeded" };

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
): RecordResult {
  return db.transaction(
    (tx) => {
      const product = tx
        .select({ quantity: products.quantity })
        .from(products)
        .where(eq(products.id, productId))
        .get();
      if (!product) return { ok: false, reason: "not_found" };

      const stockLevel = product.quantity + quantity;
      if (stockLevel > QUANTITY_MAX) return { ok: false, reason: "quantity_limit_exceeded" };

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
