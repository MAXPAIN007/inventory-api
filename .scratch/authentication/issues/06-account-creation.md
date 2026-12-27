# 06: Role checks and Account creation

**What to build:** An Admin can create Employees' Accounts and see them. The ticket adds the role check that every later data-changing route must use, and the first Admin-only routes.

**Blocked by:** 02 (Create the first Admin, sign in and check identity)

**Status:** ready-for-agent

- [ ] A role middleware takes a list of allowed Roles. A signed-in caller with another Role gets `403` with `{ "error": "forbidden" }`. An anonymous caller still gets `401`.
- [ ] `POST /users` takes `{ "username", "password", "role" }` and returns `201` with the Account. The representation has `id`, `username`, `role`, `isActive`, `createdAt` and `updatedAt`, and never the password hash.
- [ ] The username and password rules are enforced. An unknown Role, a missing field or an invalid body returns `400` with `invalid_request`. A request that is not `application/json` returns `415`.
- [ ] A username that already exists, in any letter case, returns `409` with `{ "error": "username_taken" }`.
- [ ] `GET /users` returns all Accounts without pagination. `GET /users/:id` returns one Account, and returns `404` with `not_found` for an id that does not exist or is not a whole number.
- [ ] `POST /users`, `GET /users` and `GET /users/:id` return `403` for `manager` and `viewer`, and `401` for anonymous callers.
- [ ] An Account created through the API can sign in with the given password and has the given Role.
- [ ] `created_at` and `updated_at` come from the injected clock.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
