# Orbit: Multi-Tenant Project Management Platform

A full-stack enterprise application: organizations, teams, projects and tasks with
role-based access control and a transactional audit log.
NestJS + Drizzle + PostgreSQL on the backend, Next.js + TanStack Query on the frontend.

[![CI](https://github.com/devdatapl/orbit/actions/workflows/ci.yml/badge.svg)](./.github/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![NestJS](https://img.shields.io/badge/NestJS-11-e0234e)
![Next.js](https://img.shields.io/badge/Next.js-15-black)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791)

![Dashboard](docs/screenshots/dashboard.png)

## Features

| Area | What it does |
|------|--------------|
| **Multi-tenancy** | One user, many organizations; isolation in the guard, in every query and via composite foreign keys ([ADR-001](docs/adr/001-tenant-isolation.md)) |
| **Auth** | Register (creates your first organization), login, JWT, bcrypt, rate-limited auth routes, deactivation takes effect immediately |
| **RBAC** | `owner ⊃ admin ⊃ member ⊃ viewer` per organization; endpoints declare permissions; "strictly below me" rule for role changes; last-owner protection ([ADR-002](docs/adr/002-permission-based-rbac.md)) |
| **Organizations & teams** | Member management, teams with members, organization switcher |
| **Projects & tasks** | Project keys (`WMS`), race-free task numbers (`WMS-42`), statuses, priorities, assignees, due dates, search, filters, pagination, kanban board |
| **Audit log** | Every change with actor, field-level diff and request id, written in the same transaction ([ADR-004](docs/adr/004-transactional-audit-log.md)) |
| **Admin dashboard** | Project/task statistics, overdue tasks, recent activity |
| **API docs** | OpenAPI 3 / Swagger UI at `/docs`, generated from DTOs |
| **Quality** | 13 unit + 14 e2e tests against real PostgreSQL, ESLint, strict TypeScript, CI, Docker |

## Architecture

```mermaid
flowchart LR
    subgraph Web[Next.js 15 · TypeScript]
        P[Pages] --> Q[TanStack Query]
        P --> F[react-hook-form + zod]
    end
    subgraph API[NestJS 11]
        MW[Request-ID middleware] --> TG[Throttler guard]
        TG --> AG[JWT auth guard]
        AG --> OG[Org + permission guard]
        OG --> VP[ValidationPipe<br/>whitelist + transform]
        VP --> C[Controllers]
        C --> S[Services]
        S --> AU[AuditService<br/>same transaction]
        EF[Exception filter<br/>uniform errors, PG codes → 4xx]
    end
    DB[(PostgreSQL 16)]
    Q -->|REST + Bearer JWT| MW
    S -->|Drizzle ORM| DB
    AU --> DB
```

Each request goes through the same pipeline: request id → rate limit → authentication →
tenant resolution and permission check → DTO validation → service (one transaction, including
the audit entry) → uniform error format.

### Data model

```mermaid
erDiagram
    users ||--o{ memberships : has
    organizations ||--o{ memberships : has
    organizations ||--o{ teams : has
    teams ||--o{ team_members : has
    users ||--o{ team_members : in
    organizations ||--o{ projects : owns
    teams |o--o{ projects : "works on"
    projects ||--o{ tasks : contains
    users |o--o{ tasks : "assigned to"
    organizations ||--o{ audit_logs : records

    memberships {
        uuid org_id PK
        uuid user_id PK
        enum role
    }
    projects {
        uuid id PK
        uuid org_id FK
        uuid team_id FK
        string key
        int task_counter
    }
    tasks {
        uuid id PK
        uuid org_id FK
        uuid project_id FK
        int number
        enum status
        enum priority
    }
    audit_logs {
        uuid id PK
        uuid org_id FK
        uuid actor_id FK
        string action
        jsonb changes
        string request_id
    }
```

Database design decisions that are visible in the schema (`api/src/db/schema.ts`):

- **Composite foreign keys** `tasks(project_id, org_id) → projects(id, org_id)` and
  `projects(team_id, org_id) → teams(id, org_id)` make cross-tenant references impossible at
  the database level.
- **Many-to-many with attributes:** `memberships` carries the role; `team_members` is a pure join table.
- **Atomic counters:** `UPDATE projects SET task_counter = task_counter + 1 … RETURNING`
  gives gap-free per-project numbers under concurrency (tested with 10 parallel requests).
- **Indexes match the queries:** `(org_id, created_at DESC)` for the audit feed,
  `(project_id, status)` for the board, a partial index `(org_id, assignee_id) WHERE status <> 'done'`
  for "open tasks per person".
- **Constraint errors become HTTP errors:** unique violation → 409, FK violation → 400.

## Architecture Decisions

| ADR | Decision | Main trade-off |
|-----|----------|----------------|
| [001](docs/adr/001-tenant-isolation.md) | Shared tables + `org_id`, isolation in guard, queries and composite FKs | Weaker than DB-per-tenant; RLS is the planned 4th layer |
| [002](docs/adr/002-permission-based-rbac.md) | Permissions on endpoints, roles per membership, role read from DB on each request | One extra indexed query per request |
| [003](docs/adr/003-drizzle-over-prisma.md) | Drizzle instead of Prisma: SQL-shaped, composite FKs, row locks, plain SQL migrations | Smaller ecosystem |
| [004](docs/adr/004-transactional-audit-log.md) | Audit entry in the same transaction, field-level diff, request id | A forgotten `record()` call is not caught automatically |
| [005](docs/adr/005-stateless-jwt.md) | Short-lived JWT, `is_active` checked per request | Token in `localStorage`; httpOnly refresh cookies are next |

Why **PostgreSQL**: relational data with strong integrity needs (composite FKs, enums,
transactions, row locks), JSONB for audit diffs, partial indexes. A document store would
push all of these guarantees into application code.

## Quick start (Docker)

```bash
cp .env.example .env
docker compose up --build
docker compose exec api node dist/db/seed.js   # optional demo data
```

- Web: http://localhost:3000 · API: http://localhost:4000/api · Swagger UI: http://localhost:4000/docs
- Demo accounts (after seeding), password `orbit-demo-2026`:
  `owner@orbit.test`, `admin@orbit.test`, `member@orbit.test`, `viewer@orbit.test`.
  Log in as each to see how the UI and the API change per role.

## Local development

```bash
docker compose up -d db
cd api && npm ci && npm run build && npm run db:migrate && npm run db:seed && npm run dev
cd web && npm ci && npm run dev
```

Schema change workflow: edit `api/src/db/schema.ts` → `npm run db:generate` → commit the new
SQL file in `api/drizzle/`. CI fails if schema and migrations are out of sync.

## API

Interactive docs: `/docs` (Swagger UI), raw spec: `/docs/openapi.json`.

![Swagger UI](docs/screenshots/swagger.png)

| Method | Path | Permission |
|--------|------|------------|
| POST | `/api/auth/register`, `/api/auth/login` | public (rate limited) |
| GET | `/api/auth/me` | authenticated |
| POST | `/api/orgs` | authenticated |
| GET / PATCH | `/api/orgs/:orgId` | `org:read` / `org:update` |
| GET | `/api/orgs/:orgId/dashboard` | `org:read` |
| GET / POST | `/api/orgs/:orgId/members` | `members:read` / `members:manage` |
| PATCH / DELETE | `/api/orgs/:orgId/members/:userId` | `members:manage` (anyone may leave) |
| GET / POST / DELETE | `/api/orgs/:orgId/teams[/:teamId]` | `org:read` / `teams:manage` |
| GET / POST | `/api/orgs/:orgId/projects` | `projects:read` / `projects:write` |
| GET / PATCH / DELETE | `/api/orgs/:orgId/projects/:id` | `projects:read` / `projects:write` / `projects:delete` |
| GET / POST / PATCH / DELETE | `/api/orgs/:orgId/projects/:projectId/tasks[/:id]` | `tasks:read` / `tasks:write` |
| GET | `/api/orgs/:orgId/audit-logs` | `audit:read` |

Every error has the same shape:

```json
{ "statusCode": 403, "error": "FORBIDDEN", "message": "Missing permission: projects:write", "requestId": "4f6c…" }
```

## Tests

```bash
cd api
npm test                                   # unit: RBAC matrix, role assignment, audit diff, slugs
DATABASE_URL=postgres://orbit:orbit@localhost:5432/orbit_test npm run test:e2e
cd ../web && npm test                      # permission mirror, formatting
```

The e2e suite boots the full NestJS app with the production pipeline and covers:
registration/login, uniform errors, validation (unknown fields rejected), **tenant isolation**
(foreign org, foreign project id, foreign team, foreign assignee), the **RBAC matrix** across
all four roles, admin limits and last-owner protection, task numbering under **10 concurrent
requests**, archived projects, **audit entries** (actor, diff, request id, no-op updates,
no entry for failed operations) and dashboard aggregation.

## Screenshots

| Kanban board | Audit log |
|--------------|-----------|
| ![Board](docs/screenshots/board.png) | ![Audit](docs/screenshots/audit.png) |
| **Projects** | **Members** |
| ![Projects](docs/screenshots/projects.png) | ![Members](docs/screenshots/members.png) |

Screenshots are taken from the running application with the seed data.

## Project structure

```
api/
  src/
    common/      guards, decorators, permission matrix, error filter, pagination
    db/          schema, migrations runner, seed
    auth/ orgs/ teams/ projects/ tasks/ audit/   one file per feature: DTOs, service, controller
  drizzle/       generated SQL migrations (committed)
  test/          e2e tests
web/
  src/app/       login, dashboard, projects, board, members, audit
  src/lib/       API client, session/org context, permission mirror
docs/adr/        architecture decision records
```

## Roadmap

- Email invitations for users without an account
- httpOnly refresh tokens and SSO (OIDC)
- PostgreSQL Row-Level Security as an additional isolation layer
- Audit export (CSV) and streaming to a SIEM via an outbox
- Cursor pagination for large audit logs

## License

MIT
