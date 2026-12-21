import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { OrgRole } from '../db/schema';
import type { Permission } from './permissions';

export const IS_PUBLIC = 'isPublic';
export const PERMISSION = 'permission';

/** Skips JWT authentication (login, register, health). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Requires org membership with this permission. Route must have an :orgId param. */
export const RequirePermission = (p: Permission) => SetMetadata(PERMISSION, p);

export interface AuthUser {
  id: string;
  email: string;
}

export interface OrgContext {
  orgId: string;
  role: OrgRole;
}

export interface AppRequest extends Request {
  user?: AuthUser;
  org?: OrgContext;
  requestId?: string;
}

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().user!,
);

export const CurrentOrg = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().org!,
);

export const RequestId = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().requestId,
);
