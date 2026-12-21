import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { and, count, desc, eq, ilike, sql, SQL } from 'drizzle-orm';
import { AuditService, diff } from '../audit/audit';
import { AuthUser, CurrentOrg, CurrentUser, OrgContext, RequestId, RequirePermission } from '../common/decorators';
import { Page, PageQuery } from '../common/pagination';
import { DB, type Database } from '../db/db.module';
import { projects, projectStatus, tasks, type Project } from '../db/schema';

const STATUSES = projectStatus.enumValues;

export class CreateProjectDto {
  @ApiProperty({ example: 'WMS', description: '2-10 uppercase letters/digits, unique per org' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z][A-Z0-9]{1,9}$/, { message: 'key must be 2-10 uppercase letters or digits' })
  key: string;

  @ApiProperty({ example: 'Warehouse Management Rollout' })
  @IsString()
  @Length(2, 200)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  teamId?: string;
}

export class UpdateProjectDto extends PartialType(CreateProjectDto) {
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: Project['status'];
}

class ProjectQuery extends PageQuery {
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: Project['status'];

  @ApiPropertyOptional({ description: 'Search in name' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async list(orgId: string, q: ProjectQuery): Promise<Page<unknown>> {
    const filters: SQL[] = [eq(projects.orgId, orgId)];
    if (q.status) filters.push(eq(projects.status, q.status));
    if (q.q) filters.push(ilike(projects.name, `%${escapeLike(q.q)}%`));
    const where = and(...filters);

    // Task counts per project in the same round trip, via a correlated aggregate.
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: projects.id,
          key: projects.key,
          name: projects.name,
          status: projects.status,
          teamId: projects.teamId,
          createdAt: projects.createdAt,
          openTasks: sql<number>`(select count(*)::int from ${tasks} t where t.project_id = ${projects.id} and t.status <> 'done')`,
          doneTasks: sql<number>`(select count(*)::int from ${tasks} t where t.project_id = ${projects.id} and t.status = 'done')`,
        })
        .from(projects)
        .where(where)
        .orderBy(desc(projects.createdAt))
        .limit(q.pageSize)
        .offset(q.offset),
      this.db.select({ total: count() }).from(projects).where(where),
    ]);
    return { items, page: q.page, pageSize: q.pageSize, total };
  }

  async get(orgId: string, id: string) {
    const project = await this.db.query.projects.findFirst({
      where: and(eq(projects.orgId, orgId), eq(projects.id, id)),
    });
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  create(org: OrgContext, actorId: string, dto: CreateProjectDto, requestId?: string) {
    return this.db.transaction(async (tx) => {
      const [project] = await tx
        .insert(projects)
        .values({ ...dto, orgId: org.orgId, createdBy: actorId })
        .returning();
      await this.audit.record(tx, {
        orgId: org.orgId,
        actorId,
        action: 'project.created',
        entityType: 'project',
        entityId: project.id,
        changes: diff({}, { key: project.key, name: project.name, teamId: project.teamId }),
        requestId,
      });
      return project;
    });
  }

  update(org: OrgContext, actorId: string, id: string, dto: UpdateProjectDto, requestId?: string) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(projects)
        .where(and(eq(projects.orgId, org.orgId), eq(projects.id, id)))
        .for('update');
      if (!before) throw new NotFoundException('Project not found');
      const [after] = await tx.update(projects).set(dto).where(eq(projects.id, id)).returning();
      const changes = diff(before, dto as Record<string, unknown>);
      if (Object.keys(changes).length > 0) {
        await this.audit.record(tx, {
          orgId: org.orgId,
          actorId,
          action: 'project.updated',
          entityType: 'project',
          entityId: id,
          changes,
          requestId,
        });
      }
      return after;
    });
  }

  remove(org: OrgContext, actorId: string, id: string, requestId?: string) {
    return this.db.transaction(async (tx) => {
      const [deleted] = await tx
        .delete(projects)
        .where(and(eq(projects.orgId, org.orgId), eq(projects.id, id)))
        .returning({ key: projects.key, name: projects.name });
      if (!deleted) throw new NotFoundException('Project not found');
      await this.audit.record(tx, {
        orgId: org.orgId,
        actorId,
        action: 'project.deleted',
        entityType: 'project',
        entityId: id,
        changes: { key: { from: deleted.key, to: null }, name: { from: deleted.name, to: null } },
        requestId,
      });
    });
  }
}

@ApiTags('projects')
@ApiBearerAuth()
@Controller('orgs/:orgId/projects')
export class ProjectsController {
  constructor(private readonly svc: ProjectsService) {}

  @Get()
  @RequirePermission('projects:read')
  list(@CurrentOrg() org: OrgContext, @Query() q: ProjectQuery) {
    return this.svc.list(org.orgId, q);
  }

  @Post()
  @RequirePermission('projects:write')
  create(@CurrentOrg() org: OrgContext, @CurrentUser() u: AuthUser, @Body() dto: CreateProjectDto, @RequestId() rid?: string) {
    return this.svc.create(org, u.id, dto, rid);
  }

  @Get(':id')
  @RequirePermission('projects:read')
  get(@CurrentOrg() org: OrgContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(org.orgId, id);
  }

  @Patch(':id')
  @RequirePermission('projects:write')
  update(
    @CurrentOrg() org: OrgContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProjectDto,
    @RequestId() rid?: string,
  ) {
    return this.svc.update(org, u.id, id, dto, rid);
  }

  @Delete(':id')
  @RequirePermission('projects:delete')
  @HttpCode(204)
  async remove(@CurrentOrg() org: OrgContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @RequestId() rid?: string) {
    await this.svc.remove(org, u.id, id, rid);
  }
}
