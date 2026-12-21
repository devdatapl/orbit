# ADR-002: Permission-based RBAC with roles per organization

**Status:** accepted

## Context
The same person can be owner of their own workspace and viewer in a customer's workspace.
Endpoints need clear, reviewable access rules.

## Decision
- The role lives on the **membership** (`memberships.role`), not on the user.
- Endpoints declare a **permission** (`@RequirePermission('projects:write')`), not a role.
  One matrix (`common/permissions.ts`) maps `owner ⊃ admin ⊃ member ⊃ viewer` to permissions.
- Role changes follow a "strictly below me" rule: an admin can manage members and viewers but
  cannot promote anyone to admin/owner or touch other admins. Owners can do everything.
- The last owner cannot be demoted or removed. Role changes lock the affected rows
  (`SELECT … FOR UPDATE`) so two concurrent demotions cannot remove both owners.
- The role is read from the database on every request, not stored in the JWT, so a change is
  effective immediately.

## Alternatives
- `@Roles('admin')` checks on controllers: simpler to start, but adding a role means editing
  every controller, and "who may do X" is spread over the codebase.
- Policy engines (CASL, OPA, Cedar): worth it for attribute-based rules ("only the assignee
  may close a task"). Not needed for four nested roles.

## Consequences
- One extra indexed query per request for the membership. Acceptable; it can be cached for a
  few seconds if needed, at the cost of slower revocation.
- The frontend has a copy of the matrix to hide buttons. It is only cosmetic: the API is the
  authority, a stale copy can show a button that returns 403 but never grants access.
- A unit test found a real bug during development: the first version of `canAssignRole`
  allowed a `member` to change a `viewer`'s role because it only compared ranks. The function
  now requires `members:manage` first.
