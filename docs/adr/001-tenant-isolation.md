# ADR-001: Shared schema with tenant id, isolation enforced in three layers

**Status:** accepted

## Context
Several organizations share one deployment. A bug in a single query must not expose one
customer's projects to another.

## Options
| Option | Isolation | Cost |
|--------|-----------|------|
| Database per tenant | strongest | many databases, migrations × N, expensive for small tenants |
| Schema per tenant | strong | migrations × N, connection routing, hard cross-tenant reporting |
| **Shared tables + `org_id`** | depends on discipline | one schema, cheap, simple operations |

## Decision
Shared tables with `org_id`, and isolation is enforced in three independent layers so that one
mistake is not enough to leak data:

1. **Request layer:** every tenant route is `/orgs/:orgId/...`. `OrgPermissionGuard` loads the
   caller's membership for that org. No membership → **404** (the org's existence is not
   revealed), membership without permission → 403.
2. **Query layer:** every service query filters by `org_id` from the resolved context, never
   from the request body. Fetching a project by id always includes `AND org_id = ?`.
3. **Database layer:** composite foreign keys make cross-tenant references impossible even if
   application code is wrong:
   - `tasks(project_id, org_id) → projects(id, org_id)`
   - `projects(team_id, org_id) → teams(id, org_id)`

## Consequences
- The e2e suite contains explicit isolation tests: foreign org id, foreign project id under
  the caller's own org, foreign team id and foreign assignee.
- Redundant `org_id` on `tasks` costs a few bytes per row but enables the composite FK and
  org-wide queries (dashboard, "my open tasks") without joins.
- PostgreSQL Row-Level Security would add a fourth layer. It was not chosen for v1 because it
  needs `SET LOCAL app.org_id` per transaction, which complicates pooling; it is the next step
  if the product handles regulated data.
