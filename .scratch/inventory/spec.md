Status: ready-for-agent

# Inventory

Vocabulary follows `GLOSSARY.md`. Decisions follow `docs/adr/0002-fixed-roles-in-account-row.md` and `docs/adr/0003-stock-level-stored-on-product-row.md`. Access control follows `.scratch/authentication/spec.md`.

## Problem Statement

The API has no warehouse data. Employees cannot record which Products the shop keeps, cannot record that goods arrived or left, and cannot see how many units of each Product are in the warehouse now. Nothing stops a count from going below zero, and nothing shows who changed it.

## Solution

The API keeps Products (name, SKU, Unit of measure). Goods enter the warehouse through a Receipt and leave it through a Write-off. Both are Stock movements: records that are never edited or deleted. The API shows the current Stock level of every Product and the Movement history of one Product. A Stock level is never negative, so a Write-off larger than the Stock level is refused. Every Stock movement shows which Account recorded it.

## User Stories

1. As a Manager, I want to create a Product with a name, a SKU and a Unit of measure, so that I can record stock for it.
2. As an Admin, I want to create a Product, so that I can set up the catalog without a Manager.
3. As a Manager, I want a duplicate SKU to be rejected, so that two Products never share a code.
4. As a Manager, I want a SKU to match without regard to case, so that `ab-1` and `AB-1` are the same Product.
5. As a Viewer, I want to list all Products, so that I can see what the shop keeps.
6. As a Viewer, I want to read one Product by its id, so that I can see its name, SKU and Unit of measure.
7. As an Admin, I want to change the name of a Product, so that I can fix a typo.
8. As an Admin, I want to change the Unit of measure of a Product that has no Stock movements, so that I can fix a mistake made at creation.
9. As an Admin, I want the Unit of measure to be locked after the first Stock movement, so that old movements keep their meaning.
10. As an Admin, I want a SKU never to change, so that outside documents that name it stay valid.
11. As a Manager, I want to record a Receipt of a whole number of units, so that goods that arrived are counted.
12. As a Manager, I want to record a Write-off of a whole number of units, so that goods that left are no longer counted.
13. As a Manager, I want a Write-off larger than the Stock level to be refused, so that the Stock level never goes below zero.
14. As a Manager, I want the refusal to tell me how many units are available, so that I can correct the request.
15. As a Manager, I want a refused Write-off to change nothing, so that no half-recorded movement is left.
16. As a Manager, I want to add a short note to a movement, so that I can record an invoice number or a reason.
17. As a Manager, I want to correct a mistake with a movement of the opposite kind, so that the history stays complete.
18. As a Manager, I want a Receipt that would push the Stock level over 1,000,000,000 to be refused, so that numbers stay in a safe range.
19. As a Manager, I want a quantity that is zero, negative, not a whole number or over the limit to be rejected, so that bad input is caught.
20. As a Viewer, I want to see the current Stock level of every Product in one list, so that I know what is in the warehouse.
21. As a Viewer, I want a Product with no movements to show a Stock level of 0, so that new Products are not missing from the list.
22. As a Viewer, I want to see the Movement history of one Product, newest first, so that I can see how its Stock level came to be.
23. As a Viewer, I want a long history to be returned in pages, so that one request stays small.
24. As an Employee, I want each movement to show the username of the Account that recorded it, so that I know who made it.
25. As an Employee, I want the recorder to come from my Session and not from the request, so that nobody can record a movement in another person's name.
26. As an Employee, I want the time of a movement to be set by the server, so that nobody can back-date a movement.
27. As an Admin, I want movements never to be edited or deleted, even by me, so that the history can be trusted.
28. As an Admin, I want a deactivated Account to stay visible in the history, so that old movements still show who recorded them.
29. As a Viewer, I want a refusal with `403` when I try to create a Product or record a movement, so that I know I may only read.
30. As a Manager, I want a refusal with `403` when I try to change a Product, so that only an Admin edits catalog data.
31. As an Admin, I want the Stock level never to disagree with the sum of the history, even when two requests arrive at the same time, so that counts stay correct.
32. As an Admin, I want a Write-off and its Stock level change to succeed or fail as one unit, so that the history and the Stock level never drift apart.
33. As an Employee, I want an unknown Product to return `404`, so that I know the id is wrong.

