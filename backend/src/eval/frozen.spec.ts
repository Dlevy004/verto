import { PASSAGES } from '../scripts/data/passages';
import { COMPANIES, ProjectTemplate, TEMPLATES } from '../scripts/data/templates';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FIXTURE_FILES, TESTS_DIR, hashFixtureText, loadFixtures } from './frozen';

const REASON_TO_VERDICT: Record<string, string> = {
  DUPLICATE: 'REJECTED',
  WARRANTY_BUG: 'IN_SCOPE',
  IN_SCOPE_OK: 'IN_SCOPE',
  OUT_OF_SCOPE: 'SCOPE_CREEP',
  EXCLUDED_BY_CONTRACT: 'SCOPE_CREEP',
  OVER_RETAINER: 'SCOPE_CREEP',
  FROZEN_MODULES: 'REQUIRES_ALIGNMENT',
};

function templateFor(project: string): ProjectTemplate {
  const index = COMPANIES.findIndex(([, short]) => short === project);
  if (index === -1) throw new Error(`Unknown project: ${project}`);
  return TEMPLATES[index % TEMPLATES.length];
}

// Same traversal as the graph query: modules that depend on the touched ones, up to 4 steps.
function affectedModules(tpl: ProjectTemplate, touched: string[]): Set<string> {
  const result = new Set(touched);
  let frontier = [...touched];
  for (let depth = 0; depth < 4 && frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const dep of tpl.dependencies) {
      const [from, to] = dep.split('>');
      if (frontier.includes(to) && !result.has(from)) {
        result.add(from);
        next.push(from);
      }
    }
    frontier = next;
  }
  return result;
}

describe('decision cases', () => {
  const { decisionCases: cases } = loadFixtures();

  it('has 30 cases with unique ids', () => {
    expect(cases).toHaveLength(30);
    expect(new Set(cases.map((c) => c.id)).size).toBe(30);
  });

  it('uses only known projects and modules of the project template', () => {
    for (const c of cases) {
      const tpl = templateFor(c.project);
      const known = new Set(Object.values(tpl.modules).flat());
      for (const m of c.modules) {
        expect({ id: c.id, module: m, known: known.has(m) }).toEqual({
          id: c.id,
          module: m,
          known: true,
        });
      }
    }
  });

  it('pairs every reason code with its verdict', () => {
    for (const c of cases) {
      expect({ id: c.id, verdict: REASON_TO_VERDICT[c.expected.reason] }).toEqual({
        id: c.id,
        verdict: c.expected.verdict,
      });
    }
  });

  it('covers every rule at least three times', () => {
    const counts = new Map<string, number>();
    for (const c of cases) counts.set(c.expected.reason, (counts.get(c.expected.reason) ?? 0) + 1);
    for (const reason of Object.keys(REASON_TO_VERDICT)) {
      expect({ reason, count: counts.get(reason) ?? 0 }).toEqual({
        reason,
        count: expect.any(Number),
      });
      expect(counts.get(reason) ?? 0).toBeGreaterThanOrEqual(3);
    }
  });

  it('marks warranty cases as regressions of type BUG, and only those', () => {
    for (const c of cases) {
      const warranty = c.expected.reason === 'WARRANTY_BUG';
      expect({ id: c.id, regression: c.regressionOfDelivered === true }).toEqual({
        id: c.id,
        regression: warranty,
      });
      if (warranty) expect(c.type).toBe('BUG');
    }
  });

  it('gives retainer cases a nearly empty budget', () => {
    for (const c of cases.filter((x) => x.expected.reason === 'OVER_RETAINER')) {
      expect(c.remainingHours).toBeDefined();
      expect(c.remainingHours as number).toBeLessThanOrEqual(5);
    }
  });

  it('matches the frozen modules of the template with the expected outcome', () => {
    for (const c of cases) {
      const tpl = templateFor(c.project);
      const affected = affectedModules(tpl, c.modules);
      const hitsFrozen = tpl.frozen.some((m) => affected.has(m));
      if (c.expected.reason === 'FROZEN_MODULES') {
        expect({ id: c.id, hitsFrozen }).toEqual({ id: c.id, hitsFrozen: true });
      }
      if (c.expected.reason === 'IN_SCOPE_OK') {
        expect({ id: c.id, hitsFrozen }).toEqual({ id: c.id, hitsFrozen: false });
      }
    }
  });
});

describe('passage labels', () => {
  const { passageLabels: labels } = loadFixtures();

  it('has 20 labelled requests with unique ids', () => {
    expect(labels).toHaveLength(20);
    expect(new Set(labels.map((l) => l.id)).size).toBe(20);
  });

  it('points only at existing passages of the project contract', () => {
    for (const l of labels) {
      const count = PASSAGES[templateFor(l.project).key].length;
      expect(l.relevant.length).toBeGreaterThan(0);
      for (const index of l.relevant) {
        expect({ id: l.id, valid: Number.isInteger(index) && index >= 1 && index <= count }).toEqual({
          id: l.id,
          valid: true,
        });
      }
    }
  });
});

describe('duplicate pairs', () => {
  const { duplicatePairs: pairs } = loadFixtures();

  it('has 25 pairs: 12 duplicates and 13 non-duplicates', () => {
    expect(pairs).toHaveLength(25);
    expect(new Set(pairs.map((p) => p.id)).size).toBe(25);
    expect(pairs.filter((p) => p.duplicate)).toHaveLength(12);
  });
});

describe('fixture hashes', () => {
  it('are available for every fixture file', () => {
    const { hashes } = loadFixtures();
    expect(Object.keys(hashes)).toHaveLength(3);
    for (const hash of Object.values(hashes)) expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('match the bytes of the files', () => {
    const { hashes } = loadFixtures();
    for (const file of Object.values(FIXTURE_FILES)) {
      const expected = createHash('sha256')
        .update(readFileSync(resolve(TESTS_DIR, file)))
        .digest('hex');
      expect(hashes[file]).toBe(expected);
    }
  });

  it('are the same for Windows and Unix line endings', () => {
    expect(hashFixtureText('a\r\nb\r\n')).toBe(hashFixtureText('a\nb\n'));
  });
});