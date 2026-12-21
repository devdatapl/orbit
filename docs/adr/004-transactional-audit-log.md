# ADR-004: Audit log written in the same transaction as the change

**Status:** accepted

## Context
Enterprise customers ask "who changed this, when, and from what to what?". An audit trail
that can miss entries, or contain entries for changes that were rolled back, is not usable
as evidence.

## Options
1. **Same transaction, explicit call** in each service method.
2. NestJS interceptor that logs after the handler returns.
3. Database triggers.
4. Outbox table + async consumer (e.g. to a SIEM).

## Decision
Option 1. `AuditService.record(tx, …)` takes the transaction handle, so the change and its
audit entry commit or roll back together. Entries store only the fields that actually changed
as `{ field: { from, to } }`, the actor, and the request id (also returned to the client as
`X-Request-Id`) for correlation with application logs.

## Why not the others
- **Interceptor:** runs after the commit; a crash in between loses the entry, and it does not
  know the previous values.
- **Triggers:** never miss a change, but they do not know the acting user or request id
  without session variables, and the logic is hidden from application code.
- **Outbox:** the right step for streaming to a SIEM; it can be built on top of this table.

## Consequences
- A service method that forgets to call `record` produces no entry. Mitigated by e2e tests per
  entity and by code review; a trigger-based safety net is possible later.
- No-op updates write nothing (tested).
- The table is append-only by convention. For compliance-grade immutability: revoke
  `UPDATE/DELETE` on `audit_logs` from the application's database role.
- Secrets are never written (`passwordHash` is redacted in `diff`).
