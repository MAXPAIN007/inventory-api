# inventory-api

Inventory management API for a small shop.

This repository currently contains the project skeleton (server, database
connection, automated tests and a health endpoint) and the foundation of
authentication (`users` and `sessions` tables, default-closed routes). There
are no business endpoints yet.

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

### Migrations

The server applies all committed migrations by itself, before it starts
listening. If a migration fails, it logs the message, does not accept requests
and exits with code 1. You can also apply them by hand with
`npm run db:migrate`. The server creates the `data/` directory on start. If
you run `db:migrate` first, create `data/` yourself.

### Access

Every route except `GET /health` requires a valid Session, sent in the `sid`
cookie. A request without one gets `401 {"error":"unauthorized"}`, also for a
path that does not exist. There is no sign-in endpoint yet.

## Configuration

| Variable        | Default               | Rule                           |
| --------------- | --------------------- | ------------------------------ |
| `PORT`          | `3000`                | Integer from 1 to 65535.       |
| `DATABASE_FILE` | `./data/inventory.db` | Must not be empty.             |

`.env.example` only documents these variables. **The server does not load
`.env` files automatically.** Set the variables in your shell or process
manager. The server validates them at startup. If a value is invalid, it
prints the reason to stderr and exits with code 1.

The database file and its SQLite companion files (`-wal`, `-shm`, `-journal`)
are ignored by Git. The server creates the `data/` directory on start.

## API

### `GET /health`

Checks that the server is running and the database answers a `SELECT 1`.

- `200 {"status":"ok"}` when the database is reachable.
- `503 {"status":"error"}` when it is not. The body never contains internal
  details. The reason is written to the server log.

Unknown routes return `404 {"error":"not_found"}`. Unhandled errors return
`500 {"error":"internal_error"}`.

## Shutdown

On `SIGINT` or `SIGTERM` the server stops accepting connections, waits for
active requests, closes the database and exits with code 0. If this takes
more than 10 seconds, it exits with code 1.
