# 09: Recover a lost Admin password from the server

**What to build:** If the only Admin forgets their password, the person who runs the server can set a new one with a command, without the API. The command works only for Accounts with the Role `admin`. The result is checked by signing in through the API.

**Blocked by:** 02 (Create the first Admin, sign in and check identity)

**Status:** done

- [ ] `reset-admin-password` replaces the password of an existing Account with the Role `admin` and deletes all Sessions of that Account in one transaction. It uses the shared password rules and hashing and runs migrations first.
- [ ] After the command, `POST /auth/login` works with the new password and fails with the old one. A Session created before the command now returns `401`.
- [ ] An unknown username, or an Account with the Role `manager` or `viewer`, makes the command exit with an error and change nothing.
- [ ] A Deactivated Admin can be reset. The command does not reactivate it.
- [ ] A password that breaks the password rules makes the command exit with an error and change nothing.
- [ ] The logic is a function that takes the database, the username and the password, and is tested against an in-memory database. The terminal prompt is a thin layer on top.
- [ ] The prompt does not show typed characters and writes nothing to logs, arguments or the environment. This is checked by hand and described in the ticket result.
- [ ] The README describes both command-line scripts.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.

## Result

Manual check of the hidden prompt, done by the user in Windows PowerShell:

- Creating the first Admin with `npm run create-admin` succeeded.
- The new password and its confirmation were not displayed while typed.
- Resetting the password with `npm run reset-admin-password` succeeded.
- The exit code was 0.