## Implementation Decisions

### Access model

- All routes are behind authentication and are not public. A request without a valid Session gets `401` with `unauthorized`.
- Routes that create or change data declare Roles with `requireRole(...)`, as `CLAUDE.md` requires:
  - `POST /products`: `admin`, `manager`.
  - `PATCH /products/:id`: `admin`.
  - `POST /products/:id/receipts` and `POST /products/:id/write-offs`: `admin`, `manager`.
- Read routes (`GET /products`, `GET /products/:id`, `GET /products/:id/movements`, `GET /stock`) have no role check and are open to every signed-in Role, including `viewer`.
- A role refusal returns `403` with `forbidden`.
- There is no route that deletes a Product or edits or deletes a Stock movement.

### Routes and responses

- `POST /products` takes `{ "sku", "name", "unit" }` and returns `201` with the Product view.
- `GET /products` returns `200` with `{ "items": [Product view] }`, ordered by `sku`. There is no pagination. It does not include the Stock level.
- `GET /products/:id` returns the Product view, or `404` with `not_found`.
- `PATCH /products/:id` takes `name` and/or `unit`, at least one, and returns the updated Product view. A `sku` field, any other unknown field, or an empty body returns `400` with `invalid_request`. Changing `unit` of a Product that has any Stock movement returns `409` with `unit_locked`. Only an actual change of `unit` is refused. Sending the value that is already stored does not return `unit_locked`; it is accepted like any other valid `PATCH`. Updating sets `updatedAt`.
- `POST /products/:id/receipts` and `POST /products/:id/write-offs` take `{ "quantity", "note"? }` and return `201` with `{ "movement": Movement view, "stockLevel": <number> }`, where `stockLevel` is the Stock level after the movement.
- `GET /products/:id/movements` takes `limit` (default 50, maximum 200) and `offset` (default 0) and returns `200` with `{ "items": [Movement view], "total": <number> }`, newest first (by movement `id`, descending). A `limit` or `offset` that is not a whole number in range returns `400` with `invalid_request`. An unknown Product returns `404`.
- `GET /stock` returns `200` with `{ "items": [{ "id", "sku", "name", "unit", "quantity" }] }`, ordered by `sku`, with no pagination. A Product with no movements has `quantity` 0.
- Product view: `id`, `sku`, `name`, `unit`, `createdAt`, `updatedAt`.
- Movement view: `id`, `productId`, `kind` (`receipt` or `write_off`), `quantity`, `note` (string or `null`), `recordedBy` (`{ "id", "username" }`), `createdAt`.
- Times are integer milliseconds since the Unix epoch, as in Authentication.

### Validation

- SKU: 1 to 64 characters, stored in lower case. Input is lower-cased before it is checked or compared. Leading or trailing whitespace is rejected with `400`, not trimmed.
- Name: a string of 1 to 200 characters after trimming. Names are not unique.
- Unit of measure: a non-empty string of at most 20 characters. It is stored as sent, with no case change.
- Quantity: a JSON number that is a whole number from 1 to 1,000,000,000. A string, a fraction, zero, a negative number or a larger number returns `400` with `invalid_request`.
- Note: optional string of at most 500 characters. An empty string is stored as `null`.
- Body rules follow Authentication: a JSON body of at most 10 KB, `415` with `unsupported_media_type` for another content type, `413` with `payload_too_large` for a larger body, unknown fields return `400`.
- Product id in a path must be a positive whole number. Anything else returns `404` with `not_found`, as the existing `/users/:id` routes do.

### Errors

