# ADR-003: Drizzle ORM instead of Prisma

**Status:** accepted

## Context
The schema relies on PostgreSQL features: composite foreign keys, partial indexes, enums,
`SELECT … FOR UPDATE`, atomic `UPDATE … RETURNING` for counters.

## Options
- **Prisma:** excellent DX and migrations; query engine binary; composite FKs and partial
  indexes are possible but partly need raw SQL; row locking needs `$queryRaw`.
- **Drizzle:** schema in TypeScript, SQL-shaped query builder, no engine binary, supports
  `.for('update')`, partial indexes and composite FKs directly.
- **Raw SQL + a migration tool:** full control, no type inference.

## Decision
Drizzle. The schema file reads like the DDL it produces, and migrations are plain SQL files
committed to the repo (`api/drizzle/`), reviewable in pull requests.

## Consequences
- CI regenerates migrations from the schema and fails if the result differs from the committed
  files, so the schema and the migrations cannot drift apart.
- Smaller ecosystem than Prisma (no Prisma Studio, fewer examples). Accepted.
- Queries look like SQL, which makes performance review easier (indexes match `WHERE` clauses
  one to one).
