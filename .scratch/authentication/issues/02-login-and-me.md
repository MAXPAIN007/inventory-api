# 02: Create the first Admin, sign in and check identity

**What to build:** The person who runs the server creates the first Admin with a command. The Admin signs in with a username and password, receives a Session that lasts exactly 7 days in an HttpOnly cookie, and can ask who they are. This is the smallest slice that gives a real Session end to end. It cannot be cut further: password hashing, the first Account and sign-in are each useless for an API check alone.

**Blocked by:** 01 (Foundation and default-closed routes)

**Status:** done

- [ ] Password hashing uses asynchronous scrypt with `N=2^17`, `r=8`, `p=1`, a 64-byte key, a 16-byte random salt and `maxmem` of 256 MiB. The stored value has the form `scrypt$N$r$p$salt$hash` and is compared in constant time.
- [ ] One test uses the production parameters and performs a real hash and a real check. A correct password passes, a wrong one fails, and the stored string carries the parameters.
- [ ] The application factory accepts an internal hashing-cost override for tests. It is not read from the environment.
- [ ] Username rules (3 to 32 characters of `a-z`, `0-9`, `.`, `_`, `-`, stored in lower case) and password rules (12 to 128 characters, not equal to the username) are enforced by one shared module.
- [ ] `create-admin` creates an Admin when no `admin` Account exists, and exits with an error when one exists. It uses the shared rules and hashing and runs migrations first. Its logic is a function that takes the database, the username and the password.
- [ ] The password prompt of `create-admin` does not show typed characters and writes nothing to logs, arguments or the environment. This is checked by hand and described in the ticket result.
- [ ] Configuration adds `COOKIE_SECURE`. In production it defaults to true and setting it to false stops the server from starting. Outside production it defaults to false. Problems are reported together and values are never echoed.
- [ ] JSON bodies are limited to 10 KB. A body that is invalid or missing fields returns `400` with `invalid_request`. A body that is not `application/json` returns `415` with `unsupported_media_type`.
- [ ] `POST /auth/login` with correct credentials returns `200` with `{ "user": { "id", "username", "role" } }` and sets the `sid` cookie with `HttpOnly`, `SameSite=Strict`, `Path=/`, a lifetime of 604800 seconds, and `Secure` as configured.
- [ ] The stored `token_hash` is the SHA-256 of the cookie token. The database never holds the raw token. The token has 32 random bytes in base64url. Two sign-ins return different tokens.
- [ ] The Session has `expires_at` exactly 7 days after creation. A request with that Session succeeds just before `expires_at` and returns `401` at and after it. Tests move the injected clock.
- [ ] Using a Session does not change its `expires_at`. There is no automatic extension.
- [ ] The username is case-insensitive at sign-in.
- [ ] Unknown username, wrong password and a Deactivated account all return the same `401` with `{ "error": "invalid_credentials" }`. For an unknown username a scrypt check with the same parameters runs against a dummy hash.
- [ ] After the password check, the Session is created in a transaction that confirms the Account is still active and its password hash is unchanged. If not, the response is `401 invalid_credentials` and no Session exists.
- [ ] `GET /auth/me` returns `200` with `{ "user": { "id", "username", "role" } }` for each of the three Roles, and `401` without a Session.
- [ ] No password or hash appears in logs or responses. The raw Session token appears only in the `Set-Cookie` header of the sign-in response, and never in a JSON response body or in logs.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.

## Result of the manual check

Checked by hand in Windows PowerShell with `npm run create-admin`:

- The password and its confirmation were not displayed while typing.
- Creating the first Admin ended with exit code 0.
- A second run, with an `admin` Account already present, ended with exit code 1.
- Real HTTP requests to `POST /auth/login` and `GET /auth/me` succeeded.
- The attributes of the `sid` cookie match the specification.
