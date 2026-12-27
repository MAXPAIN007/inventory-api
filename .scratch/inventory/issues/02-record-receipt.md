# 02: Record a Receipt

**What to build:** An Admin or a Manager can record a Receipt for a Product. The Stock level goes up and a Stock movement is stored with the Account that recorded it. This ticket adds the `stock_movements` table and the function that records a movement in one transaction, which the Write-off ticket reuses.

**Blocked by:** 01 (Create and read Products)

**Status:** ready-for-agent

- [ ] `POST /products/:id/receipts` with `{ quantity, note? }` returns `201` with `{ movement, stockLevel }`. The Movement view has `id`, `productId`, `kind` (`receipt`), `quantity`, `note` (string or `null`), `recordedBy` (`{ id, username }`) and `createdAt`. `stockLevel` is the Stock level after the Receipt.
- [ ] The route is allowed for `admin` and `manager` through `requireRole(...)`. A `viewer` gets `403 forbidden`. No Session gets `401`.
- [ ] The recorder is the Account of the current Session and is never read from the body. The time is set by the server clock. A body field that tries to set either returns `400 invalid_request`.
- [ ] The quantity must be a JSON whole number from 1 to 1,000,000,000. A string, a fraction, zero, a negative number or a larger number returns `400 invalid_request`. The note is optional, at most 500 characters, and an empty note is stored as `null`.
- [ ] An unknown Product, or an id that is not a positive whole number, returns `404 not_found`.
- [ ] A Receipt that would take the Stock level over 1,000,000,000 returns `409` with `quantity_limit_exceeded` and changes nothing.
- [ ] Recording runs in one transaction that takes the write lock before it reads the Stock level, as the Account changes in Authentication do. The logic is a function that takes the database, the Product id, the Account id, the kind, the quantity, the note and the time. The router is a thin layer on top.
- [ ] The `stock_movements` table has `CHECK` rules for the kind and for a quantity from 1 to 1,000,000,000, and foreign keys to the Product and the Account with `ON DELETE RESTRICT`. It has an index for the history query. A direct SQL insert that breaks a rule is refused (schema tests). The migration is generated and committed.
- [ ] Rollback test: a SQLite trigger that aborts an insert into `stock_movements` makes the Receipt fail, and the Stock level and the number of movements are unchanged.
- [ ] Tests follow the agreed seams: HTTP tests, direct tests of the movement function, and schema tests.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
