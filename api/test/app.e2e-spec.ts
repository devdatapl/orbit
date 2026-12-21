/**
 * End-to-end tests against a real PostgreSQL. They boot the full Nest app with the same
 * pipes, guards and filters as production (configureApp) and talk to it over HTTP.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { runMigrations } from '../src/db/migrate';
import { configureApp } from '../src/setup';

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error('e2e tests need DATABASE_URL');
process.env.JWT_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DISABLE_RATE_LIMIT = 'true';

let app: INestApplication;
let http: ReturnType<typeof request>;
let pool: Pool;

beforeAll(async () => {
  pool = new Pool({ connectionString: DATABASE_URL });
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;');
  await runMigrations(DATABASE_URL);

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configureApp(moduleRef.createNestApplication());
  await app.init();
  http = request(app.getHttpServer());
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

let seq = 0;
async function signUp(org = 'Org') {
  const email = `user${++seq}-${Date.now()}@example.test`;
  const res = await http
    .post('/api/auth/register')
    .send({ email, name: `User ${seq}`, password: 'long-enough-pass', organizationName: org })
    .expect(201);
  return {
    email,
    userId: res.body.user.id as string,
    orgId: res.body.organization.id as string,
    auth: { Authorization: `Bearer ${res.body.accessToken}` },
  };
}

async function addMember(owner: Awaited<ReturnType<typeof signUp>>, role: string) {
  const u = await signUp('Personal');
  await http.post(`/api/orgs/${owner.orgId}/members`).set(owner.auth).send({ email: u.email, role }).expect(201);
  return u;
}

describe('auth', () => {
  it('registers, logs in (case-insensitive email) and returns /me with orgs', async () => {
    const u = await signUp('Acme');
    const login = await http
      .post('/api/auth/login')
      .send({ email: u.email.toUpperCase(), password: 'long-enough-pass' })
      .expect(200);
    const me = await http.get('/api/auth/me').set({ Authorization: `Bearer ${login.body.accessToken}` }).expect(200);
    expect(me.body.organizations).toEqual([expect.objectContaining({ id: u.orgId, role: 'owner' })]);
    expect(me.body.passwordHash).toBeUndefined();
  });

  it('rejects duplicate email with 409 and wrong password with 401', async () => {
    const u = await signUp();
    await http
      .post('/api/auth/register')
      .send({ email: u.email, name: 'X', password: 'long-enough-pass', organizationName: 'Org Y' })
      .expect(409);
    await http.post('/api/auth/login').send({ email: u.email, password: 'wrong-password' }).expect(401);
  });

  it('requires a token and returns a uniform error body with request id', async () => {
    const res = await http.get('/api/auth/me').set('X-Request-Id', 'test-req-123').expect(401);
    expect(res.body).toMatchObject({ statusCode: 401, error: 'UNAUTHORIZED', requestId: 'test-req-123' });
  });
});

describe('validation', () => {
  it('rejects unknown fields and invalid values with 400 and messages', async () => {
    const u = await signUp();
    const res = await http
      .post(`/api/orgs/${u.orgId}/projects`)
      .set(u.auth)
      .send({ key: 'x', name: 'P', staus: 'active' })
      .expect(400);
    expect(res.body.message).toEqual(
      expect.arrayContaining([expect.stringMatching(/key must be/), 'property staus should not exist']),
    );
  });
});

describe('multi-tenancy', () => {
  it('hides other organizations completely (404, not 403)', async () => {
    const a = await signUp('Tenant A');
    const b = await signUp('Tenant B');
    const project = await http.post(`/api/orgs/${a.orgId}/projects`).set(a.auth).send({ key: 'SEC', name: 'Secret' }).expect(201);

    await http.get(`/api/orgs/${a.orgId}`).set(b.auth).expect(404);
    await http.get(`/api/orgs/${a.orgId}/projects/${project.body.id}`).set(b.auth).expect(404);
    // Using B's own org id with A's project id must not leak it either.
    await http.get(`/api/orgs/${b.orgId}/projects/${project.body.id}`).set(b.auth).expect(404);
    const list = await http.get(`/api/orgs/${b.orgId}/projects`).set(b.auth).expect(200);
    expect(list.body.total).toBe(0);
  });

  it('cannot attach a team or an assignee from another organization', async () => {
    const a = await signUp('Org A');
    const b = await signUp('Org B');
    const foreignTeam = await http.post(`/api/orgs/${b.orgId}/teams`).set(b.auth).send({ name: 'Ops' }).expect(201);
    await http
      .post(`/api/orgs/${a.orgId}/projects`)
      .set(a.auth)
      .send({ key: 'XT', name: 'Cross', teamId: foreignTeam.body.id })
      .expect(400);

    const p = await http.post(`/api/orgs/${a.orgId}/projects`).set(a.auth).send({ key: 'OK', name: 'Ok' }).expect(201);
    await http
      .post(`/api/orgs/${a.orgId}/projects/${p.body.id}/tasks`)
      .set(a.auth)
      .send({ title: 'T', assigneeId: b.userId })
      .expect(400);
  });
});

describe('RBAC', () => {
  it('viewer reads only; member writes tasks but not projects; admin manages projects', async () => {
    const owner = await signUp('Rbac');
    const viewer = await addMember(owner, 'viewer');
    const member = await addMember(owner, 'member');
    const admin = await addMember(owner, 'admin');
    const base = `/api/orgs/${owner.orgId}`;

    const p = await http.post(`${base}/projects`).set(admin.auth).send({ key: 'RB', name: 'Rbac' }).expect(201);
    await http.post(`${base}/projects`).set(member.auth).send({ key: 'NO', name: 'No' }).expect(403);
    await http.get(`${base}/projects`).set(viewer.auth).expect(200);
    await http.post(`${base}/projects/${p.body.id}/tasks`).set(viewer.auth).send({ title: 'x' }).expect(403);
    await http.post(`${base}/projects/${p.body.id}/tasks`).set(member.auth).send({ title: 'x' }).expect(201);
    await http.get(`${base}/audit-logs`).set(member.auth).expect(403);
    await http.patch(base).set(admin.auth).send({ name: 'Renamed' }).expect(403);
    await http.patch(base).set(owner.auth).send({ name: 'Renamed' }).expect(200);
  });

  it('admin cannot promote to owner or change other admins; last owner is protected', async () => {
    const owner = await signUp('Roles');
    const admin = await addMember(owner, 'admin');
    const admin2 = await addMember(owner, 'admin');
    const member = await addMember(owner, 'member');
    const base = `/api/orgs/${owner.orgId}/members`;

    await http.patch(`${base}/${member.userId}`).set(admin.auth).send({ role: 'owner' }).expect(403);
    await http.patch(`${base}/${admin2.userId}`).set(admin.auth).send({ role: 'member' }).expect(403);
    await http.patch(`${base}/${member.userId}`).set(admin.auth).send({ role: 'viewer' }).expect(200);
    await http.patch(`${base}/${owner.userId}`).set(owner.auth).send({ role: 'admin' }).expect(400);
    await http.delete(`${base}/${owner.userId}`).set(owner.auth).expect(400);
  });
});

describe('projects and tasks', () => {
  it('numbers tasks per project, filters and paginates', async () => {
    const u = await signUp();
    const base = `/api/orgs/${u.orgId}/projects`;
    const p = await http.post(base).set(u.auth).send({ key: 'wms', name: 'WMS' }).expect(201);
    expect(p.body.key).toBe('WMS');

    const refs: string[] = [];
    for (let i = 0; i < 5; i++) {
      const t = await http
        .post(`${base}/${p.body.id}/tasks`)
        .set(u.auth)
        .send({ title: `Task ${i}`, status: i % 2 ? 'done' : 'todo', priority: i === 4 ? 'critical' : 'low' })
        .expect(201);
      refs.push(t.body.ref);
    }
    expect(refs).toEqual(['WMS-1', 'WMS-2', 'WMS-3', 'WMS-4', 'WMS-5']);

    const open = await http.get(`${base}/${p.body.id}/tasks?status=todo&pageSize=2`).set(u.auth).expect(200);
    expect(open.body.total).toBe(3);
    expect(open.body.items).toHaveLength(2);
    expect(open.body.items[0].priority).toBe('critical');

    await http.post(base).set(u.auth).send({ key: 'WMS', name: 'Duplicate key' }).expect(409);
  });

  it('concurrent task creation never produces duplicate numbers', async () => {
    const u = await signUp();
    const p = await http.post(`/api/orgs/${u.orgId}/projects`).set(u.auth).send({ key: 'RACE', name: 'Race' }).expect(201);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        http.post(`/api/orgs/${u.orgId}/projects/${p.body.id}/tasks`).set(u.auth).send({ title: `t${i}` }),
      ),
    );
    const numbers = results.map((r) => r.body.number).sort((a, b) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('rejects new tasks in archived projects', async () => {
    const u = await signUp();
    const base = `/api/orgs/${u.orgId}/projects`;
    const p = await http.post(base).set(u.auth).send({ key: 'OLD', name: 'Old' }).expect(201);
    await http.patch(`${base}/${p.body.id}`).set(u.auth).send({ status: 'archived' }).expect(200);
    await http.post(`${base}/${p.body.id}/tasks`).set(u.auth).send({ title: 'late' }).expect(400);
  });
});

describe('audit log', () => {
  it('records who changed what, only for real changes, inside the same transaction', async () => {
    const owner = await signUp('Audit');
    const member = await addMember(owner, 'member');
    const base = `/api/orgs/${owner.orgId}`;
    const p = await http.post(`${base}/projects`).set(owner.auth).send({ key: 'AUD', name: 'Audit' }).expect(201);
    const t = await http.post(`${base}/projects/${p.body.id}/tasks`).set(member.auth).send({ title: 'Check' }).expect(201);

    await http
      .patch(`${base}/projects/${p.body.id}/tasks/${t.body.id}`)
      .set(member.auth)
      .set('X-Request-Id', 'req-audit-0001')
      .send({ status: 'in_progress', title: 'Check' })
      .expect(200);
    // No-op update: must not create an entry.
    await http.patch(`${base}/projects/${p.body.id}/tasks/${t.body.id}`).set(member.auth).send({ title: 'Check' }).expect(200);

    const res = await http.get(`${base}/audit-logs?entityType=task`).set(owner.auth).expect(200);
    const updates = res.body.items.filter((e: { action: string }) => e.action === 'task.updated');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      changes: { status: { from: 'todo', to: 'in_progress' } },
      actor: { id: member.userId },
      requestId: 'req-audit-0001',
    });
  });

  it('a failed operation leaves no audit entry', async () => {
    const u = await signUp();
    const base = `/api/orgs/${u.orgId}`;
    await http.post(`${base}/projects`).set(u.auth).send({ key: 'DUP', name: 'One' }).expect(201);
    await http.post(`${base}/projects`).set(u.auth).send({ key: 'DUP', name: 'Two' }).expect(409);
    const res = await http.get(`${base}/audit-logs?action=project.created`).set(u.auth).expect(200);
    expect(res.body.total).toBe(1);
  });
});

describe('dashboard', () => {
  it('aggregates counts per status', async () => {
    const u = await signUp();
    const base = `/api/orgs/${u.orgId}`;
    const p = await http.post(`${base}/projects`).set(u.auth).send({ key: 'DB', name: 'Dash' }).expect(201);
    await http.post(`${base}/projects/${p.body.id}/tasks`).set(u.auth).send({ title: 'a', status: 'done' }).expect(201);
    await http
      .post(`${base}/projects/${p.body.id}/tasks`)
      .set(u.auth)
      .send({ title: 'b', dueDate: '2020-01-01' })
      .expect(201);
    const d = await http.get(`${base}/dashboard`).set(u.auth).expect(200);
    expect(d.body).toMatchObject({ members: 1, projects: { active: 1 }, tasks: { done: 1, todo: 1 }, overdueTasks: 1 });
  });
});
