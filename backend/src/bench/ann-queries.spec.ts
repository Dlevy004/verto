import { projectRef } from '../eval/fixture-refs';
import { loadAnnQueries, parseAnnQueries } from './ann-queries';

describe('frozen ANN queries', () => {
  const { queries, sha256 } = loadAnnQueries();

  it('has 20 queries with unique ids and texts', () => {
    expect(queries).toHaveLength(20);
    expect(new Set(queries.map((q) => q.id)).size).toBe(20);
    expect(new Set(queries.map((q) => q.text)).size).toBe(20);
  });

  it('uses 20 different known projects, five of each project template', () => {
    const projects = queries.map((q) => projectRef(q.project));
    expect(new Set(projects.map((p) => p.id)).size).toBe(20);

    const perTemplate = new Map<string, number>();
    for (const p of projects) {
      perTemplate.set(p.template.key, (perTemplate.get(p.template.key) ?? 0) + 1);
    }
    expect([...perTemplate.values()]).toEqual([5, 5, 5, 5]);
  });

  it('has a SHA-256 hash', () => {
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});