import { can, canAssignRole, PERMISSIONS, ROLE_PERMISSIONS } from './permissions';

describe('RBAC matrix', () => {
  it('owner has every permission', () => {
    for (const p of PERMISSIONS) expect(can('owner', p)).toBe(true);
  });

  it('roles are strictly nested: viewer ⊂ member ⊂ admin ⊂ owner', () => {
    const order = ['viewer', 'member', 'admin', 'owner'] as const;
    for (let i = 1; i < order.length; i++) {
      for (const p of ROLE_PERMISSIONS[order[i - 1]]) expect(can(order[i], p)).toBe(true);
      expect(ROLE_PERMISSIONS[order[i]].size).toBeGreaterThan(ROLE_PERMISSIONS[order[i - 1]].size);
    }
  });

  it('viewer cannot write, member cannot manage projects, admin cannot update org', () => {
    expect(can('viewer', 'tasks:write')).toBe(false);
    expect(can('member', 'projects:write')).toBe(false);
    expect(can('admin', 'org:update')).toBe(false);
  });
});

describe('canAssignRole', () => {
  it('admin manages roles below admin only', () => {
    expect(canAssignRole('admin', 'member', 'viewer')).toBe(true);
    expect(canAssignRole('admin', 'member', 'admin')).toBe(false);
    expect(canAssignRole('admin', 'admin', 'member')).toBe(false);
    expect(canAssignRole('admin', 'owner', 'member')).toBe(false);
  });

  it('owner manages everyone', () => {
    expect(canAssignRole('owner', 'admin', 'owner')).toBe(true);
  });

  it('member and viewer manage nobody', () => {
    expect(canAssignRole('member', 'viewer', 'viewer')).toBe(false);
  });
});
