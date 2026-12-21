import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, Length } from 'class-validator';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit';
import {
  AuthUser,
  CurrentOrg,
  CurrentUser,
  OrgContext,
  RequestId,
  RequirePermission,
} from '../common/decorators';
import { canAssignRole } from '../common/permissions';
import { DB, type Database, type Tx } from '../db/db.module';
import {
  auditLogs,
  memberships,
  organizations,
  orgRole,
  projects,
  tasks,
  users,
  type OrgRole,
} from '../db/schema';
import { slugify } from './slug';

const ROLES = orgRole.enumValues;

export class CreateOrgDto {
  @ApiProperty({ example: 'Acme Logistics' })
  @IsString()
  @Length(2, 200)
  name: string;
}

export class UpdateOrgDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(2, 200)
  name?: string;
}

export class AddMemberDto {
  @ApiProperty({ description: 'Email of an existing user' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  email: string;

  @ApiProperty({ enum: ROLES, default: 'member' })
  @IsIn(ROLES)
  role: OrgRole = 'member';
}

export class UpdateMemberDto {
  @ApiProperty({ enum: ROLES })
  @IsIn(ROLES)
  role: OrgRole;
}

@Injectable()
export class OrgsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  create(userId: string, dto: CreateOrgDto, requestId?: string) {
    return this.db.transaction(async (tx) => {
      const [org] = await tx
        .insert(organizations)
        .values({ name: dto.name, slug: slugify(dto.name) })
        .returning();
      await tx.insert(memberships).values({ orgId: org.id, userId, role: 'owner' });
      await this.audit.record(tx, {
        orgId: org.id,
        actorId: userId,
        action: 'organization.created',
        entityType: 'organization',
        entityId: org.id,
        changes: { name: { from: null, to: org.name } },
        requestId,
      });
      return org;
    });
  }

  async get(orgId: string) {
    return this.db.query.organizations.findFirst({ where: eq(organizations.id, orgId) });
  }

  update(ctx: OrgContext, actorId: string, dto: UpdateOrgDto, requestId?: string) {
    return this.db.transaction(async (tx) => {
      const before = await tx.query.organizations.findFirst({ where: eq(organizations.id, ctx.orgId) });
      const [org] = await tx
        .update(organizations)
        .set({ name: dto.name })
        .where(eq(organizations.id, ctx.orgId))
        .returning();
      await this.audit.record(tx, {
        orgId: ctx.orgId,
        actorId,
        action: 'organization.updated',
        entityType: 'organization',
        entityId: ctx.orgId,
        changes: { name: { from: before?.name, to: org.name } },
        requestId,
      });
      return org;
    });
  }

  members(orgId: string) {
    return this.db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        role: memberships.role,
        isActive: users.isActive,
        joinedAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.orgId, orgId))
      .orderBy(users.name);
  }

  async addMember(ctx: OrgContext, actorId: string, dto: AddMemberDto, requestId?: string) {
    if (!canAssignRole(ctx.role, 'viewer', dto.role)) {
      throw new ForbiddenException(`Your role cannot grant '${dto.role}'`);
    }
    const user = await this.db.query.users.findFirst({ where: eq(users.email, dto.email) });
    // Invitations by email for unknown users are out of scope (see README roadmap).
    if (!user) throw new NotFoundException('No user with this email');

    return this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(memberships)
        .values({ orgId: ctx.orgId, userId: user.id, role: dto.role })
        .onConflictDoNothing()
        .returning();
      if (inserted.length === 0) throw new ConflictException('User is already a member');
      await this.audit.record(tx, {
        orgId: ctx.orgId,
        actorId,
        action: 'member.added',
        entityType: 'membership',
        entityId: user.id,
        changes: { role: { from: null, to: dto.role }, email: { from: null, to: user.email } },
        requestId,
      });
      return { userId: user.id, name: user.name, email: user.email, role: dto.role };
    });
  }

  updateMember(ctx: OrgContext, actorId: string, userId: string, dto: UpdateMemberDto, requestId?: string) {
    return this.db.transaction(async (tx) => {
      const target = await this.lockMembership(tx, ctx.orgId, userId);
      if (!canAssignRole(ctx.role, target.role, dto.role)) {
        throw new ForbiddenException('Your role cannot make this change');
      }
      if (target.role === 'owner' && dto.role !== 'owner') await this.assertNotLastOwner(tx, ctx.orgId);

      await tx
        .update(memberships)
        .set({ role: dto.role })
        .where(and(eq(memberships.orgId, ctx.orgId), eq(memberships.userId, userId)));
      await this.audit.record(tx, {
        orgId: ctx.orgId,
        actorId,
        action: 'member.role_changed',
        entityType: 'membership',
        entityId: userId,
        changes: { role: { from: target.role, to: dto.role } },
        requestId,
      });
      return { userId, role: dto.role };
    });
  }

  removeMember(ctx: OrgContext, actorId: string, userId: string, requestId?: string) {
    return this.db.transaction(async (tx) => {
      const target = await this.lockMembership(tx, ctx.orgId, userId);
      const leavingSelf = userId === actorId;
      if (!leavingSelf && !canAssignRole(ctx.role, target.role, 'viewer')) {
        throw new ForbiddenException('Your role cannot remove this member');
      }
      if (target.role === 'owner') await this.assertNotLastOwner(tx, ctx.orgId);

      await tx.delete(memberships).where(and(eq(memberships.orgId, ctx.orgId), eq(memberships.userId, userId)));
      // Open tasks of a removed member become unassigned instead of pointing to an outsider.
      await tx
        .update(tasks)
        .set({ assigneeId: null })
        .where(and(eq(tasks.orgId, ctx.orgId), eq(tasks.assigneeId, userId)));
      await this.audit.record(tx, {
        orgId: ctx.orgId,
        actorId,
        action: leavingSelf ? 'member.left' : 'member.removed',
        entityType: 'membership',
        entityId: userId,
        changes: { role: { from: target.role, to: null } },
        requestId,
      });
    });
  }

  async dashboard(orgId: string) {
    const [projectStats, taskStats, [members], overdue, recent] = await Promise.all([
      this.db
        .select({ status: projects.status, count: count() })
        .from(projects)
        .where(eq(projects.orgId, orgId))
        .groupBy(projects.status),
      this.db
        .select({ status: tasks.status, count: count() })
        .from(tasks)
        .where(eq(tasks.orgId, orgId))
        .groupBy(tasks.status),
      this.db.select({ count: count() }).from(memberships).where(eq(memberships.orgId, orgId)),
      this.db
        .select({ count: count() })
        .from(tasks)
        .where(and(eq(tasks.orgId, orgId), sql`${tasks.status} <> 'done'`, sql`${tasks.dueDate} < current_date`)),
      this.db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          entityType: auditLogs.entityType,
          createdAt: auditLogs.createdAt,
          actorName: users.name,
        })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.actorId))
        .where(eq(auditLogs.orgId, orgId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(8),
    ]);
    const toMap = (rows: { status: string; count: number }[]) =>
      Object.fromEntries(rows.map((r) => [r.status, r.count]));
    return {
      members: members.count,
      projects: toMap(projectStats),
      tasks: toMap(taskStats),
      overdueTasks: overdue[0].count,
      recentActivity: recent,
    };
  }

  /** SELECT ... FOR UPDATE serialises concurrent role changes on the same org. */
  private async lockMembership(tx: Tx, orgId: string, userId: string) {
    const [m] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
      .for('update');
    if (!m) throw new NotFoundException('Member not found');
    return m;
  }

  private async assertNotLastOwner(tx: Tx, orgId: string) {
    const owners = await tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.orgId, orgId), eq(memberships.role, 'owner')))
      .for('update');
    if (owners.length <= 1) throw new BadRequestException('An organization needs at least one owner');
  }
}

