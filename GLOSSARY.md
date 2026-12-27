# Inventory API

Inventory management API for a small shop. Warehouse employees use it to view stock and record stock movements. This glossary covers access control and inventory.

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

## Inventory

**Product**:
An item the shop keeps in the warehouse. It has a name, a SKU, a Unit of measure and a Stock level. A Product is never deleted, because Stock movements refer to it. Admins and Managers create Products; only an Admin changes them.
_Avoid_: Item, inventory item, good, article

**SKU**:
The unique code that identifies a Product (Ukrainian: артикул). It is unique without regard to case, stored in lower case, and never changes after the Product is created.
_Avoid_: Article, product code, part number

**Unit of measure**:
The short text label that says what one unit of a Product is, for example `pcs`, `kg` or `box`. It is only a label; it does not change any rule. It cannot be changed after the Product has its first Stock movement.
_Avoid_: UoM, measure, unit type

**Stock level**:
The whole number of units of a Product that are in the warehouse now. It is never negative and has an upper limit of 1,000,000,000. A Product with no Stock movements has a Stock level of 0.
_Avoid_: Balance, quantity on hand, inventory count

**Stock movement**:
One record that changes the Stock level of one Product: a Receipt or a Write-off. It has a positive whole quantity, an optional note, the Employee's Account that recorded it, and a time set by the server. A Stock movement is never edited or deleted, by any Role. A mistake is corrected with a Stock movement of the opposite kind.
_Avoid_: Transaction, transfer, stock entry, adjustment

**Receipt**:
A Stock movement that adds units of a Product to the warehouse (Ukrainian: прихід).
_Avoid_: Delivery, intake, inbound, stock-in

**Write-off**:
A Stock movement that removes units of a Product from the warehouse (Ukrainian: списання). A Write-off larger than the Stock level is refused.
_Avoid_: Issue, outbound, stock-out, withdrawal

**Movement history**:
The list of all Stock movements of one Product, newest first, with the recording Account's username.
_Avoid_: Audit log, ledger
