# 05: Change own password

**What to build:** Any signed-in Employee can change their own password by giving the current one. All older Sessions of the Account end and the Employee stays signed in on this device with a new token, all in one step.

**Blocked by:** 03 (Sign out and the rest of the Session lifecycle)

**Status:** ready-for-agent

- [ ] `PUT /auth/password` takes `{ "currentPassword", "newPassword" }` and works for `admin`, `manager` and `viewer`. Without a Session it returns `401`.
- [ ] On success it returns `204` and sets a new `sid` cookie. The new password works at sign-in and the old one does not.
- [ ] After success, every earlier Session of the Account, including the one used for the request, is gone. Only the new Session exists.
- [ ] A wrong current password returns `403` with `{ "error": "invalid_current_password" }`. The password and the Sessions are unchanged.
- [ ] A new password that breaks the password rules, or an invalid body, returns `400` with `invalid_request` and changes nothing. A request with a body that is not `application/json` returns `415`.
- [ ] The new hash is written only if the stored hash is still the one that was checked. If it changed in between, the response is `409` with `{ "error": "conflict" }` and nothing changes. Replacing the password, deleting the Sessions and creating the new Session happen in one transaction.
- [ ] Before it replaces the password and creates the new Session, the transaction confirms that the Account is still active. If the Account has been deactivated in the meantime, the response is `401` with `{ "error": "unauthorized" }` and nothing changes.
- [ ] Hashing happens before the transaction starts.
- [ ] No password or hash appears in logs or responses.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
