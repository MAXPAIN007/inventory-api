Status: ready-for-agent

# Authentication

Vocabulary follows `GLOSSARY.md`. Decisions follow `docs/adr/0001-server-side-sessions-in-sqlite.md` and `docs/adr/0002-fixed-roles-in-account-row.md`.

## Problem Statement

The API has no access control. Anyone who can reach the server can call any endpoint. The warehouse needs only its own Employees to use the API, and different Employees need different levels of access: some administer Accounts, some record stock changes, some only look at data. Without authentication there is also no way to know who made a change, and no way to cut off an Employee who has left.

## Solution

Every Employee gets an Account created by an Admin. The Employee signs in with a username and password and receives a Session that lasts 7 days. The Session is carried in an HttpOnly cookie and stored on the server, so it can be ended at any moment. Each Account has one Role (Admin, Manager or Viewer).

Only `GET /health` and `POST /auth/login` are public. Every other route requires a valid Session by default. Routes that change data must also declare which Roles may use them. An Admin manages Accounts through the API. The first Admin is created with a command-line script on the server.

## User Stories

1. As an Employee, I want to sign in with my username and password, so that I can use the API.
2. As an Employee, I want my username to be case-insensitive when I sign in, so that a capital letter does not lock me out.
3. As an Employee, I want a wrong username and a wrong password to give the same error, so that nobody can find out which usernames exist.
4. As an Employee, I want to stay signed in for 7 days, so that I do not sign in at every shift.
5. As an Employee, I want my Session to end after 7 days even if I use it every day, so that a stolen cookie cannot be used forever.
6. As an Employee, I want to check who I am signed in as, so that a client can tell whether my Session is still alive.
7. As an Employee, I want to sign out, so that my Session ends on this device.
8. As an Employee, I want signing out on one device to leave my Sessions on other devices untouched, so that I do not lose work elsewhere.
9. As an Employee, I want to be signed in on several devices at once, so that I can use a phone and a desktop.
10. As an Employee, I want a new Session token each time I sign in, so that an old stolen token stops being useful.
11. As an Employee, I want my previous Session on this device to end when I sign in again, so that stale Sessions do not pile up.
12. As an Employee, I want to change my own password by giving my current password, so that I can replace a password I think is known to others.
13. As an Employee, I want all my other Sessions to end when I change my password, so that anyone using my old password is signed out.
14. As an Employee, I want to stay signed in on the device where I changed my password, with a new Session token, so that I do not have to sign in again.
15. As an Employee, I want a failed password change to leave my password and Sessions as they were, so that a typo does not damage my Account.
16. As an Employee, I want my password to be at least 12 and at most 128 characters long, with no composition rules, so that I can use a passphrase.
17. As an Employee, I want my password not to equal my username, so that the easiest guess is rejected.
18. As an Employee, I want repeated failed sign-ins to be slowed down, so that nobody can guess my password by trying many times.
19. As an Employee, I want the lockout to end by itself after 15 minutes, so that I am not locked out for good.
20. As an Employee, I want a successful sign-in to reset my failed-attempt count, so that earlier typos do not count against me.
21. As an Employee, I want my password never to be stored or logged in readable form, so that a leaked database or log does not expose it.
22. As an Employee, I want my Session token to be stored only as a hash on the server, so that a leaked database cannot be used to sign in as me.
23. As an Employee, I want my cookie to be hidden from page scripts and not sent on cross-site requests, so that other websites cannot use my Session.
24. As an Employee, I want a clear `401` when my Session is missing, expired or invalid, so that a client knows to ask me to sign in.
25. As an Employee, I want a clear `403` when my Role does not allow an action, so that I know the request was understood but not permitted.
26. As an Admin, I want to create an Account with a username, password and Role, so that a new Employee can start working.
27. As an Admin, I want a duplicate username to be rejected, so that two Accounts never share a username.
28. As an Admin, I want to list all Accounts, so that I can see who has access and with which Role.
29. As an Admin, I want to look up one Account by its id, so that I can check its Role and status.
30. As an Admin, I want to change an Account's Role, so that I can promote or demote an Employee.
31. As an Admin, I want a Role change to apply at once, so that a demoted Employee cannot keep acting with the old Role.
32. As an Admin, I want to deactivate an Account, so that an Employee who has left loses access immediately.
33. As an Admin, I want deactivation to end all that Account's Sessions, so that the Employee is signed out everywhere.
34. As an Admin, I want a Deactivated account to be kept, so that history can still refer to it.
35. As an Admin, I want to reactivate a Deactivated account, so that a returning Employee does not need a new username.
36. As an Admin, I want to set a new password for another Account, so that an Employee who forgot theirs can get back in.
37. As an Admin, I want a password reset to end all that Account's Sessions, so that nobody keeps access through the old password.
38. As an Admin, I want to be unable to change my own Role or status, so that I cannot lock myself out or remove my own rights by mistake.
39. As an Admin, I want to be unable to remove the last active Admin, so that the system never ends up with nobody who can manage Accounts.
40. As an Admin, I want this rule to hold even when two requests arrive at the same time, so that a race cannot break it.
41. As an Admin, I want a request that changes an Account and ends its Sessions to succeed or fail as one unit, so that an Account is never half-changed.
42. As an Admin, I want my own use of the API to follow the same business rules and data integrity limits as everyone else's, so that full access does not mean unchecked access.
43. As a Manager, I want to be able to use the API for viewing and creating warehouse records, so that I can record stock changes. The exact rules come from the Inventory topic.
44. As a Manager, I want to be refused on every Account management endpoint, so that I cannot change who has access.
45. As a Viewer, I want to sign in, check who I am, change my own password and sign out, so that I can manage my own Session like any other Employee.
46. As a Viewer, I want to be refused on every Account management endpoint, so that I cannot change who has access.
47. As the person who runs the server, I want a command that creates the first Admin, so that the system can be started without a public sign-up.
48. As the person who runs the server, I want that command to refuse to run when an Admin already exists, so that it cannot be used to add Admins behind the API's back.
49. As the person who runs the server, I want the command to ask for the password without showing it and without writing it to logs or shell history, so that the password stays secret.
50. As the person who runs the server, I want a command that resets the password of an Account with the Role `admin`, so that a lost Admin password can be recovered.
51. As the person who runs the server, I want that command to refuse Accounts that are not Admins, so that it is not used as a back door around the API for other Roles.
52. As the person who runs the server, I want that command to end the Admin's Sessions, so that old access does not survive a reset.
53. As the person who runs the server, I want database migrations to run when the server starts, so that I cannot forget them.
54. As the person who runs the server, I want the server to exit with code 1 and not accept requests when a migration fails, so that it never runs on a broken schema.
55. As the person who runs the server, I want the cookie to be marked Secure in production, and the server to refuse to start if I turn that off there, so that the Session cannot travel over plain HTTP by mistake.
56. As the person who runs the server, I want to tell the server how many trusted proxies sit in front of it, so that failed-attempt counting uses the real client address and not the proxy's.
57. As the person who runs the server, I want a forged forwarding header to have no effect when I have not configured a proxy, so that an attacker cannot dodge the lockout.
58. As the person who runs the server, I want expired Sessions to be removed from the database, so that the table does not grow without limit.
59. As the person who runs the server, I want old failed-attempt records to be removed from memory, so that memory does not grow without limit.
60. As a developer, I want a new route to be closed by default, so that I cannot publish an endpoint by forgetting to protect it.
61. As a developer, I want a simple way to state which Roles may use a route, so that role checks are consistent and easy to review.
62. As a developer, I want the current time to be injectable, so that tests can cover Session expiry and lockout without waiting.
63. As a developer, I want tests to be able to use cheap password-hashing settings, so that the test suite stays fast.

