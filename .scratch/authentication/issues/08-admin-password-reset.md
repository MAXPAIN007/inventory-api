# 08: Admin sets another Account's password

**What to build:** An Admin can set a new password for another Employee's Account, for example after the Employee forgot theirs. All Sessions of that Account end so nobody keeps access through the old password.

**Blocked by:** 06 (Role checks and Account creation)

**Status:** ready-for-agent

- [ ] `PUT /users/:id/password` takes `{ "newPassword" }` and returns `204`. The new password works at sign-in and the old one does not.
- [ ] Every Session of the target Account is deleted. Replacing the password and deleting the Sessions are one transaction.
- [ ] The new password follows the password rules. A breach returns `400` with `invalid_request`. A body that is not `application/json` returns `415`. An unknown or non-numeric id returns `404`.
- [ ] Only `admin` may call it. `manager` and `viewer` get `403`, anonymous callers get `401`.
- [ ] An Admin who targets their own Account gets `403` with `{ "error": "cannot_modify_self" }`. The own-password endpoint is used instead.
- [ ] The target may be a Deactivated account. The reset does not reactivate it.
- [ ] Hashing happens before the transaction. No password or hash appears in logs or responses.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