@ApiTags('organizations')
@ApiBearerAuth()
@Controller('orgs')
export class OrgsController {
  constructor(private readonly orgs: OrgsService) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateOrgDto, @RequestId() rid?: string) {
    return this.orgs.create(user.id, dto, rid);
  }

  @Get(':orgId')
  @RequirePermission('org:read')
  async get(@CurrentOrg() org: OrgContext) {
    return { ...(await this.orgs.get(org.orgId)), myRole: org.role };
  }

  @Patch(':orgId')
  @RequirePermission('org:update')
  update(@CurrentOrg() org: OrgContext, @CurrentUser() u: AuthUser, @Body() dto: UpdateOrgDto, @RequestId() rid?: string) {
    return this.orgs.update(org, u.id, dto, rid);
  }

  @Get(':orgId/dashboard')
  @RequirePermission('org:read')
  dashboard(@CurrentOrg() org: OrgContext) {
    return this.orgs.dashboard(org.orgId);
  }

  @Get(':orgId/members')
  @RequirePermission('members:read')
  members(@CurrentOrg() org: OrgContext) {
    return this.orgs.members(org.orgId);
  }

  @Post(':orgId/members')
  @RequirePermission('members:manage')
  addMember(@CurrentOrg() org: OrgContext, @CurrentUser() u: AuthUser, @Body() dto: AddMemberDto, @RequestId() rid?: string) {
    return this.orgs.addMember(org, u.id, dto, rid);
  }

  @Patch(':orgId/members/:userId')
  @RequirePermission('members:manage')
  updateMember(
    @CurrentOrg() org: OrgContext,
    @CurrentUser() u: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateMemberDto,
    @RequestId() rid?: string,
  ) {
    return this.orgs.updateMember(org, u.id, userId, dto, rid);
  }

  /** Any member may leave; removing others needs members:manage (checked in the service). */
  @Delete(':orgId/members/:userId')
  @RequirePermission('members:read')
  @HttpCode(204)
  async removeMember(
    @CurrentOrg() org: OrgContext,
    @CurrentUser() u: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @RequestId() rid?: string,
  ) {
    await this.orgs.removeMember(org, u.id, userId, rid);
  }
}