## Implementation Decisions

### Access model

- Public routes are exactly `GET /health` and `POST /auth/login`. They are named one by one, not by router. Everything mounted after them requires a valid Session.
- A request without a valid Session gets `401` with `{ "error": "unauthorized" }`. This applies to unknown paths too, so a missing route behind authentication returns `401`, not `404`, for an anonymous caller.
- Three fixed Roles: `admin`, `manager`, `viewer`. The Role is one column on the Account record. There are no permission tables.
- Role and active status are read from the database on every authenticated request. A Role change or deactivation takes effect on the next request.
- A role check returns `403` with `{ "error": "forbidden" }`. A route with no role check is open to every authenticated Role. Every route that creates, changes or deletes data must declare its Roles. This rule is recorded in `CLAUDE.md`.
- Own-session and own-password operations are open to all three Roles and have no role check.
- The role matrix for warehouse data is out of scope here. It is decided in the Inventory topic. For Account management, only `admin` is allowed.

### Modules

- **Authentication middleware**: finds the Session from the cookie, rejects missing, unknown or expired Sessions and Deactivated accounts, and attaches the signed-in Account and the Session id to the request.
- **Role middleware**: takes a list of allowed Roles and rejects other Roles with `403`.
- **Session service**: creates a Session, looks it up by token, deletes one Session, deletes all Sessions of an Account, and deletes expired Sessions.
- **Password hashing module**: hashes a password and checks a password against a stored hash.
- **Login throttle**: counts failed sign-ins per username and client address, blocks after repeated failures, and removes stale counters.
- **Account service**: creates Accounts, lists and reads them, changes Role and status, sets passwords. It enforces the last-Admin rule.
- **Routers**: an `auth` router (`login`, `logout`, `me`, own password) and a `users` router (Account management).
- **Configuration**: gains the cookie-secure setting and the trusted-proxy setting.
- **Command-line scripts**: create the first Admin and reset a password.
- **Application factory**: now takes the database and a second argument with the configuration and a clock, and an optional password-hashing cost override for tests. The HTTP behavior of `GET /health` does not change, and the existing tests are updated for the new signature only.

