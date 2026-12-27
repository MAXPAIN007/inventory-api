# 04: Movement history

**What to build:** Every signed-in Role can read the Movement history of one Product, newest first, in pages, with the username of the Account that recorded each movement.

**Blocked by:** 03 (Record a Write-off)

**Status:** ready-for-agent

- [ ] `GET /products/:id/movements` returns `200` with `{ items, total }`. It needs no role check, so a `viewer` can use it. No Session gets `401`.
- [ ] Items are Movement views, ordered newest first by movement id. `total` is the number of all movements of that Product, not of the page.
- [ ] `limit` defaults to 50 and is at most 200. `offset` defaults to 0. A `limit` or `offset` that is not a whole number, is negative, or is over the maximum returns `400 invalid_request`. A `limit` of 0 also returns `400`.
- [ ] Only movements of the requested Product appear.
- [ ] A Product with no movements returns an empty `items` and a `total` of 0. An unknown Product, or an id that is not a positive whole number, returns `404 not_found`.
- [ ] `recordedBy` shows the id and the username. A movement recorded by an Account that was later deactivated still shows that Account.
- [ ] Tests follow the agreed seams: HTTP tests with a Receipt and a Write-off recorded by different Accounts, a page that crosses the limit, and the `viewer` Role.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
