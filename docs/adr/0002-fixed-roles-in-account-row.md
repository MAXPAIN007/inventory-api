# Three fixed roles stored in one column

Each Account has exactly one Role: `admin`, `manager` or `viewer`. The Role is a single column on the `users` table and routes check it with a middleware that lists the allowed roles. There are no permission tables.

We chose this over a permissions model (roles mapped to permissions, or per-Account permissions) because the shop has three clear levels of access and a permissions model adds tables, an admin interface and more tests for no current need. If finer control is needed later, it requires a schema change and a rewrite of the role checks.

## Consequences

- A route without an explicit role check is open to every signed-in Role. Every route that changes data must therefore declare its allowed roles.
- Operations on the caller's own session and password (`POST /auth/logout`, `GET /auth/me`, `PUT /auth/password`) are the exception: every signed-in Role may use them, and they do not use `requireRole`. This matches the access control rules in `CLAUDE.md`.
- The table and routes keep the name `users`. The value `viewer` was chosen over `user` so the Role name is not confused with "user" as any Account.