### Sessions and cookie

- The token is 32 bytes from a cryptographically secure random source, written in the cookie as base64url.
- The database stores only the SHA-256 hash of the token. That hash is also the Session's identifier. Lookup is a plain equality match. The token has 256 bits of entropy, so a timing attack is not a concern.
- A Session lasts exactly 7 days from creation. Use never extends it.
- The cookie is named `sid`, with `HttpOnly`, `SameSite=Strict`, `Path=/` and a lifetime of 604800 seconds. `Secure` is set from configuration.
- Sign-in always issues a new token. If the request carries a valid old Session cookie, that Session is deleted.
- One Account can have many Sessions. There is no limit.
- Sign-out deletes only the current Session and clears the cookie with the same attributes. Success returns `204`.
- An expired Session found during a lookup is deleted and the request gets `401`. All expired Sessions are also deleted at server start.
- Expiry is decided by the server clock only.

### Passwords and usernames

- Hash: asynchronous scrypt with `N=2^17`, `r=8`, `p=1`, a 64-byte key and a 16-byte random salt, and a memory limit (`maxmem`) of 256 MiB. Node's default limit of 32 MiB is too small for `N=2^17` and makes hashing fail. The parameters match the OWASP Password Storage Cheat Sheet.
- The stored value carries its own parameters, in the form `scrypt$N$r$p$salt$hash`, so parameters can be raised later without a data migration. Rehashing at sign-in is out of scope.
- Hashes are compared in constant time.
- Hashing is asynchronous. It always runs before a database transaction starts, because the transaction is synchronous.
- Password: 12 to 128 characters, no composition rules, must not equal the username.
- Username: 3 to 32 characters from `a-z`, `0-9`, `.`, `_`, `-`. It is stored in lower case. Input is lower-cased before it is checked or compared.
- JSON request bodies are limited to 10 KB.

### Sign-in

- `POST /auth/login` takes `{ "username", "password" }`. Success returns `200` with `{ "user": { "id", "username", "role" } }` and sets the cookie.
- Every failure of credentials (unknown username, wrong password, Deactivated account) returns the same `401` with `{ "error": "invalid_credentials" }`.
- The cost of checking must be comparable for an existing and a non-existing Account. For an unknown username the server runs a scrypt check with the same parameters against a fixed dummy hash. The spec does not promise identical response time, only comparable computational cost.
- After the asynchronous password check succeeds, the Session is created inside a transaction. The transaction first confirms that the Account is still active and that its password hash has not changed since it was read. If either check fails, the response is the same `401 invalid_credentials` and no Session is created.
- Throttling: 5 consecutive failures for the same username and client address block further attempts for that pair for 15 minutes. A blocked attempt returns `429` with `{ "error": "too_many_attempts" }` and a `Retry-After` header. A blocked attempt is rejected before any password hashing. A successful sign-in clears the counter. The username part is the normalized username, and unknown usernames are counted too.
- Counters live in process memory and are lost on restart. Stale counters are removed so memory does not grow without limit.
- The client address is the socket address unless `TRUST_PROXY` is set. `TRUST_PROXY` is a whole number of trusted proxies, off by default, and must match the real proxy topology. When it is off, forwarding headers are ignored.

