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

describe('parseAnnQueries', () => {
  const line = (id: string) => JSON.stringify({ id, project: 'Acme', text: `text ${id}` });

  it('rejects a repeated query id and names both lines', () => {
    const text = [line('aq-01'), line('aq-02'), line('aq-01')].join('\n');
    expect(() => parseAnnQueries(text)).toThrow(/line 3: duplicate query id "aq-01" \(first used on line 1\)/);
  });

  it('counts the line number correctly around empty lines', () => {
    const text = [line('aq-01'), '', line('aq-01')].join('\n');
    expect(() => parseAnnQueries(text)).toThrow(/line 3/);
  });

  it('reports the line of invalid JSON', () => {
    expect(() => parseAnnQueries(`${line('aq-01')}\n{oops`)).toThrow(/line 2: invalid JSON/);
  });

  it('keeps unique queries as they are', () => {
    expect(parseAnnQueries([line('aq-01'), line('aq-02')].join('\n')).map((q) => q.id)).toEqual([
      'aq-01',
      'aq-02',
    ]);
  });
});