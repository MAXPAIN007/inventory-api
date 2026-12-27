# inventory-api

Inventory management API for a small shop.

The API has three parts:

- **Authentication.** Sign-in with a username and password, server-side
  Sessions in a cookie, three fixed Roles (`admin`, `manager`, `viewer`), and
  Account management by an Admin.
- **Inventory.** Products, Stock movements (Receipts and Write-offs), the
  Movement history of a Product and the current Stock level of every Product.
  See [Inventory](#inventory).
- **Operations.** A health endpoint, two command-line scripts for the first
  Admin and for a lost Admin password, and migrations that run at start.

Every route except `GET /health` and `POST /auth/login` needs a Session. The
Roles are checked by the server. See [Access](#access).

## Requirements

- Node.js 22 or newer
- npm

`better-sqlite3` is a native module. `npm install` downloads a prebuilt binary
when one exists for your platform and Node version.

### Why `better-sqlite3` is pinned to 12.11.1

`better-sqlite3` is pinned to the exact version `12.11.1` (no `^`). Version 13.x
ships prebuilt binaries inside the package and sets `"gypfile": false`.
`package-lock.json` does not record the `gypfile` field. When npm installs from
a lockfile (`npm ci`), it ignores `gypfile: false` and runs `node-gyp rebuild`
because the package contains a `binding.gyp`. On a machine without a C++
toolchain (for example, Windows without Visual Studio Build Tools) this fails.
This is an npm bug: [npm/cli#9837](https://github.com/npm/cli/issues/9837).
Version 12.11.1 has an `install` script (`prebuild-install`), so
`npm ci` downloads a prebuilt binary instead.

Remove the pin only after npm/cli#9837 is fixed and `npm ci` is checked on a
machine without a C++ toolchain. The install step downloads the binary from
the network.

### Dependency overrides

`package.json` overrides `esbuild` to `0.25.12` for `@esbuild-kit/core-utils`
(a dependency of `drizzle-kit`). This removes an `npm audit` advisory for
`esbuild` (GHSA-67mh-4wv8-2f99) in a development tool. Remove the override
when `drizzle-kit` no longer depends on `@esbuild-kit/*`.

## Setup

```sh
npm install
npm run dev
```

## Scripts

| Script                 | What it does                                            |
| ---------------------- | ------------------------------------------------------- |
| `npm run dev`          | Starts the server with auto-reload (`tsx watch`).       |
| `npm run build`        | Compiles `src/` to `dist/`.                             |
| `npm start`            | Runs the compiled server (`node dist/server.js`).       |
| `npm test`             | Runs the test suite once (Vitest).                      |
| `npm run typecheck`    | Type-checks `src/` and `tests/` without emitting files. |
| `npm run db:generate`  | Generates SQL migrations from `src/db/schema.ts`.       |
| `npm run db:migrate`   | Applies generated migrations to the database file.      |
| `npm run create-admin` | Creates the first Admin (see [First Admin](#first-admin)). |
| `npm run reset-admin-password` | Sets a new password for an Admin (see [Lost Admin password](#lost-admin-password)). |

### Migrations

The server applies all committed migrations by itself, before it starts
listening. If a migration fails, it logs the message, does not accept requests
and exits with code 1. You can also apply them by hand with
`npm run db:migrate`. The server creates the `data/` directory on start. If
you run `db:migrate` first, create `data/` yourself.

### Access

Every route except `GET /health` and `POST /auth/login` requires a valid
Session, sent in the `sid` cookie. A request without one gets
`401 {"error":"unauthorized"}`, also for a path that does not exist.

A Session lasts 7 days from sign-in and using it does not extend it. Expired
Sessions are refused at once. The server also deletes them from the database
when it starts and then once an hour while it runs. A Session that has not
expired is never deleted by this cleanup.

### Sign-in throttle

Failed attempts are counted at three levels. A level that reaches its limit
refuses further attempts for 15 minutes. The block ends by itself.

| Level | Counted by | Limit | Applies to |
| --- | --- | --- | --- |
| Sign-in | username and client address | 5 | `POST /auth/login` |
| Password change | Account (any address, any Session) | 5 | `PUT /auth/password` |
| Address | client address, over all usernames and Accounts | 30 | both routes together |

- The attempt that reaches the limit is still processed. The next one gets
  `429 {"error":"too_many_attempts"}` with a `Retry-After` header in seconds.
- A blocked attempt gets `429` even with the correct password, and the server
  does not hash the password for it. A blocked attempt does not count against
  the address, so one blocked Employee does not block the office.
- Attempts for an unknown username count in the same way.
- A successful sign-in, or a correct current password, clears the counter of
  that username or Account. It takes back only its own attempt from the address
  counter, so a client cannot reset the address counter by signing in to an
  Account of its own.
- The Account limit for a password change holds for another Session of the
  same Account and for another address. An invalid body or a missing Session
  is answered before any counting.
- A different username, Account or address is not affected, unless the address
  counter itself has been reached.

Memory and CPU are bounded:

- Each of the three tables (sign-in counters, password-change counters and
  address counters, which both routes share) holds at most 10,000 entries. When a table is full, the oldest entry that is not blocked is
  dropped. Active blocks are never dropped, so flooding the server with random
  usernames cannot clear a block. If every entry is blocked, a new key is
  refused with `429` until the first block ends.
- Hashing a password with scrypt needs about 128 MiB. At most 2 hashing
  operations run at the same time, and at most 64 more wait. Another request
  that needs hashing gets `503 {"error":"service_busy"}` with
  `Retry-After: 1`.

The counters live in process memory. They are lost on restart and are not
shared between several server processes. Expired blocks and old failures are
removed from memory.

#### Client address

By default the client address is the socket address, and forwarding headers
such as `X-Forwarded-For` are ignored. If the server runs behind reverse
proxies, set `TRUST_PROXY` to the number of proxies between the client and the
server (for example `1` for one proxy). The server then takes the client
address from `X-Forwarded-For`, counting from the end of the header.

**`TRUST_PROXY` must match the real proxy topology.**

- If it is too low (or off) behind a proxy, every client shares the proxy's
  address, and a few failed sign-ins can block everyone who uses that username.
- If it is too high, or set when no proxy is in front, a client can forge
  `X-Forwarded-For` and avoid the block.

An invalid value stops the server at start, with the other configuration
problems, and the value is not printed.

### First Admin

There is no public registration. Create the first Admin on the server:

```sh
npm run create-admin
```

The command applies migrations, then asks for a username and a password. The
password is typed twice and is not shown. It needs an interactive terminal. It
never takes the password from arguments, the environment or logs. If an `admin`
Account already exists (even a Deactivated one), the command exits with an
error. You can give the username as an argument: `npm run create-admin -- boss`.

Username: 3 to 32 characters of `a-z`, `0-9`, `.`, `_` and `-`. Input is
lower-cased. Password: 12 to 128 characters, and not equal to the username.

### Lost Admin password

If an Admin forgets their password and no other Admin can reset it through the
API, reset it on the server:

```sh
npm run reset-admin-password
```

The command applies migrations, then asks for the username and the new
password. The password is typed twice and is not shown. It needs an interactive
terminal. It never takes the password from arguments, the environment or logs.
You can give the username as an argument:
`npm run reset-admin-password -- boss`.

It works only for an Account with the Role `admin`. For any other username or
Role it exits with an error and changes nothing. It deletes all Sessions of the
Account, so the Admin must sign in again. A Deactivated Admin can be reset, and
stays Deactivated. The password follows the same rules as above.

## Configuration

| Variable        | Default                                  | Rule                                                                   |
| --------------- | ---------------------------------------- | ---------------------------------------------------------------------- |
| `PORT`          | `3000`                                   | Integer from 1 to 65535.                                               |
| `DATABASE_FILE` | `./data/inventory.db`                    | Must not be empty.                                                     |
| `COOKIE_SECURE` | `true` in production, otherwise `false`  | `true` or `false`. `false` is refused when `NODE_ENV` is `production`. |
| `TRUST_PROXY`   | `0` (off)                                | Whole number of trusted reverse proxies in front of the server. See [Client address](#client-address). |
| `NODE_ENV`      | not set                                  | Only the value `production` changes behavior (the default above).      |

`.env.example` only documents these variables. **The server does not load
`.env` files automatically.** Set the variables in your shell or process
manager. The server validates them at startup. If a value is invalid, it
prints every problem to stderr, without the values, and exits with code 1.

The database file and its SQLite companion files (`-wal`, `-shm`, `-journal`)
are ignored by Git. The server creates the `data/` directory on start.

### Secure configuration

For local development nothing is needed: the server runs over HTTP, and the
Session cookie has no `Secure` attribute. At start the server prints a warning
for each setting below that is easy to get wrong. A warning is not an error and
never contains a value from the environment.

For production:

1. Set `NODE_ENV=production`. The Session cookie then has the `Secure`
   attribute and the browser sends it only over HTTPS. Serve the API over HTTPS
   at the reverse proxy. Without `NODE_ENV=production` (and without
   `COOKIE_SECURE=true`) the server warns that cookies are sent without
   `Secure`.
2. If a reverse proxy sits in front of the server, set `TRUST_PROXY` to the
   number of proxies. The proxy must add the real client address at the end of
   `X-Forwarded-For` (for example `proxy_set_header X-Forwarded-For
   $proxy_add_x_forwarded_for;` in nginx). In production without `TRUST_PROXY`
   the server warns that every client may appear to share the proxy address.
3. Let only the proxy reach the port of the server (bind to a private
   interface or use a firewall rule). If a client can reach the server
   directly, it can forge `X-Forwarded-For` and avoid the sign-in limits. When
   `TRUST_PROXY` is set the server warns about this.
4. Run one server process per database file. The sign-in counters are not
   shared between processes.

## API

### Rules for every route

- A JSON body is at most 10 KB: `413 {"error":"payload_too_large"}` for a
  larger one. The content type must be `application/json`:
  `415 {"error":"unsupported_media_type"}` for another one.
- A body that is not valid JSON, is not an object, has a missing or wrong field,
  or has a field the route does not know is `400 {"error":"invalid_request"}`.
  An unknown field is never ignored, so a client cannot send a field such as
  `isAdmin` and have it silently dropped.
- The Role of the caller is checked before the body is read.
- Error bodies are always `{"error":"<code>"}`. Some add a field, for example
  `available`.
- `503 {"error":"service_busy"}` with `Retry-After: 1` means that the request
  changed nothing and may be repeated: another connection held the database
  write lock for longer than the server waits (5 seconds), or the queue for
  password hashing is full. Other errors of the database are
  `500 {"error":"internal_error"}`.
- Unknown routes return `404 {"error":"not_found"}` for a signed-in caller.

### `GET /health`

Checks that the server is running and the database answers a `SELECT 1`.

- `200 {"status":"ok"}` when the database is reachable.
- `503 {"status":"error"}` when it is not. The body never contains internal
  details. The reason is written to the server log.

### `POST /auth/login`

Public. Body (JSON, at most 10 KB): `{ "username", "password" }`. The username
is not case-sensitive.

- `200 {"user":{"id","username","role"}}` and a `sid` cookie. The cookie is
  `HttpOnly`, `SameSite=Strict`, `Path=/`, lasts 604800 seconds (7 days) and
  has `Secure` as configured. The Session ends 7 days after sign-in. Using it
  does not extend it. The token appears only in this cookie.
- `401 {"error":"invalid_credentials"}` for an unknown username, a wrong
  password or a Deactivated account. The three cases look the same.
- `429 {"error":"too_many_attempts"}` and a `Retry-After` header (seconds) when
  the same username and client address have failed 5 times in a row, or the
  client address has failed 30 times over all usernames. See
  [Sign-in throttle](#sign-in-throttle).
- `400 {"error":"invalid_request"}` for a body that is invalid, has missing or
  wrong fields, or has a field other than `username` and `password`.
- `503 {"error":"service_busy"}` when the queue for password hashing is full.
- `413 {"error":"payload_too_large"}` for a body over 10 KB.
- `415 {"error":"unsupported_media_type"}` for a body that is not
  `application/json`.

### `POST /auth/logout`

Requires a Session, for every Role. It takes no body.

- `204` with no body. The Session of the request is deleted, and a `Set-Cookie`
  clears the `sid` cookie with the same attributes as at sign-in. Other Sessions
  of the Account stay.
- `401 {"error":"unauthorized"}` without a valid Session.

### `PUT /auth/password`

Requires a Session, for every Role. Body (JSON, at most 10 KB):
`{ "currentPassword", "newPassword" }`. The new password follows the same
rules as at account creation (12 to 128 characters, not equal to the username).

- `204` with no body, and a new `sid` cookie with the same attributes as at
  sign-in. The new password works at sign-in and the old one does not. Every
  earlier Session of the Account ends, including the one used for the request.
  Only the new Session exists, so the Employee stays signed in on this device.
- `401 {"error":"unauthorized"}` without a valid Session. It is also returned
  if, while the request runs, the Account is Deactivated or the Session of the
  request ends or expires. Nothing changes in that case.
- `403 {"error":"invalid_current_password"}` for a wrong current password. The
  password and the Sessions stay as they were. The attempt counts against the
  limits in [Sign-in throttle](#sign-in-throttle).
- `400 {"error":"invalid_request"}` for an invalid body, a field other than
  `currentPassword` and `newPassword`, or a new password that breaks the rules.
  Nothing changes. The body is checked before the current password, so a wrong
  current password together with a new password that breaks the rules gets
  `400`, not `403`. Such a request is not counted as a failed attempt.
- `429 {"error":"too_many_attempts"}` with `Retry-After` after 5 wrong current
  passwords for the Account, or 30 failures from the client address. It holds
  for any Session of the Account and any address. The password is not checked
  while it lasts, even if it is correct.
- `503 {"error":"service_busy"}` when the queue for password hashing is full.
- `409 {"error":"conflict"}` if the stored password changed after it was
  checked (for example, a concurrent change). Nothing changes.
- `413` and `415` as for `POST /auth/login`.

Replacing the password, ending the Sessions and creating the new Session
happen in one transaction.

### `GET /auth/me`

Requires a Session, for every Role.

- `200 {"user":{"id","username","role"}}`
- `401 {"error":"unauthorized"}` without a valid Session.

### `POST /users`

Admin only. Body (JSON, at most 10 KB): `{ "username", "password", "role" }`.
`role` is `admin`, `manager` or `viewer`. The username is stored in lower case.

- `201` with the Account: `{"id","username","role","isActive","createdAt","updatedAt"}`.
  Times are milliseconds since the Unix epoch. The password hash is never shown.
- `400 {"error":"invalid_request"}` for an invalid body, a field other than
  `username`, `password` and `role`, an unknown Role or a username or password
  that breaks the rules.
- `503 {"error":"service_busy"}` when the queue for password hashing is full or
  the database stays locked. Nothing is created.
- `409 {"error":"username_taken"}` if the username exists in any letter case.
- `401` without a Session. `403 {"error":"forbidden"}` for `manager` and `viewer`.
- `413` and `415` as for `POST /auth/login`.

### `GET /users` and `GET /users/:id`

Admin only. `GET /users` returns `200` with an array of all Accounts, in id
order, with no pagination. `GET /users/:id` returns `200` with one Account, or
`404 {"error":"not_found"}` for an id that does not exist or is not a whole
number. `401` and `403` as for `POST /users`.

### `PATCH /users/:id`

Admin only. Body: `role` and/or `isActive`, at least one, nothing else.

- `200` with the Account. A change of Role or status applies to the next
  request of that Account, without a new sign-in. Deactivating an Account
  (`"isActive": false`) deletes all its Sessions in the same transaction.
- `400 {"error":"invalid_request"}` for an empty body, an unknown field, an
  unknown Role or a value of the wrong type.
- `403 {"error":"cannot_modify_self"}` when the id is the caller's own. An
  Admin changes their own password through `PUT /auth/password`.
- `404 {"error":"not_found"}` for an id that does not exist or is not a whole
  number.
- `409 {"error":"last_admin"}` for a change that would leave no active Admin.
  The check and the write are one transaction, so two Admins cannot remove each
  other at the same time.
- `401` without a Session. `403 {"error":"forbidden"}` for `manager` and
  `viewer`. `413` and `415` as for `POST /auth/login`.

### `PUT /users/:id/password`

Admin only. Body: `{ "newPassword" }` and nothing else. The password follows
the rules of `PUT /auth/password`, with the username of the target Account.

- `204` with no body. The password is replaced and all Sessions of the target
  Account are deleted in one transaction. It does not change the Role or the
  status, so a Deactivated Account stays Deactivated.
- `400 {"error":"invalid_request"}` for an invalid body, an unknown field or a
  password that breaks the rules.
- `403 {"error":"cannot_modify_self"}` for the caller's own id.
- `404 {"error":"not_found"}` as for `PATCH /users/:id`.
- `401` without a Session. `403 {"error":"forbidden"}` for `manager` and
  `viewer`. `413`, `415` and `503` as above.

## Inventory

Products, Stock movements and Stock levels. Every route needs a Session. Routes
that read data are open to every Role. Routes that create or change data
declare their Roles. A refused Role gets `403 {"error":"forbidden"}`, and no
Session gets `401 {"error":"unauthorized"}`. Times are milliseconds since the
Unix epoch. A route that takes a body accepts JSON of at most 10 KB:
`413 {"error":"payload_too_large"}` for a larger body and
`415 {"error":"unsupported_media_type"}` for another content type. An unknown
field in a body is `400 {"error":"invalid_request"}`. So is a text field (`sku`,
`name`, `unit`, `note`) that holds a NUL character or a lone surrogate (text that
is not valid Unicode). Every other valid value is stored exactly as sent
(except the trimmed name and the lower-cased SKU), including emoji, new lines
and spaces. A request refused with `503 {"error":"service_busy"}` changed
nothing and may be repeated.

A Product id in a path must be a positive whole number. Any other value, and an
id that does not exist, gives `404 {"error":"not_found"}`.

| Route | Roles | What it does |
| --- | --- | --- |
| `POST /products` | admin, manager | Creates a Product |
| `GET /products` | every Role | Lists Products |
| `GET /products/:id` | every Role | Reads one Product |
| `PATCH /products/:id` | admin | Changes the name or the Unit of measure |
| `POST /products/:id/receipts` | admin, manager | Records a Receipt |
| `POST /products/:id/write-offs` | admin, manager | Records a Write-off |
| `GET /products/:id/movements` | every Role | Reads the Movement history |
| `GET /stock` | every Role | Lists the Stock level of every Product |

There is no route that deletes a Product or edits or deletes a Stock movement.

The Product view is `{"id","sku","name","unit","createdAt","updatedAt"}`. It
does not include the Stock level. The Movement view is
`{"id","productId","kind","quantity","note","recordedBy":{"id","username"},"createdAt"}`.
`kind` is `receipt` or `write_off`, and `note` is a string or `null`.

### `POST /products`

Body: `{ "sku", "name", "unit" }`.

- The SKU is lower-cased before it is checked and stored. It must have 1 to 64
  characters and no leading or trailing whitespace. It never changes later.
- The name is trimmed and must have 1 to 200 characters. Names are not unique.
- The Unit of measure (for example `pcs`) must have 1 to 20 characters and not
  be only whitespace. It is stored as sent.
- `201` with the Product view.
- `400 {"error":"invalid_request"}` for an invalid or missing field.
- `409 {"error":"sku_taken"}` if the SKU exists in any letter case.

### `GET /products` and `GET /products/:id`

`GET /products` returns `200 {"items":[Product view]}`, ordered by SKU, with no
pagination. `GET /products/:id` returns `200` with the Product view, or `404`.

### `PATCH /products/:id`

Admin only. Body: `name` and/or `unit`, at least one, with the same rules as
`POST /products`.

- `200` with the Product view and a new `updatedAt`.
- `400 {"error":"invalid_request"}` for `sku`, any other unknown field, an empty
  body or an invalid value. Nothing changes.
- `409 {"error":"unit_locked"}` if `unit` differs from the stored one and the
  Product has at least one Stock movement. Nothing changes. Sending the stored
  `unit` is accepted. The name can change at any time.
- `403` for `manager` and `viewer`.

### `POST /products/:id/receipts` and `POST /products/:id/write-offs`

Admin and manager. Body: `{ "quantity", "note"? }`.

- `quantity` is a JSON whole number from 1 to 1,000,000,000. `note` is a string
  of at most 500 characters. An empty note is stored as `null`.
- The recorder is the Account of the Session. The time is set by the server.
  A body field that names either is an unknown field.
- `201 {"movement":Movement view,"stockLevel":<number>}`. `stockLevel` is the
  Stock level after the movement.
- `400 {"error":"invalid_request"}` for an invalid body.
- `409 {"error":"quantity_limit_exceeded"}` for a Receipt that would take the
  Stock level over 1,000,000,000.
- `409 {"error":"insufficient_stock","available":<number>}` for a Write-off
  larger than the Stock level. `available` is the Stock level.
- A refused request changes nothing. Each movement and its change of the Stock
  level happen in one transaction.
- `403` for `viewer`.

### `GET /products/:id/movements`

Query: `limit` (1 to 200, default 50) and `offset` (0 or more, default 0).

- `200 {"items":[Movement view],"total":<number>}`. Items are newest first.
  `total` counts all movements of the Product, not only the page.
- `400 {"error":"invalid_request"}` for a `limit` or `offset` that is not a
  whole number in range, or is given more than once.
- A movement keeps showing its recorder after the Account is Deactivated.

### `GET /stock`

`200 {"items":[{"id","sku","name","unit","quantity"}]}`, ordered by SKU, with no
pagination. A Product with no movements has `quantity` 0.

## Shutdown

On `SIGINT` or `SIGTERM` the server stops accepting connections, waits for
active requests, closes the database and exits with code 0. If this takes
more than 10 seconds, it exits with code 1.