### Request validation and errors

- Error bodies keep the existing shape `{ "error": "<code>" }`.
- Invalid body, missing fields or bad values: `400` with `invalid_request`.
- A request that has a body but is not `application/json`: `415` with `unsupported_media_type`. Endpoints without a body, such as sign-out, skip this check.
- `GET /auth/me` returns `200` with `{ "user": { "id", "username", "role" } }`.
- Passwords and password hashes never appear in logs or responses. The raw Session token appears only in the `Set-Cookie` header of the response that issues it, and never in a JSON response body or in logs.

### Account management (Admin only)

- `POST /users` takes `{ "username", "password", "role" }` and returns `201` with the Account. A duplicate username returns `409` with `username_taken`.
- `GET /users` returns all Accounts. There is no pagination, because the shop is small. `GET /users/:id` returns one Account, or `404` with `not_found`.
- The Account representation contains `id`, `username`, `role`, `isActive`, `createdAt` and `updatedAt`. It never contains the password hash.
- `PATCH /users/:id` takes `role` and/or `isActive`, at least one, and returns the updated Account.
- `PUT /users/:id/password` takes `{ "newPassword" }` and returns `204`.
- An Admin cannot change their own Role or status. The response is `403` with `cannot_modify_self`. An Admin changes their own password with the own-password endpoint, not with the reset endpoint, and the reset endpoint refuses the caller's own Account with the same `403` and `cannot_modify_self`.
- Changing a Role to a non-Admin, or deactivating an Account, is refused with `409` and `last_admin` when it would leave no active Admin. The check and the change happen in one transaction that takes the write lock first.
- Deactivation and the deletion of that Account's Sessions happen in one transaction. A password reset and the deletion of the Account's Sessions happen in one transaction.
- Accounts are never deleted through the API.

### Own password

- `PUT /auth/password` takes `{ "currentPassword", "newPassword" }`, for any Role.
- The current password is checked first. A wrong current password returns `403` with `invalid_current_password`, not `401`, so a client does not mistake it for an expired Session. The failed check does not change anything.
- The new hash is written only if the stored hash is still the one that was checked. If it has changed in the meantime, the response is `409` with `conflict`.
- In one transaction, the Account is confirmed to be still active, the password is replaced, all of the Account's Sessions are deleted and one new Session is created. If the Account has been deactivated in the meantime, nothing changes and the response is `401` with `unauthorized`. The response sets a new cookie and returns `204`.

### Command-line scripts

- `create-admin` creates an Admin only if no Account with the Role `admin` exists. Otherwise it exits with an error.
- `reset-admin-password` recovers the password of an existing Account that has the Role `admin`. It refuses an unknown username and an Account with any other Role, and it exits with an error in both cases. On success it replaces the password and deletes all Sessions of that Account in one transaction. It may be used on a deactivated Admin without reactivating it. Other Roles are reset through the API by an Admin.
- Both ask for the password interactively, with the typed characters not shown, and never write it to logs, arguments or the environment.
- Both use the same password rules and hashing as the API. The logic sits in functions that take the database, the username and the password as arguments. The terminal prompt is a thin layer on top.
- Both run migrations before they act.

### Schema

- **users**:
  - `id`: integer, `PRIMARY KEY AUTOINCREMENT`, so an id is never reused.
  - `username`: text, `NOT NULL`, `UNIQUE`, with `CHECK (username = lower(username))`. Format and length are validated by the application.
  - `password_hash`: text, `NOT NULL`.
  - `role`: text, `NOT NULL`, with `CHECK (role IN ('admin', 'manager', 'viewer'))`.
  - `is_active`: integer, `NOT NULL`, `DEFAULT 1`, with `CHECK (is_active IN (0, 1))`.
  - `created_at` and `updated_at`: integer milliseconds since the Unix epoch, both `NOT NULL`.
- **sessions**:
  - `token_hash`: text, `PRIMARY KEY`. It is the SHA-256 of the token in hexadecimal (64 characters).
  - `user_id`: integer, `NOT NULL`, `FOREIGN KEY` to `users(id)` with `ON DELETE CASCADE`, with an index.
  - `created_at` and `expires_at`: integer milliseconds, both `NOT NULL`, with an index on `expires_at` for cleanup.
