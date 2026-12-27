# Stock level stored on the product row

The Stock level of a Product is a column `quantity` on the `products` table, with `CHECK (quantity >= 0)`. Every Receipt and Write-off changes `quantity` and inserts its Stock movement in one transaction. The transaction starts with `behavior: "immediate"`, so it takes the write lock before the available quantity is read. This is the same pattern as the Account changes in `src/auth/accounts.ts`.

We chose this over computing the Stock level as the sum of Stock movements because the database then refuses a negative Stock level by itself, even if application code has a bug, and `GET /stock` reads one column instead of summing the whole history. The cost is that two places hold the same fact. The Stock level can drift from the history if code changes one without the other. Tests guard this: the sum of Receipts minus the sum of Write-offs must equal `quantity`.

## Consequences

- A Write-off reads `quantity`, checks it and writes the new value inside one `immediate` transaction. A competing writer waits or gets `SQLITE_BUSY`; it never reads a stale value.
- If inserting the Stock movement fails, the change of `quantity` is rolled back, and the other way round. Tests cover this for Receipts and Write-offs.
- Nothing else may change `products.quantity`. Stock movements are never edited or deleted, so the history stays a complete record.
- Reconstructing the Stock level from the history is possible and can be used as a consistency check.
- A minimum stock level and automatic reorder flags are out of scope. They would add columns to `products` later.
