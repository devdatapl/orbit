import type { Role } from "./api";

/**
 * Mirror of the API's role matrix, used ONLY to hide controls the user cannot use.
 * The API enforces every permission itself; a stale copy here can at worst show a
 * button that returns 403, never grant access.
 */
export type Permission =
  | "org:update"
  | "members:manage"
  | "projects:write"
  | "projects:delete"
  | "tasks:write"
  | "audit:read";

const MATRIX: Record<Role, Permission[]> = {
  viewer: [],
  member: ["tasks:write"],
  admin: ["tasks:write", "projects:write", "projects:delete", "members:manage", "audit:read"],
  owner: ["tasks:write", "projects:write", "projects:delete", "members:manage", "audit:read", "org:update"],
};

export const can = (role: Role | undefined, p: Permission) => !!role && MATRIX[role].includes(p);

const RANK: Record<Role, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };

/** Roles the actor may assign to a member that currently has `target`. */
export function assignableRoles(actor: Role, target: Role): Role[] {
  if (!can(actor, "members:manage")) return [];
  if (actor === "owner") return ["owner", "admin", "member", "viewer"];
  if (RANK[actor] <= RANK[target]) return [];
  return (Object.keys(RANK) as Role[]).filter((r) => RANK[r] < RANK[actor]);
}
