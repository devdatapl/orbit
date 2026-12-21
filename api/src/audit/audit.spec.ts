import { diff } from './audit';

describe('audit diff', () => {
  it('returns only changed fields', () => {
    expect(diff({ title: 'A', status: 'todo' }, { title: 'A', status: 'done' })).toEqual({
      status: { from: 'todo', to: 'done' },
    });
  });

  it('ignores undefined (not provided) fields and redacts secrets', () => {
    expect(diff({ name: 'x', passwordHash: 'h1' }, { name: undefined, passwordHash: 'h2' })).toEqual({});
  });

  it('treats a missing previous value like null (no "null -> null" noise on create)', () => {
    expect(diff({}, { teamId: null, key: 'WMS' })).toEqual({ key: { from: null, to: 'WMS' } });
  });

  it('compares dates by value and treats null explicitly', () => {
    const d = new Date('2026-01-01T00:00:00Z');
    expect(diff({ at: d }, { at: new Date(d) })).toEqual({});
    expect(diff({ assigneeId: 'u1' }, { assigneeId: null })).toEqual({
      assigneeId: { from: 'u1', to: null },
    });
  });
});
