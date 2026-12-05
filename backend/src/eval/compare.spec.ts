import { DecisionConfig } from '../engine/decide';
import {
  assertComparable,
  classifyChange,
  compareRuns,
  configDiff,
} from './compare';
import { EvalReport } from './report';
import { CaseResult } from './run-eval';

// A fixed configuration, so the tests do not change when the real thresholds change.
const CONFIG: DecisionConfig = {
  thetaScope: 0.5,
  thetaExclude: 1,
  thetaDup: 0.75,
  topK: 5,
  exclusionDepth: 20,
  hoursPerModule: 1.5,
  baseHours: { FEATURE: 6, BUG: 2, UI_UX: 4, CONTENT: 2, TECHNICAL: 5 },
};

/** Builds a decision case result that is either fully correct or fully wrong. */
function makeCase(id: string, ok: boolean): CaseResult {
  return {
    id,
    expected: { verdict: 'IN_SCOPE', reason: 'IN_SCOPE_OK' },
    actual: ok
      ? { verdict: 'IN_SCOPE', reason: 'IN_SCOPE_OK' }
      : { verdict: 'SCOPE_CREEP', reason: 'OUT_OF_SCOPE' },
    verdictOk: ok,
    reasonOk: ok,
    signals: {
      scopeSim: null,
      scopeKind: null,
      scopePassageId: null,
      excludeSim: null,
      excludePassageId: null,
      dupSim: null,
      affectedModules: 0,
      blockers: 0,
      estHours: 0,
      remainingHours: 0,
    },
    note: '',
  };
}

/** Builds a small evaluation report from the correctness of its cases. */
function makeReport(
  name: string,
  correct: Record<string, boolean>,
  fixtures: Record<string, string> = { 'a.jsonl': 'hash-1' },
  config: DecisionConfig = CONFIG,
): EvalReport {
  const cases = Object.entries(correct).map(([id, ok]) => makeCase(id, ok));
  const good = cases.filter((c) => c.reasonOk).length;
  return {
    name,
    generatedAt: '',
    git: { commit: null, dirty: false },
    embeddingModel: 'model',
    primaryVector: 'pgvector',
    config,
    fixtures,
    dataset: { rows: 10 },
    decisions: {
      total: cases.length,
      verdictCorrect: good,
      verdictAccuracy: good / cases.length,
      reasonCorrect: good,
      reasonAccuracy: good / cases.length,
      confusion: {},
      byRule: [{ reason: 'IN_SCOPE_OK', total: cases.length, correct: good }],
      vectorStoreAgreement: 1,
      cases,
    },
    retrieval: {},
    duplicates: {},
  } as unknown as EvalReport;
}

describe('classifyChange', () => {
  it('names the four possible changes', () => {
    expect(classifyChange(makeCase('x', false), makeCase('x', true))).toBe('fixed');
    expect(classifyChange(makeCase('x', true), makeCase('x', false))).toBe('broken');
    expect(classifyChange(makeCase('x', false), makeCase('x', false))).toBe('still-wrong');
    expect(classifyChange(makeCase('x', true), makeCase('x', true))).toBe('still-right');
  });
});

describe('compareRuns', () => {
  it('counts the fixed and broken cases and the rule results', () => {
    const before = makeReport('baseline', { 'dc-01': false, 'dc-02': true, 'dc-03': false });
    const after = makeReport('tuned', { 'dc-01': true, 'dc-02': false, 'dc-03': false });

    const result = compareRuns(before, after);

    expect(result.changes.map((c) => [c.id, c.kind])).toEqual([
      ['dc-01', 'fixed'],
      ['dc-02', 'broken'],
      ['dc-03', 'still-wrong'],
    ]);
    expect(result.byRule).toEqual([{ reason: 'IN_SCOPE_OK', total: 3, before: 1, after: 1 }]);
  });

  it('summarizes the baseline failure classes', () => {
    const before = makeReport('baseline', { 'dc-01': false, 'dc-05': false });
    const after = makeReport('tuned', { 'dc-01': true, 'dc-05': false });

    const scopeClass = compareRuns(before, after).classes.find(
      (c) => c.name === 'Scope threshold too high',
    );

    expect(scopeClass).toMatchObject({ cases: 6, fixed: 1, stillWrong: 1 });
  });
});

describe('assertComparable', () => {
  it('stops when the runs used different test files', () => {
    const before = makeReport('baseline', { 'dc-01': true });
    const after = makeReport('tuned', { 'dc-01': true }, { 'a.jsonl': 'hash-2' });
    expect(() => assertComparable(before, after)).toThrow(/different test files/);
  });

  it('stops when the runs contain different cases', () => {
    const before = makeReport('baseline', { 'dc-01': true });
    const after = makeReport('tuned', { 'dc-02': true });
    expect(() => assertComparable(before, after)).toThrow(/different decision cases/);
  });
});

describe('configDiff', () => {
  it('lists only the values that changed', () => {
    const diff = configDiff(CONFIG, { ...CONFIG, thetaScope: 0.4, thetaExclude: 0.42 });
    expect(diff).toEqual([
      { key: 'thetaScope', before: '0.5', after: '0.4' },
      { key: 'thetaExclude', before: '1', after: '0.42' },
    ]);
  });
});