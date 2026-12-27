# 07: Change an Account's Role and status

**What to build:** An Admin can change another Account's Role and turn the Account off or on. A Role change applies at once. Deactivation signs the Employee out everywhere. The system never ends up with no active Admin.

**Blocked by:** 06 (Role checks and Account creation)

**Status:** ready-for-agent

- [ ] `PATCH /users/:id` takes `role` and/or `isActive`, at least one, and returns `200` with the updated Account and a new `updatedAt`. Anything else returns `400` with `invalid_request`. An unknown or non-numeric id returns `404`.
- [ ] Only `admin` may call it. `manager` and `viewer` get `403`, anonymous callers get `401`.
- [ ] A Role change applies on the target's next request, with no sign-in needed.
- [ ] Deactivating an Account deletes all its Sessions. Its next request returns `401` and it cannot sign in. Deactivation and the deletion of Sessions are one transaction.
- [ ] An Admin can reactivate a Deactivated account, which can then sign in again.
- [ ] An Admin who changes their own Role or status gets `403` with `{ "error": "cannot_modify_self" }`, and nothing changes.
- [ ] A change that would leave no active Admin (demoting or deactivating the last one) returns `409` with `{ "error": "last_admin" }` and changes nothing. The check and the change happen in one transaction that takes the write lock first.
- [ ] A test makes the competing change between the check and the write, as far as the seams allow, and shows the last-Admin rule still holds.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
