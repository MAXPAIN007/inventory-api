# 06: Update a Product

**What to build:** An Admin can fix the name or the Unit of measure of a Product. The SKU never changes. After the first Stock movement the Unit of measure is locked. The README describes the new routes.

**Blocked by:** 05 (Current stock)

**Status:** ready-for-agent

- [ ] `PATCH /products/:id` with `name` and/or `unit` returns `200` with the updated Product view and a new `updatedAt`. It is allowed for `admin` only, through `requireRole(...)`. A `manager` and a `viewer` get `403 forbidden`. No Session gets `401`.
- [ ] A body with `sku`, any other unknown field, no field at all, or an invalid value returns `400 invalid_request`. The name and unit follow the same rules as at creation.
- [ ] An unknown Product, or an id that is not a positive whole number, returns `404 not_found`.
- [ ] Changing `unit` of a Product that has at least one Stock movement returns `409` with `unit_locked` and changes nothing. Sending the `unit` that is already stored is accepted. A Product with no movements can change its `unit`.
- [ ] Changing `name` is allowed at any time, and the Stock level and the history do not change.
- [ ] The README describes all Inventory routes with their Roles and error codes.
- [ ] Tests follow the agreed seams: HTTP tests for the role matrix, validation, the lock and the accepted same-value case.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
