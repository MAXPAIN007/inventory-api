# Inventory API

Inventory management API for a small shop. Warehouse employees use it to view stock and record stock movements. This glossary covers access control; inventory terms are added when the Inventory topic is grilled.

## Language

**Employee**:
A person who works at the warehouse and uses the API. An Employee has exactly one Account.
_Avoid_: Worker, staff member, user

**Account**:
The record that lets one Employee sign in. It has a username, a password and one Role. Admins create Accounts; there is no self-registration.
_Avoid_: User, profile

**Deactivated account**:
An Account that can no longer sign in or use the API. It is kept, not deleted, so that history can still refer to it.
_Avoid_: Deleted account, disabled user

**Role**:
The single level of access an Account has: Admin, Manager or Viewer. A Role is a fixed value, not a set of permissions.
_Avoid_: Permission, group, access level

**Admin**:
The Role with full access, including creating Accounts and managing Roles. Business rules and data integrity limits apply to an Admin too.
_Avoid_: Superuser, root

**Manager**:
The Role that can view warehouse data and create new records, but cannot edit or delete existing records or manage Accounts.
_Avoid_: Editor, operator

**Viewer**:
The Role that can only view products, stock levels and movement history. This limit applies to warehouse data; a Viewer still manages their own Session and password like every other Role.
_Avoid_: Read-only user, guest

**Session**:
The period during which an Employee is signed in on one device. A Session ends at a fixed time after sign-in, or earlier when the Employee signs out or the Account is deactivated.
_Avoid_: Login, token

**Sign in**:
Proving who an Employee is with a username and password, which starts a Session.
_Avoid_: Authenticate (as an action name), log on

**Sign out**:
Ending the current Session on the Employee's own request.
_Avoid_: Revoke (revoking is done by the system or an Admin, not by sign-out)
