# 01: Foundation and default-closed routes

**What to build:** The server applies database migrations by itself and refuses to run on a broken schema. The application factory gets a configuration and an injectable clock. The `users` and `sessions` tables exist, and every route except `GET /health` is closed to callers without a valid Session. There is no way to sign in yet, so a caller gets `401` everywhere except on `GET /health`. This is checked with API requests. Tests create Accounts and Sessions directly in the database.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] One shared function applies all committed migrations. The server start, the tests and the later command-line scripts use it.
- [ ] The first migration applies cleanly from the current empty migration journal. If the migrator fails on an empty journal, the ticket reports it.
- [ ] The server applies migrations before it starts listening. When a migration fails, it logs the message, does not accept requests and exits with code 1. This is covered by a test of the startup logic. If that is not practical, the ticket notes how it is checked by hand.
- [ ] `npm run db:migrate` still works as a manual command.
- [ ] The application factory takes the database and a second argument with the configuration and a clock. The existing tests are updated for the new signature only, with the same expectations.
- [ ] A test helper builds an in-memory database with migrations applied and cleans it up.
- [ ] A committed migration creates `users` and `sessions` with exactly the constraints in the spec: primary keys, `NOT NULL`, `UNIQUE` on `username`, `CHECK` on lower-case username, `role` and `is_active`, the foreign key from `sessions.user_id` with `ON DELETE CASCADE`, and the indexes on `sessions.user_id` and `sessions.expires_at`.
- [ ] Tests show that the database rejects a duplicate username, an upper-case username, an unknown role, an `is_active` value other than 0 or 1, and a Session for a missing Account. Deleting an Account removes its Sessions.
- [ ] Starting the server on an empty database file and calling `GET /health` with no cookie returns `200` with `{ "status": "ok" }`. The behavior of `GET /health` and of the error handlers is unchanged, including the `503` case.
- [ ] Any other request with no cookie returns `401` with `{ "error": "unauthorized" }`. This includes a path that does not exist.
- [ ] A `sid` cookie that is malformed, unknown, or whose Session has expired returns `401`. An expired Session row is deleted by that lookup.
- [ ] A valid Session of a Deactivated account returns `401`.
- [ ] A valid Session of an active Account reaches the rest of the application: an unknown path returns `404` with `{ "error": "not_found" }`, not `401`.
- [ ] The cookie value is hashed with SHA-256 and compared with `token_hash`. The raw token is never stored.
- [ ] Role and active status are read from the database on every request. Deactivating an Account in the database makes its next request return `401`.
- [ ] The public routes are named one by one in a single place. A router mounted after them is protected without extra work.
- [ ] The `cookie` package is added as a direct dependency at the version already installed.
- [ ] The README describes automatic migrations at start and the manual command.
- [ ] `npm test` and `npm run typecheck` pass.
