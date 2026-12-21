import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { and, eq } from 'drizzle-orm';
import { isUUID } from 'class-validator';
import { DB, type Database } from '../db/db.module';
import { memberships, users } from '../db/schema';
import { AppRequest, IS_PUBLIC, PERMISSION } from './decorators';
import { can, type Permission } from './permissions';

/** Global guard 1: authenticates every route unless marked @Public(). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    @Inject(DB) private readonly db: Database,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new UnauthorizedException('Missing bearer token');

    let sub: string;
    try {
      ({ sub } = await this.jwt.verifyAsync<{ sub: string }>(token));
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
    // Deactivated users lose access immediately, even with a valid token.
    const user = await this.db.query.users.findFirst({
      where: eq(users.id, sub),
      columns: { id: true, email: true, isActive: true },
    });
    if (!user?.isActive) throw new UnauthorizedException('User inactive');
    req.user = { id: user.id, email: user.email };
    return true;
  }
}

/**
 * Global guard 2: tenant resolution + RBAC. For routes with @RequirePermission it loads the
 * caller's membership for :orgId. Non-members get 404 (the org's existence is not revealed),
 * members without the permission get 403.
 */
@Injectable()
export class OrgPermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(DB) private readonly db: Database,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const permission = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!permission) return true;

    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const orgId = req.params.orgId;
    if (!req.user || typeof orgId !== 'string' || !isUUID(orgId)) {
      throw new NotFoundException('Organization not found');
    }

    const membership = await this.db.query.memberships.findFirst({
      where: and(eq(memberships.orgId, orgId), eq(memberships.userId, req.user.id)),
      columns: { role: true },
    });
    if (!membership) throw new NotFoundException('Organization not found');
    if (!can(membership.role, permission)) {
      throw new ForbiddenException(`Missing permission: ${permission}`);
    }
    req.org = { orgId, role: membership.role };
    return true;
  }
}