- Error bodies keep the existing shape `{ "error": "<code>" }`.
- `invalid_request` (`400`), `not_found` (`404`), `unauthorized` (`401`), `forbidden` (`403`) are the existing codes.
- New codes, all `409`: `sku_taken`, `unit_locked`, `quantity_limit_exceeded` (a Receipt that would take the Stock level over 1,000,000,000), and `insufficient_stock`. The `insufficient_stock` body is `{ "error": "insufficient_stock", "available": <number> }`.
- A `409` or `400` refusal changes nothing in the database.

### Stock level and transactions

- The Stock level is stored in `products.quantity` (see ADR 0003).
- A Receipt and a Write-off each run in one transaction with `behavior: "immediate"`, as the Account changes in Authentication do. Inside it: read the Product, check the rule, update `quantity`, insert the Stock movement. The write lock is held before the quantity is read.
- A failure while inserting the movement rolls back the change of `quantity`. A failure while updating `quantity` rolls back the movement.
- The recorder is the Account of the current Session. It is never read from the request body.
- Movement logic is a function that takes the database, the Product id, the Account id, the kind, the quantity, the note and the time. The router is a thin layer on top.

### Modules

- **Product service**: creates, reads, lists and updates Products. It enforces the SKU and Unit of measure rules.
- **Stock service**: records a Receipt or a Write-off in one transaction, lists the Movement history, and lists Stock levels.
- **Routers**: a `products` router (Products, Receipts, Write-offs and Movement history) and a `stock` router (`GET /stock`). They are mounted after `authenticate`.
- **Application factory**: mounts the new routers. Its signature does not change.

### Schema

- **products**:
  - `id`: integer, `PRIMARY KEY AUTOINCREMENT`.
  - `sku`: text, `NOT NULL`, `UNIQUE`, with `CHECK (sku = lower(sku))`.
  - `name`: text, `NOT NULL`.
  - `unit`: text, `NOT NULL`.
  - `quantity`: integer, `NOT NULL`, `DEFAULT 0`, with `CHECK (quantity >= 0 AND quantity <= 1000000000)`.
  - `created_at` and `updated_at`: integer milliseconds, both `NOT NULL`.
- **stock_movements**:
  - `id`: integer, `PRIMARY KEY AUTOINCREMENT`.
  - `product_id`: integer, `NOT NULL`, foreign key to `products(id)` with `ON DELETE RESTRICT`.
  - `kind`: text, `NOT NULL`, with `CHECK (kind IN ('receipt', 'write_off'))`.
  - `quantity`: integer, `NOT NULL`, with `CHECK (quantity >= 1 AND quantity <= 1000000000)`.
  - `note`: text, nullable.
  - `recorded_by`: integer, `NOT NULL`, foreign key to `users(id)` with `ON DELETE RESTRICT`.
  - `created_at`: integer milliseconds, `NOT NULL`.
  - An index on `(product_id, id)` for the Movement history.
- `ON DELETE RESTRICT` is used because Products and Accounts are never deleted, and a stray delete must fail and not erase history.
- Migrations are generated with the existing `db:generate` script and committed. This feature adds a migration.

## Testing Decisions

A good test checks behavior that a caller can see: status codes, response bodies and the effect on later requests. It does not check how modules call each other.

1. **HTTP seam (main)**. Tests call the application factory with an in-memory database from `createTestDb()` and send requests with `supertest`, using the helpers in `tests/helpers/auth.ts` (`insertAccount`, `insertSession`, `createClock`). This covers all routes, the role matrix per Role (`401` without a Session, `403` for a Viewer on writes, `403` for a Manager on `PATCH`), validation and error codes, SKU case-insensitivity, the Unit of measure lock (including that sending the stored `unit` after a movement is accepted), the `limit` and `offset` rules, newest-first order, the recorder coming from the Session, a deactivated recorder still shown in the history, and a Product with no movements shown with `0`.
2. **Movement function seam (narrow)**. The movement function is tested directly against a database, like `updateAccount`. This covers the transaction tests that HTTP cannot reach.
3. **Schema seam (narrow)**. Direct SQL against the migrated database, in the style of `tests/schema.test.ts`.

