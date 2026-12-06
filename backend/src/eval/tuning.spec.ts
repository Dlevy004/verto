import { DecisionConfig, ReasonCode } from '../engine/decide';
import type { CollectedCase } from './collect';
import { ScoredPair } from './metrics';
import {
  EXCLUSION_OFF,
  leaveOneOut,
  pickCenter,
  pickDuplicateThreshold,
  pickStrictScope,
  range,
  score,
  search,
  sensitivity,
} from './tuning';

// A fixed configuration: the tests must not change when the real thresholds are tuned.
const CONFIG: DecisionConfig = {
  thetaScope: 0.5,
  thetaExclude: EXCLUSION_OFF,
  thetaDup: 0.75,
  topK: 5,
  exclusionDepth: 20,
  hoursPerModule: 1.5,
  baseHours: { FEATURE: 6, BUG: 2, UI_UX: 4, CONTENT: 2, TECHNICAL: 5 },
};

/** Builds a collected case where only the similarity to the contract matters. */
function makeCase(id: string, scopeSim: number, reason: ReasonCode): CollectedCase {
  return {
    testCase: {
      id,
      project: 'Acme',
      type: 'FEATURE',
      title: '',
      body: '',
      modules: [],
      expected: { verdict: reason === 'IN_SCOPE_OK' ? 'IN_SCOPE' : 'SCOPE_CREEP', reason },
      note: '',
    },
    signals: {
      type: 'FEATURE',
      scopeSim,
      scopePassageId: null,
      scopeKind: 'INCLUDED',
      excludeSim: null,
      excludePassageId: null,
      dupSim: null,
      dupRequestId: null,
      affectedModules: 1,
      blockers: 0,
      estHours: 1,
      remainingHours: 100,
      regressionOfDelivered: false,
    },
    detail: {},
  };
}

// Two cases that are out of scope (0.30, 0.40) and two that are covered (0.55, 0.60).
const toyCases = [
  makeCase('a', 0.3, 'OUT_OF_SCOPE'),
  makeCase('b', 0.4, 'OUT_OF_SCOPE'),
  makeCase('c', 0.55, 'IN_SCOPE_OK'),
  makeCase('d', 0.6, 'IN_SCOPE_OK'),
];
const SCOPES = range(0.3, 0.7, 0.01);

describe('range', () => {
  it('lists the values with two decimals', () => {
    expect(range(0.3, 0.35, 0.01)).toEqual([0.3, 0.31, 0.32, 0.33, 0.34, 0.35]);
  });
});

describe('score', () => {
  it('counts the cases with the expected reason', () => {
    expect(score(toyCases, { ...CONFIG, thetaScope: 0.5 })).toBe(4);
    expect(score(toyCases, { ...CONFIG, thetaScope: 0.35 })).toBe(3);
  });
});

describe('search', () => {
  it('finds the best region and chooses its middle', () => {
    const found = search(toyCases, CONFIG, SCOPES, [EXCLUSION_OFF]);
    expect(found.bestScore).toBe(4);
    expect(found.optimal).toHaveLength(15); // 0.41 ... 0.55
    expect(found.chosen.thetaScope).toBeCloseTo(0.48);
  });
});

describe('pickCenter', () => {
  it('prefers the exclusion signal to stay off', () => {
    const chosen = pickCenter([
      { thetaScope: 0.4, thetaExclude: EXCLUSION_OFF },
      { thetaScope: 0.4, thetaExclude: 0.5 },
    ]);
    expect(chosen.thetaExclude).toBe(EXCLUSION_OFF);
  });

  it('chooses the member that is nearest to the middle', () => {
    const chosen = pickCenter([
      { thetaScope: 0.4, thetaExclude: 0.4 },
      { thetaScope: 0.42, thetaExclude: 0.4 },
      { thetaScope: 0.5, thetaExclude: 0.4 },
    ]);
    expect(chosen.thetaScope).toBe(0.42);
  });
});

describe('leaveOneOut', () => {
  it('classifies every left-out case correctly when the data is clean', () => {
    const result = leaveOneOut(toyCases, CONFIG, SCOPES, [EXCLUSION_OFF]);
    expect(result.correct).toBe(4);
    expect(result.total).toBe(4);
  });
});

describe('sensitivity', () => {
  it('shows how the result changes around the chosen threshold', () => {
    const result = sensitivity(
      toyCases,
      CONFIG,
      { thetaScope: 0.48, thetaExclude: EXCLUSION_OFF },
      [-0.1, 0, 0.1],
    );
    expect(result.scope).toEqual([
      { thetaScope: 0.38, correct: 3 },
      { thetaScope: 0.48, correct: 4 },
      { thetaScope: 0.58, correct: 3 },
    ]);
    expect(result.exclude).toEqual([]);
  });
});

describe('pickDuplicateThreshold', () => {
  it('chooses the middle of the thresholds with the best F1', () => {
    const pairs: ScoredPair[] = [
      { id: '1', sim: 0.9, duplicate: true },
      { id: '2', sim: 0.8, duplicate: true },
      { id: '3', sim: 0.7, duplicate: true },
      { id: '4', sim: 0.49, duplicate: false },
      { id: '5', sim: 0.3, duplicate: false },
    ];
    const choice = pickDuplicateThreshold(pairs);
    expect(choice.chosen.f1).toBe(1);
    expect(choice.plateau).toHaveLength(21); // 0.50 ... 0.70
    expect(choice.chosen.threshold).toBeCloseTo(0.6);
  });
});

describe('pickStrictScope', () => {
  it('chooses the strictest scope threshold and the middle exclusion threshold for it', () => {
    const chosen = pickStrictScope([
      { thetaScope: 0.3, thetaExclude: 0.4 },
      { thetaScope: 0.38, thetaExclude: 0.4 },
      { thetaScope: 0.38, thetaExclude: 0.44 },
      { thetaScope: 0.38, thetaExclude: 0.48 },
    ]);
    expect(chosen).toEqual({ thetaScope: 0.38, thetaExclude: 0.44 });
  });
});