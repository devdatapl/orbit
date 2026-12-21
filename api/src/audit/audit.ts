import { Controller, Get, Inject, Injectable, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { and, count, desc, eq, SQL } from 'drizzle-orm';
import { CurrentOrg, OrgContext, RequirePermission } from '../common/decorators';
import { Page, PageQuery } from '../common/pagination';
import { DB, type Database, type DbOrTx } from '../db/db.module';
import { auditLogs, users } from '../db/schema';

export interface AuditEntry {
  orgId: string;
  actorId: string | null;
  action: string; // "<entity>.<verb>", e.g. "project.created"
  entityType: string;
  entityId?: string | null;
  changes?: Record<string, unknown>;
  requestId?: string;
}

/** Fields that never go into the audit trail. */
const REDACT = new Set(['passwordHash', 'password']);

const normalize = (v: unknown) => (v instanceof Date ? v.toISOString() : (v ?? null));

/** Returns only the fields whose value changed, as { field: { from, to } }. */
export function diff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(after)) {
    if (REDACT.has(key) || after[key] === undefined) continue;
    const a = normalize(before[key]);
    const b = normalize(after[key]);
    if (JSON.stringify(a) !== JSON.stringify(b)) out[key] = { from: a, to: b };
  }
  return out;
}

@Injectable()
export class AuditService {
  /**
   * Must be called with the SAME transaction as the change it describes: either both the
   * change and its audit entry are committed, or neither is (see ADR-004).
   */
  async record(tx: DbOrTx, entry: AuditEntry): Promise<void> {
    await tx.insert(auditLogs).values({
      orgId: entry.orgId,
      actorId: entry.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      changes: entry.changes ?? {},
      requestId: entry.requestId,
    });
  }
}

class AuditQuery extends PageQuery {
  @ApiPropertyOptional({ example: 'project' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  entityType?: string;

  @ApiPropertyOptional({ example: 'task.updated' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  action?: string;
}

@ApiTags('audit')
@ApiBearerAuth()
@Controller('orgs/:orgId/audit-logs')
export class AuditController {
  constructor(@Inject(DB) private readonly db: Database) {}

  @Get()
  @RequirePermission('audit:read')
  async list(@CurrentOrg() org: OrgContext, @Query() q: AuditQuery): Promise<Page<unknown>> {
    const filters: SQL[] = [eq(auditLogs.orgId, org.orgId)];
    if (q.entityType) filters.push(eq(auditLogs.entityType, q.entityType));
    if (q.action) filters.push(eq(auditLogs.action, q.action));
    const where = and(...filters);

    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          entityType: auditLogs.entityType,
          entityId: auditLogs.entityId,
          changes: auditLogs.changes,
          requestId: auditLogs.requestId,
          createdAt: auditLogs.createdAt,
          actor: { id: users.id, name: users.name, email: users.email },
        })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.actorId))
        .where(where)
        .orderBy(desc(auditLogs.createdAt))
        .limit(q.pageSize)
        .offset(q.offset),
      this.db.select({ total: count() }).from(auditLogs).where(where),
    ]);
    return { items, page: q.page, pageSize: q.pageSize, total };
  }
}