Further test decisions:

- Race: a test uses a temporary file database and two connections, with the second connection set to `busy_timeout = 0`. A hook runs after the Stock level check and before the write. A competing Write-off in that gap gets `SQLITE_BUSY`. After the first commit, the competing Write-off sees the new Stock level and is refused with `insufficient_stock`. This follows `tests/account-update.test.ts`.
- Database limit: a direct `INSERT` or `UPDATE` that sets a negative `quantity`, or one above 1,000,000,000, violates the `CHECK`. Direct inserts of a movement with quantity 0 or an unknown `kind` are also refused.
- Refusal changes nothing: a refused Write-off (`409`) leaves no Stock movement and does not change the Stock level.
- Rollback of Receipt and Write-off (approved by the user): if recording the movement fails, the change of the Stock level is rolled back as well. The failure is forced with a SQLite trigger that raises an error on insert into `stock_movements`, as the existing Authentication tests do. The test checks that `quantity` and the row count are unchanged. It runs for both a Receipt and a Write-off. The trigger is dropped or the database is discarded after the test.
- Consistency: after a mixed series of Receipts, Write-offs and refused requests, the sum of Receipts minus the sum of Write-offs equals `products.quantity`.
- Regression: `GET /health`, the Authentication tests and the existing tests must pass before each merge, as `CLAUDE.md` requires.
- Prior art: `tests/users.test.ts` and `tests/account-update.test.ts` for HTTP and race tests, `tests/schema.test.ts` and `tests/db.test.ts` for the database.

## Out of Scope

- A minimum Stock level and an automatic flag that a Product needs to be reordered.
- Decimal quantities.
- Several warehouses or locations, batches, expiry dates and prices.
- Deleting a Product; editing or deleting a Receipt or a Write-off.
- Transfers between Products, and an automatic reversal of a movement.
- Pagination of `GET /products` and `GET /stock`.
- Filtering or searching Products, and filtering the Movement history by date or kind.
- Back-dated movements.
- A history of changes to a Product's name or Unit of measure.
- Any change to Authentication.

## Further Notes

- The tickets are in `.scratch/inventory/issues/`, numbered 01 to 06 in a linear chain. Each ticket can be checked with an API request.
- Approved by the user in the spec review (decisions made without a direct answer during the grilling): SKU with surrounding whitespace is rejected and not trimmed; names are 1 to 200 characters and not unique; an empty note is stored as `null`; a receipt or write-off returns the movement together with the new Stock level; a non-numeric or non-positive Product id returns `404`; `ON DELETE RESTRICT` on both foreign keys of `stock_movements`.
- Approved by the user during the grilling: the six-ticket order, the empty `PATCH` returning `400 invalid_request`, and the use of a SQLite trigger for the rollback tests, and the rule that only an actual change of the Unit of measure is refused after the first movement. Implementation details are left to the tickets.

## Amendments after the final review

Approved by the user after the final code review of the whole project. The earlier text above is kept as it was. Where the two disagree, this section is the current rule.

1. **Text fields.** `sku`, `name`, `unit` and `note` must not contain a NUL character or a lone surrogate (text that is not valid Unicode). Such a value returns `400 invalid_request` and changes nothing. Every other valid value is stored as before: the unit and the note as sent (including emoji, new lines and surrounding spaces), the name trimmed and the SKU lower-cased.
2. **Unknown fields.** The rule "unknown fields return `400`" now holds for every JSON body endpoint of the API, including Authentication.
3. **Busy database.** A write that cannot take the SQLite write lock in time answers `503` with `{ "error": "service_busy" }` and `Retry-After: 1`. Nothing was written: the transaction had not started, so no Stock level or movement is half changed. Other database errors stay `500`.
4. **Tests.** The test "rolls back the movement when the Stock level update fails" is renamed to what it shows: a failed update leaves no movement. The proof of the transaction is the insert-failure tests of the Receipt and the Write-off, where the Stock level is already changed when the insert fails. The Inventory tests share one setup helper.
