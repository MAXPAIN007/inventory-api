# 01: Create and read Products

**What to build:** An Admin or a Manager can create a Product with a name, a SKU and a Unit of measure. Every signed-in Role can list Products and read one by its id. This ticket adds the `products` table, including the Stock level column and its database limits, so that later tickets only add movements.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `POST /products` with `{ sku, name, unit }` creates a Product and returns `201` with the Product view (`id`, `sku`, `name`, `unit`, `createdAt`, `updatedAt`). It is allowed for `admin` and `manager` through `requireRole(...)`. A `viewer` gets `403 forbidden`. A request without a Session gets `401 unauthorized`.
- [ ] The SKU is lower-cased before it is checked and stored. A duplicate SKU, in any letter case, returns `409` with `sku_taken` and creates nothing.
- [ ] Validation returns `400` with `invalid_request`: a SKU that is empty, longer than 64 characters or has leading or trailing whitespace; a name that is empty after trimming or longer than 200 characters; a Unit of measure that is empty or longer than 20 characters; a missing field; an unknown field. Names are not unique.
- [ ] A body that is not JSON returns `415` with `unsupported_media_type`. A body over 10 KB returns `413` with `payload_too_large`, as in Authentication.
- [ ] `GET /products` returns `200` with `{ items }`, ordered by SKU, and needs no role check. It does not include the Stock level.
- [ ] `GET /products/:id` returns the Product view, or `404` with `not_found` for an unknown id. An id that is not a positive whole number also returns `404`.
- [ ] The `products` table has a Stock level column with a default of 0 and a database `CHECK` that keeps it between 0 and 1,000,000,000. The SKU column is unique and the database refuses a SKU that is not lower case. A direct SQL insert that breaks any of these is refused (schema tests).
- [ ] The migration is generated with the existing generate script and committed.
- [ ] Tests follow the agreed seams: HTTP tests with the in-memory database and the existing test helpers (role matrix, validation, SKU case-insensitivity, `404`), and schema tests with direct SQL.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
