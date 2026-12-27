# inventory-api

Inventory management API for a small shop.

This repository currently contains the project skeleton (server, database
connection, automated tests and a health endpoint) and the foundation of
authentication (`users` and `sessions` tables, default-closed routes, sign-in
and a command that creates the first Admin). There are no business endpoints
yet.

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

## Configuration

| Variable        | Default                                  | Rule                                                                   |
| --------------- | ---------------------------------------- | ---------------------------------------------------------------------- |
| `PORT`          | `3000`                                   | Integer from 1 to 65535.                                               |
| `DATABASE_FILE` | `./data/inventory.db`                    | Must not be empty.                                                     |
| `COOKIE_SECURE` | `true` in production, otherwise `false`  | `true` or `false`. `false` is refused when `NODE_ENV` is `production`. |
| `NODE_ENV`      | not set                                  | Only the value `production` changes behavior (the default above).      |

`.env.example` only documents these variables. **The server does not load
`.env` files automatically.** Set the variables in your shell or process
manager. The server validates them at startup. If a value is invalid, it
prints every problem to stderr, without the values, and exits with code 1.

The database file and its SQLite companion files (`-wal`, `-shm`, `-journal`)
are ignored by Git. The server creates the `data/` directory on start.

## API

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
- `400 {"error":"invalid_request"}` for a body that is invalid or has missing
  or wrong fields.
- `413 {"error":"payload_too_large"}` for a body over 10 KB.
- `415 {"error":"unsupported_media_type"}` for a body that is not
  `application/json`.

Sign-out, sign-in throttling and password change are not implemented yet.

### `GET /auth/me`

Requires a Session, for every Role.

- `200 {"user":{"id","username","role"}}`
- `401 {"error":"unauthorized"}` without a valid Session.

Unknown routes return `404 {"error":"not_found"}`. Unhandled errors return
`500 {"error":"internal_error"}`.

## Shutdown

On `SIGINT` or `SIGTERM` the server stops accepting connections, waits for
active requests, closes the database and exits with code 0. If this takes
more than 10 seconds, it exits with code 1.
