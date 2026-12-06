import { DecisionSignals } from '../engine/decide';
import { BASELINE_CONFIG } from '../engine/engine.config';
import type { CollectedCase } from './collect';
import { scoreDecisions } from './run-eval';

/** Builds a collected case with a given closest passage and a given store agreement flag. */
function makeCase(id: string, scopePassageId: string | null, sameTop1: boolean): CollectedCase {
  const signals: DecisionSignals = {
    type: 'FEATURE',
    scopeSim: scopePassageId === null ? null : 0.8,
    scopePassageId,
    scopeKind: scopePassageId === null ? null : 'INCLUDED',
    excludeSim: null,
    excludePassageId: null,
    dupSim: null,
    dupRequestId: null,
    affectedModules: 1,
    blockers: 0,
    estHours: 1,
    remainingHours: 100,
    regressionOfDelivered: false,
  };
  return {
    testCase: {
      id,
      project: 'Acme',
      type: 'FEATURE',
      title: '',
      body: '',
      modules: [],
      expected: { verdict: 'IN_SCOPE', reason: 'IN_SCOPE_OK' },
      note: '',
    },
    signals,
    detail: { vector: { shadow: { sameTop1 } } },
  };
}

describe('scoreDecisions: vector store agreement', () => {
  it('counts a case when both stores return the same passage', () => {
    const report = scoreDecisions([makeCase('a', 'dcp-0001', true)], BASELINE_CONFIG);
    expect(report.vectorStoreAgreement).toBe(1);
  });

  it('does not count a case when both stores returned no passage', () => {
    const report = scoreDecisions([makeCase('a', null, true)], BASELINE_CONFIG);
    expect(report.vectorStoreAgreement).toBe(0);
  });
});