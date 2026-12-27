# 03: Sign out and the rest of the Session lifecycle

**What to build:** An Employee can sign out. The other agreed Session behaviors are completed: an Employee can have many Sessions at once, signing in again replaces the old Session on that device, and old Sessions are removed from the database when the server starts. The 7-day lifetime and its expiry check already exist from ticket 02.

**Blocked by:** 02 (Create the first Admin, sign in and check identity)

**Status:** ready-for-agent

- [ ] `POST /auth/logout` with a valid Session returns `204`, deletes that Session from the database, and clears the cookie with the same attributes. A later `GET /auth/me` with the old cookie returns `401`.
- [ ] `POST /auth/logout` without a valid Session returns `401`. It does not need a JSON body or the `application/json` content type.
- [ ] Signing out deletes only the current Session. A second Session of the same Account keeps working.
- [ ] One Account can hold several Sessions at once, with no limit.
- [ ] Signing in with a valid old Session cookie deletes that old Session and issues a new token. A malformed or unknown old cookie is ignored.
- [ ] When the server starts, all expired Sessions are deleted and unexpired ones stay.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
