/**
 * Demo data: one organization with four users (one per role), two teams, three projects
 * and tasks in every status. All accounts use the password "orbit-demo-2026".
 * Run: npm run build && npm run db:seed
 */
import * as bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as s from './schema';

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool, { schema: s });
  const hash = await bcrypt.hash('orbit-demo-2026', 12);

  await db.transaction(async (tx) => {
    const people = await tx
      .insert(s.users)
      .values([
        { email: 'owner@orbit.test', name: 'Anna Weber', passwordHash: hash },
        { email: 'admin@orbit.test', name: 'Jonas Keller', passwordHash: hash },
        { email: 'member@orbit.test', name: 'Mara Schulz', passwordHash: hash },
        { email: 'viewer@orbit.test', name: 'Luca Brandt', passwordHash: hash },
      ])
      .returning();
    const [owner, admin, member, viewer] = people;

    const [org] = await tx.insert(s.organizations).values({ name: 'Acme Logistics', slug: 'acme-logistics' }).returning();
    await tx.insert(s.memberships).values([
      { orgId: org.id, userId: owner.id, role: 'owner' },
      { orgId: org.id, userId: admin.id, role: 'admin' },
      { orgId: org.id, userId: member.id, role: 'member' },
      { orgId: org.id, userId: viewer.id, role: 'viewer' },
    ]);

    const [platform, ops] = await tx
      .insert(s.teams)
      .values([
        { orgId: org.id, name: 'Platform' },
        { orgId: org.id, name: 'Operations' },
      ])
      .returning();
    await tx.insert(s.teamMembers).values([
      { teamId: platform.id, userId: admin.id },
      { teamId: platform.id, userId: member.id },
      { teamId: ops.id, userId: viewer.id },
    ]);

    const projectDefs = [
      { key: 'WMS', name: 'Warehouse Management Rollout', teamId: ops.id },
      { key: 'API', name: 'Partner API v2', teamId: platform.id },
      { key: 'SEC', name: 'ISO 27001 Readiness', teamId: null },
    ];
    const statuses: s.TaskStatus[] = ['todo', 'in_progress', 'review', 'done'];
    const priorities = ['low', 'medium', 'high', 'critical'] as const;
    const assignees = [owner.id, admin.id, member.id, null];

    for (const def of projectDefs) {
      const [p] = await tx
        .insert(s.projects)
        .values({ ...def, orgId: org.id, createdBy: owner.id, taskCounter: 8 })
        .returning();
      await tx.insert(s.tasks).values(
        Array.from({ length: 8 }, (_, i) => ({
          orgId: org.id,
          projectId: p.id,
          number: i + 1,
          title: `${def.name}: work item ${i + 1}`,
          status: statuses[i % 4],
          priority: priorities[(i * 3) % 4],
          assigneeId: assignees[i % 4],
          dueDate: new Date(Date.now() + (i - 3) * 86_400_000 * 3).toISOString().slice(0, 10),
        })),
      );
      await tx.insert(s.auditLogs).values({
        orgId: org.id,
        actorId: owner.id,
        action: 'project.created',
        entityType: 'project',
        entityId: p.id,
        changes: { key: { from: null, to: def.key } },
      });
    }
  });

  await pool.end();
  console.log('seeded: owner@orbit.test / admin@orbit.test / member@orbit.test / viewer@orbit.test');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
