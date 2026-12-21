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
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsString, IsUUID, Length } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit';
import { AuthUser, CurrentOrg, CurrentUser, OrgContext, RequestId, RequirePermission } from '../common/decorators';
import { DB, type Database } from '../db/db.module';
import { memberships, teamMembers, teams } from '../db/schema';

export class CreateTeamDto {
  @ApiProperty({ example: 'Platform' })
  @IsString()
  @Length(2, 120)
  name: string;
}

export class AddTeamMemberDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  userId: string;
}

@Injectable()
export class TeamsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  list(orgId: string) {
    return this.db
      .select({
        id: teams.id,
        name: teams.name,
        createdAt: teams.createdAt,
        memberCount: sql<number>`(select count(*)::int from ${teamMembers} tm where tm.team_id = ${teams.id})`,
      })
      .from(teams)
      .where(eq(teams.orgId, orgId))
      .orderBy(teams.name);
  }

  create(org: OrgContext, actorId: string, dto: CreateTeamDto, requestId?: string) {
    return this.db.transaction(async (tx) => {
      const [team] = await tx.insert(teams).values({ orgId: org.orgId, name: dto.name }).returning();
      await this.audit.record(tx, {
        orgId: org.orgId,
        actorId,
        action: 'team.created',
        entityType: 'team',
        entityId: team.id,
        changes: { name: { from: null, to: team.name } },
        requestId,
      });
      return team;
    });
  }

  addMember(org: OrgContext, actorId: string, teamId: string, dto: AddTeamMemberDto, requestId?: string) {
    return this.db.transaction(async (tx) => {
      const team = await tx.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.orgId, org.orgId)) });
      if (!team) throw new NotFoundException('Team not found');
      const member = await tx.query.memberships.findFirst({
        where: and(eq(memberships.orgId, org.orgId), eq(memberships.userId, dto.userId)),
      });
      if (!member) throw new BadRequestException('User is not a member of this organization');
      await tx.insert(teamMembers).values({ teamId, userId: dto.userId }).onConflictDoNothing();
      await this.audit.record(tx, {
        orgId: org.orgId,
        actorId,
        action: 'team.member_added',
        entityType: 'team',
        entityId: teamId,
        changes: { userId: { from: null, to: dto.userId } },
        requestId,
      });
    });
  }

  remove(org: OrgContext, actorId: string, teamId: string, requestId?: string) {
    return this.db.transaction(async (tx) => {
      // FK on projects is RESTRICT: a team with projects cannot be deleted (-> 400 via filter).
      const [deleted] = await tx
        .delete(teams)
        .where(and(eq(teams.id, teamId), eq(teams.orgId, org.orgId)))
        .returning({ name: teams.name });
      if (!deleted) throw new NotFoundException('Team not found');
      await this.audit.record(tx, {
        orgId: org.orgId,
        actorId,
        action: 'team.deleted',
        entityType: 'team',
        entityId: teamId,
        changes: { name: { from: deleted.name, to: null } },
        requestId,
      });
    });
  }
}

@ApiTags('teams')
@ApiBearerAuth()
@Controller('orgs/:orgId/teams')
export class TeamsController {
  constructor(private readonly svc: TeamsService) {}

  @Get()
  @RequirePermission('org:read')
  list(@CurrentOrg() org: OrgContext) {
    return this.svc.list(org.orgId);
  }

  @Post()
  @RequirePermission('teams:manage')
  create(@CurrentOrg() org: OrgContext, @CurrentUser() u: AuthUser, @Body() dto: CreateTeamDto, @RequestId() rid?: string) {
    return this.svc.create(org, u.id, dto, rid);
  }

  @Post(':teamId/members')
  @RequirePermission('teams:manage')
  @HttpCode(204)
  async addMember(
    @CurrentOrg() org: OrgContext,
    @CurrentUser() u: AuthUser,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Body() dto: AddTeamMemberDto,
    @RequestId() rid?: string,
  ) {
    await this.svc.addMember(org, u.id, teamId, dto, rid);
  }

  @Delete(':teamId')
  @RequirePermission('teams:manage')
  @HttpCode(204)
  async remove(@CurrentOrg() org: OrgContext, @CurrentUser() u: AuthUser, @Param('teamId', ParseUUIDPipe) teamId: string, @RequestId() rid?: string) {
    await this.svc.remove(org, u.id, teamId, rid);
  }
}
