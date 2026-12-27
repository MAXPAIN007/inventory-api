# Server-side sessions in SQLite instead of JWT

Employees authenticate with a random token in an HttpOnly cookie. The database stores only the SHA-256 hash of the token, so a leaked database cannot be used to sign in. A session lives 7 days and is never extended.

We chose this over stateless JWT because sessions must end immediately when an Account is deactivated, its password changes or an Employee signs out. A JWT cannot be revoked without a server-side list, which is the same state we would then keep anyway. The cost is one database lookup per request, which is acceptable for one SQLite process.

## Consequences

- Role and active status are read from the database on every request, so changes take effect at once.
- Deactivation, password change and password reset delete the Account's sessions in the same transaction as the change.
- The design assumes a single server process. Running several servers would need a shared database.