- Foreign keys are already enabled by the database client.

### Migrations and configuration

- Migrations are generated with the existing `db:generate` script and committed.
- Migrations run automatically when the server starts. If a migration fails, the server logs the message, does not accept requests, and exits with code 1. `npm run db:migrate` stays available for manual use. Tests and the two scripts use the same migration function.
- Configuration adds `COOKIE_SECURE` and `TRUST_PROXY`. When `NODE_ENV` is `production`, `COOKIE_SECURE` defaults to true, and setting it to false stops the server from starting. Outside production it defaults to false.
- Configuration problems are reported together, in the way `loadConfig` already does, and never echo values.
- The `cookie` package is added as a direct dependency, at the version already installed through Express. The README of the skeleton is updated when the related behavior is implemented.

## Testing Decisions

A good test checks behavior that a caller can see: status codes, response bodies, cookies and the effect on later requests. It does not check how modules call each other or what the code looks like inside.

Three seams are agreed. Fewer is better, and the first carries almost everything.

1. **HTTP seam (main)**. Tests call the application factory with an in-memory database that has the migrations applied, a configuration, and a controllable clock, and send requests with `supertest`. This covers sign-in, sign-out, `me`, Session expiry, new-token-on-sign-in, the lockout and its reset, cookie attributes, `Secure` handling, default-closed routes (including an unknown route returning `401`), role checks per Role, Account management, the self-change rule, the last-Admin rule, Session deletion on deactivation, password reset and password change, the `409 conflict` path, request validation, `415` handling and the invalid-credentials response for unknown, wrong-password and deactivated cases. The clock lets tests move past 7 days or 15 minutes without waiting. Tests read the database directly only to confirm what the API promises, for example that the stored value is a hash and not the token, and that Sessions are gone after a deactivation.
2. **Password hashing seam (narrow)**. The application factory accepts an internal hashing-cost override so the HTTP tests run with cheap parameters. The override is not read from the environment, so production cannot lower it. One dedicated test uses the production parameters `N=2^17`, `r=8`, `p=1` and performs a real hash and a real check: a correct password passes, a wrong one fails, and the stored string carries those parameters. It does not only compare the format of the string.
3. **Script seam (narrow)**. The functions behind `create-admin` and `reset-admin-password` are tested directly against an in-memory database: the first Admin is created, a second is refused, a reset replaces the password and deletes the Sessions. The terminal prompt itself is not covered by automated tests. It is checked by hand, including that typed characters are not shown.

Further test decisions:

- Configuration rules (`COOKIE_SECURE` in production, `TRUST_PROXY`) are tested in the way `tests/config.test.ts` tests the existing variables.
- Startup behavior (a failed migration exits with code 1) is tested by calling the startup logic with a failing migration, not by starting a real process, where this is practical. If it is not practical, the ticket says how it is checked by hand.
- The check that unknown and known usernames cost a comparable amount is a design requirement, not a timing test. Timing tests are flaky and are not written. A test may confirm that a hashing check is performed for an unknown username.
- Concurrency rules (the last-Admin rule, the compare-and-set on password change) are tested by making the competing state change between the check and the write, as far as the seams allow.
- Exception to the HTTP seam, approved by the user: the cleanup of expired failed-attempt counters in the sign-in throttle is hard to see through HTTP, so it is checked with a narrow test of the throttle module and the injected clock. No other behavior uses this exception.
- Existing tests are updated for the new application-factory signature. Their behavior and expectations for `GET /health` and the error handlers do not change.
- Prior art: `tests/health.test.ts` and `tests/errors.test.ts` for HTTP tests with `supertest`, `tests/config.test.ts` for configuration, and `tests/db.test.ts` for database setup and cleanup.
- Regression tests of earlier functionality, `GET /health` in particular, must pass before each merge, as `CLAUDE.md` requires.

## Out of Scope

- Public registration, email, password reset by email, two-factor authentication.
- "Remember me" and any extension of a Session.
- Listing Sessions or signing out other devices on demand.
- Rehashing a password at sign-in when the parameters change.
- An audit log of Admin actions.
- CORS and extra security headers. The client is assumed to share the server's origin.
- Deleting Accounts.
- The role matrix for warehouse data, and any inventory endpoint. These belong to the Inventory topic.
- Sharing failed-attempt counters between several server processes.
- Updating the README. It is updated when the matching behavior is implemented.

