# 05: Current stock

**What to build:** Every signed-in Role can see the current Stock level of all Products in one request.

**Blocked by:** 04 (Movement history)

**Status:** ready-for-agent

- [ ] `GET /stock` returns `200` with `{ items }`. Each item has `id`, `sku`, `name`, `unit` and `quantity`. Items are ordered by SKU. There is no pagination. The route needs no role check, so a `viewer` can use it. No Session gets `401`.
- [ ] A Product with no movements appears with a `quantity` of 0. With no Products, `items` is empty.
- [ ] After Receipts and Write-offs, `quantity` equals the Stock level returned by the last movement of that Product. A refused Write-off does not change it.
- [ ] `GET /products` still does not include the Stock level.
- [ ] Tests follow the agreed seams: HTTP tests with several Products, mixed movements and the `viewer` Role.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
