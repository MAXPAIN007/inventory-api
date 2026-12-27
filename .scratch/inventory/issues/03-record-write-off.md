# 03: Record a Write-off

**What to build:** An Admin or a Manager can record a Write-off for a Product. The Stock level goes down and a Stock movement is stored. A Write-off larger than the Stock level is refused and changes nothing, even when two requests arrive at the same time.

**Blocked by:** 02 (Record a Receipt)

**Status:** ready-for-agent

- [ ] `POST /products/:id/write-offs` with `{ quantity, note? }` returns `201` with `{ movement, stockLevel }`, where the movement has `kind` `write_off`. Role rules, recorder, time, quantity and note validation, and `404` behave as for a Receipt.
- [ ] A Write-off larger than the Stock level returns `409` with `{ "error": "insufficient_stock", "available": <Stock level> }`. A Write-off equal to the Stock level succeeds and leaves 0.
- [ ] A refused Write-off leaves no Stock movement and does not change the Stock level.
- [ ] The check, the change of the Stock level and the insert of the movement happen in one transaction that takes the write lock before the Stock level is read. The same recording function as for a Receipt is used.
- [ ] Race test: a temporary file database with two connections, the second with a busy timeout of 0, and a hook between the check and the write. A competing Write-off in that gap gets `SQLITE_BUSY`. After the first one commits, the competing Write-off sees the new Stock level and is refused with `insufficient_stock`.
- [ ] Rollback test: a SQLite trigger that aborts an insert into `stock_movements` makes the Write-off fail, and the Stock level and the number of movements are unchanged.
- [ ] A direct SQL update that sets a negative Stock level is refused by the database (schema test).
- [ ] Consistency test: after a mixed series of Receipts, Write-offs and refused requests, the sum of Receipts minus the sum of Write-offs equals the Stock level.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