## Further Notes

- The tickets are in `.scratch/authentication/issues/`, numbered 01 to 09 in dependency order. Each ticket can be checked with an API request. The sign-in ticket (02) was checked for a further split and cannot be cut, because hashing, the first Account and sign-in are each useless for an API check alone.
- The words "user" and "users" remain only in the table name and the `/users` routes. In prose and in the glossary, the person is an Employee and the record is an Account.
- Approved by the user during the spec review, in addition to the grilling decisions: the `403 invalid_current_password` response for a wrong current password, the `403 cannot_modify_self` response, the rule that an Admin resets their own password through the own-password endpoint only, `204` as the response of the own-password change, the `409 username_taken` response, and an unpaginated `GET /users`. The `409 conflict` response was approved earlier, in the grilling.

## Amendments after the final review

Approved by the user after the final code review of the whole project. Each amendment names the earlier line it changes. The earlier text above is kept as it was, because this feature is complete and its files are reviewed by a mentor. Where the two disagree, this section is the current rule.

1. **Throttle levels** (changes the throttling rule in Implementation Decisions). Failed attempts are counted at three levels, each with a 15-minute block, and a blocked attempt is rejected before any password hashing:
   - Sign-in: 5 per normalized username and client address, as before.
   - Password change (`PUT /auth/password`): 5 wrong current passwords per Account, whatever the Session or the address. Another Session of the Account, or another address, gives no new budget.
   - Address: 30 failures per client address over all usernames and Accounts, shared by sign-in and password change. A successful attempt takes back only its own count from the address, and an attempt refused by a blocked username or Account does not count against the address.
   - A correct current password counts as a success, not a failure.
2. **Bounded memory and hashing.** Each counter table holds at most 10,000 entries. A full table drops the oldest entry that is not blocked, never a block, and refuses a new key when every entry is blocked. At most 2 scrypt operations run at once and at most 64 wait; a request beyond that gets `503` with `{ "error": "service_busy" }` and `Retry-After: 1`. One scrypt operation needs about 128 MiB, so the limit keeps the memory of hashing near 256 MiB and leaves libuv threads free. A request that ends with `503` is not counted as a failed attempt: the attempt is taken back from the subject and from the address.
3. **Order of checks of `PUT /auth/password`** (changes "The current password is checked first"). The body is validated first: its structure, its fields and the rules for the new password. The current password is checked after that. A wrong current password together with a new password that breaks the rules gets `400 invalid_request`, not `403`. Such a request is not counted as a failed attempt.
4. **Unknown fields.** Every JSON body endpoint (`POST /auth/login`, `PUT /auth/password`, `POST /users`, `PATCH /users/:id`, `PUT /users/:id/password`) answers `400 invalid_request` to a field it does not know. This matches the Inventory routes. The test of the 10 KB body pads the body with an unknown field, so its first request now expects `400` and not `401`.
5. **Expired Sessions at run time** (adds to story 58 and to the line about deletion at server start). While the server runs, expired Sessions are also deleted once an hour. An active Session is never deleted by it. A failed run is logged by message only and the next run tries again. The timer does not keep the process alive and stops at shutdown before the database is closed.
6. **Busy database.** `SQLITE_BUSY` (another connection holds the write lock for longer than the 5-second wait) is answered with `503` `{ "error": "service_busy" }` and `Retry-After: 1`. The request changed nothing. Every other database error stays `500 internal_error`.
7. **Startup warnings.** At start the server prints a warning when the Session cookie has no `Secure` attribute, when `TRUST_PROXY` is set (a client that can reach the port directly can forge its address), and, in production, when `TRUST_PROXY` is not set. A warning never contains a value from the environment. The README describes the secure configuration.
8. **Session cookie.** The cookie that starts a Session and the cookie that clears it are built in one place. Their attributes did not change.
9. **Tests.** The tests of the password change no longer depend on how many times the clock is read: the competing change is made at the first clock read after the new password is hashed. The token for an unknown username is checked against a dummy hash, and its format, its scrypt parameters, its salt (16 bytes) and its key (64 bytes) are tested, together with the fact that an unknown username runs one full scrypt operation.
