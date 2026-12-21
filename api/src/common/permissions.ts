import type { OrgRole } from '../db/schema';

/**
 * Permission-based RBAC. Endpoints declare the permission they need; roles map to
 * permission sets in exactly one place. Adding a role never touches controllers.
 */
export const PERMISSIONS = [
  'org:read',
  'org:update',
  'members:read',
  'members:manage',
  'teams:manage',
  'projects:read',
  'projects:write',
  'projects:delete',
  'tasks:read',
  'tasks:write',
  'audit:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const READ: Permission[] = ['org:read', 'members:read', 'projects:read', 'tasks:read'];

export const ROLE_PERMISSIONS: Record<OrgRole, ReadonlySet<Permission>> = {
  viewer: new Set(READ),
  member: new Set([...READ, 'tasks:write']),
  admin: new Set([
    ...READ,
    'tasks:write',
    'projects:write',
    'projects:delete',
    'teams:manage',
    'members:manage',
    'audit:read',
  ]),
  owner: new Set(PERMISSIONS),
};

export function can(role: OrgRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

const RANK: Record<OrgRole, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };

/**
 * An actor may only grant or change roles strictly below their own, except owners,
 * who may manage everyone. Prevents an admin from promoting themselves to owner.
 */
export function canAssignRole(actor: OrgRole, target: OrgRole, newRole: OrgRole): boolean {
  if (!can(actor, 'members:manage')) return false;
  if (actor === 'owner') return true;
  return RANK[actor] > RANK[target] && RANK[actor] > RANK[newRole];
}
