import {
  BadRequestException,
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
import { IsDateString, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateIf } from 'class-validator';
import { and, asc, count, eq, SQL, sql } from 'drizzle-orm';
import { AuditService, diff } from '../audit/audit';
import { AuthUser, CurrentOrg, CurrentUser, OrgContext, RequestId, RequirePermission } from '../common/decorators';
import { Page, PageQuery } from '../common/pagination';
import { DB, type Database, type Tx } from '../db/db.module';
import { memberships, projects, taskPriority, tasks, taskStatus, users, type Task } from '../db/schema';

const STATUSES = taskStatus.enumValues;
const PRIORITIES = taskPriority.enumValues;

export class CreateTaskDto {
  @ApiProperty({ example: 'Define pick-path rules for zone B' })
  @IsString()
  @Length(1, 300)
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string;

  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: Task['status'];

  @ApiPropertyOptional({ enum: PRIORITIES })
  @IsOptional()
  @IsIn(PRIORITIES)
  priority?: Task['priority'];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsUUID()
  assigneeId?: string | null;

  @ApiPropertyOptional({ example: '2027-01-31', nullable: true })
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsDateString({ strict: true })
  dueDate?: string | null;
}

export class UpdateTaskDto extends PartialType(CreateTaskDto) {}

class TaskQuery extends PageQuery {
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: Task['status'];

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  assigneeId?: string;
}

@Injectable()
export class TasksService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async list(orgId: string, projectId: string, q: TaskQuery): Promise<Page<unknown>> {
    const filters: SQL[] = [eq(tasks.orgId, orgId), eq(tasks.projectId, projectId)];
    if (q.status) filters.push(eq(tasks.status, q.status));
    if (q.assigneeId) filters.push(eq(tasks.assigneeId, q.assigneeId));
    const where = and(...filters);
    const priorityOrder = sql`array_position(array['critical','high','medium','low']::task_priority[], ${tasks.priority})`;

    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: tasks.id,
          number: tasks.number,
          title: tasks.title,
          status: tasks.status,
          priority: tasks.priority,
          dueDate: tasks.dueDate,
          updatedAt: tasks.updatedAt,
          assignee: { id: users.id, name: users.name },
        })
        .from(tasks)
        .leftJoin(users, eq(users.id, tasks.assigneeId))
        .where(where)
        .orderBy(priorityOrder, asc(tasks.number))
        .limit(q.pageSize)
        .offset(q.offset),
      this.db.select({ total: count() }).from(tasks).where(where),
    ]);
    return { items, page: q.page, pageSize: q.pageSize, total };
  }

  create(org: OrgContext, actorId: string, projectId: string, dto: CreateTaskDto, requestId?: string) {
    return this.db.transaction(async (tx) => {
      await this.assertAssignable(tx, org.orgId, dto.assigneeId);
      // Atomic per-project counter gives human-readable ids (WMS-42) without races.
      const [project] = await tx
        .update(projects)
        .set({ taskCounter: sql`${projects.taskCounter} + 1` })
        .where(and(eq(projects.id, projectId), eq(projects.orgId, org.orgId)))
        .returning({ counter: projects.taskCounter, key: projects.key, status: projects.status });
      if (!project) throw new NotFoundException('Project not found');
      if (project.status === 'archived') throw new BadRequestException('Project is archived');

      const [task] = await tx
        .insert(tasks)
        .values({ ...dto, orgId: org.orgId, projectId, number: project.counter })
        .returning();
      await this.audit.record(tx, {
        orgId: org.orgId,
        actorId,
        action: 'task.created',
        entityType: 'task',
        entityId: task.id,
        changes: diff({}, { ref: `${project.key}-${task.number}`, title: task.title, assigneeId: task.assigneeId }),
        requestId,
      });
      return { ...task, ref: `${project.key}-${task.number}` };
    });
  }

  update(org: OrgContext, actorId: string, projectId: string, id: string, dto: UpdateTaskDto, requestId?: string) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.projectId, projectId), eq(tasks.orgId, org.orgId)))
        .for('update');
      if (!before) throw new NotFoundException('Task not found');
      if (dto.assigneeId !== undefined) await this.assertAssignable(tx, org.orgId, dto.assigneeId);

      const [after] = await tx.update(tasks).set(dto).where(eq(tasks.id, id)).returning();
      const changes = diff(before, dto as Record<string, unknown>);
      if (Object.keys(changes).length > 0) {
        await this.audit.record(tx, {
          orgId: org.orgId,
          actorId,
          action: 'task.updated',
          entityType: 'task',
          entityId: id,
          changes,
          requestId,
        });
      }
      return after;
    });
  }

  remove(org: OrgContext, actorId: string, projectId: string, id: string, requestId?: string) {
    return this.db.transaction(async (tx) => {
      const [deleted] = await tx
        .delete(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.projectId, projectId), eq(tasks.orgId, org.orgId)))
        .returning({ title: tasks.title });
      if (!deleted) throw new NotFoundException('Task not found');
      await this.audit.record(tx, {
        orgId: org.orgId,
        actorId,
        action: 'task.deleted',
        entityType: 'task',
        entityId: id,
        changes: { title: { from: deleted.title, to: null } },
        requestId,
      });
    });
  }

  /** Tasks may only be assigned to members of the same organization. */
  private async assertAssignable(tx: Tx, orgId: string, assigneeId?: string | null) {
    if (!assigneeId) return;
    const [m] = await tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, assigneeId)));
    if (!m) throw new BadRequestException('Assignee is not a member of this organization');
  }
}

@ApiTags('tasks')
@ApiBearerAuth()
@Controller('orgs/:orgId/projects/:projectId/tasks')
export class TasksController {
  constructor(private readonly svc: TasksService) {}

  @Get()
  @RequirePermission('tasks:read')
  list(@CurrentOrg() org: OrgContext, @Param('projectId', ParseUUIDPipe) projectId: string, @Query() q: TaskQuery) {
    return this.svc.list(org.orgId, projectId, q);
  }

  @Post()
  @RequirePermission('tasks:write')
  create(
    @CurrentOrg() org: OrgContext,
    @CurrentUser() u: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateTaskDto,
    @RequestId() rid?: string,
  ) {
    return this.svc.create(org, u.id, projectId, dto, rid);
  }

  @Patch(':id')
  @RequirePermission('tasks:write')
  update(
    @CurrentOrg() org: OrgContext,
    @CurrentUser() u: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTaskDto,
    @RequestId() rid?: string,
  ) {
    return this.svc.update(org, u.id, projectId, id, dto, rid);
  }

  @Delete(':id')
  @RequirePermission('tasks:write')
  @HttpCode(204)
  async remove(
    @CurrentOrg() org: OrgContext,
    @CurrentUser() u: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @RequestId() rid?: string,
  ) {
    await this.svc.remove(org, u.id, projectId, id, rid);
  }
}
