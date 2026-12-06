import { DecisionConfig, DecisionSignals, decide, estimateHours } from './decide';

// A fixed configuration: the tests must not change when the production thresholds are tuned.
const CONFIG: DecisionConfig = {
  thetaScope: 0.5,
  thetaExclude: 0.4,
  thetaDup: 0.75,
  topK: 5,
  exclusionDepth: 20,
  hoursPerModule: 1.5,
  baseHours: { FEATURE: 6, BUG: 2, UI_UX: 4, CONTENT: 2, TECHNICAL: 5 },
};

const base: DecisionSignals = {
  type: 'FEATURE',
  scopeSim: 0.8,
  scopePassageId: 'dcp-0001',
  scopeKind: 'INCLUDED',
  excludeSim: null,
  excludePassageId: null,
  dupSim: 0.2,
  dupRequestId: null,
  affectedModules: 2,
  blockers: 0,
  estHours: 4,
  remainingHours: 10,
  regressionOfDelivered: false,
};

/** Decides a request that is `base` with some signals replaced. */
const run = (over: Partial<DecisionSignals>) => decide({ ...base, ...over }, CONFIG);

describe('decide', () => {
  it('a request that fits everywhere is IN_SCOPE', () => {
    expect(run({})).toEqual({ verdict: 'IN_SCOPE', reasonCodes: ['IN_SCOPE_OK'] });
  });

  it('a duplicate is REJECTED', () => {
    expect(run({ dupSim: 0.9, dupRequestId: 'drq-0001' })).toEqual({
      verdict: 'REJECTED',
      reasonCodes: ['DUPLICATE'],
    });
  });

  it('a duplicate comes before every other rule', () => {
    const r = run({ dupSim: 0.9, scopeSim: 0.1, estHours: 99, blockers: 3 });
    expect(r.reasonCodes).toEqual(['DUPLICATE']);
  });

  it('a warranty bug is IN_SCOPE, even above the retainer', () => {
    const r = run({ type: 'BUG', regressionOfDelivered: true, estHours: 99, scopeSim: 0.1 });
    expect(r).toEqual({ verdict: 'IN_SCOPE', reasonCodes: ['WARRANTY_BUG'] });
  });

  it('a bug that is not a regression follows the normal rules', () => {
    const r = run({ type: 'BUG', regressionOfDelivered: false, estHours: 99 });
    expect(r.reasonCodes).toEqual(['OVER_RETAINER']);
  });

  it('a request closest to an excluded passage is SCOPE_CREEP', () => {
    expect(run({ scopeKind: 'EXCLUDED', scopeSim: 0.7 })).toEqual({
      verdict: 'SCOPE_CREEP',
      reasonCodes: ['EXCLUDED_BY_CONTRACT'],
    });
  });

  it('a low similarity to the contract is OUT_OF_SCOPE', () => {
    expect(run({ scopeSim: 0.3 })).toEqual({
      verdict: 'SCOPE_CREEP',
      reasonCodes: ['OUT_OF_SCOPE'],
    });
  });

  it('a missing vector signal is OUT_OF_SCOPE', () => {
    expect(run({ scopeSim: null, scopeKind: null }).reasonCodes).toEqual(['OUT_OF_SCOPE']);
  });

  it('a request above the retainer is SCOPE_CREEP', () => {
    expect(run({ estHours: 15.5, remainingHours: 3.5 })).toEqual({
      verdict: 'SCOPE_CREEP',
      reasonCodes: ['OVER_RETAINER'],
    });
  });

  it('a request that exactly fits the retainer is still IN_SCOPE', () => {
    expect(run({ estHours: 10, remainingHours: 10 }).verdict).toBe('IN_SCOPE');
  });

  it('a frozen module requires alignment', () => {
    expect(run({ blockers: 1 })).toEqual({
      verdict: 'REQUIRES_ALIGNMENT',
      reasonCodes: ['FROZEN_MODULES'],
    });
  });

  it('out of scope comes before frozen modules', () => {
    expect(run({ scopeSim: 0.2, blockers: 2 }).reasonCodes).toEqual(['OUT_OF_SCOPE']);
  });

  it('a close enough exclusion wins even when an included passage is closer', () => {
    expect(run({ scopeSim: 0.6, excludeSim: 0.45, excludePassageId: 'dcp-0013' })).toEqual({
      verdict: 'SCOPE_CREEP',
      reasonCodes: ['EXCLUDED_BY_CONTRACT'],
    });
  });

  it('an exclusion below the exclusion threshold is ignored', () => {
    expect(run({ excludeSim: 0.35, excludePassageId: 'dcp-0013' }).reasonCodes).toEqual([
      'IN_SCOPE_OK',
    ]);
  });

  it('an exclusion comes before the out-of-scope rule', () => {
    expect(run({ scopeSim: 0.3, excludeSim: 0.42, excludePassageId: 'dcp-0013' }).reasonCodes).toEqual(
      ['EXCLUDED_BY_CONTRACT'],
    );
  });

  it('a duplicate comes before an exclusion', () => {
    const r = run({ dupSim: 0.9, excludeSim: 0.6, excludePassageId: 'dcp-0013' });
    expect(r.reasonCodes).toEqual(['DUPLICATE']);
  });

  it('a warranty bug comes before an exclusion', () => {
    const r = run({
      type: 'BUG',
      regressionOfDelivered: true,
      excludeSim: 0.6,
      excludePassageId: 'dcp-0013',
    });
    expect(r.reasonCodes).toEqual(['WARRANTY_BUG']);
  });

  it('thetaExclude = 1 switches the exclusion signal off, even for a similarity of exactly 1', () => {
    const off = { ...CONFIG, thetaExclude: 1 };
    for (const excludeSim of [0.99, 1, 1.0000001]) {
      const r = decide({ ...base, excludeSim, excludePassageId: 'dcp-0013' }, off);
      expect(r.reasonCodes).toEqual(['IN_SCOPE_OK']);
    }
  });

  it('thetaExclude = 1 keeps the closest-passage exclusion active', () => {
    const r = decide(
      { ...base, scopeKind: 'EXCLUDED', scopeSim: 0.7 },
      { ...CONFIG, thetaExclude: 1 },
    );
    expect(r.reasonCodes).toEqual(['EXCLUDED_BY_CONTRACT']);
  });

  it('an enabled exclusion threshold matches inclusively', () => {
    const r = decide({ ...base, excludeSim: 0.4, excludePassageId: 'dcp-0013' }, CONFIG);
    expect(r.reasonCodes).toEqual(['EXCLUDED_BY_CONTRACT']);
  });
});

describe('estimateHours', () => {
  it('base hours plus 1.5 hours per module', () => {
    expect(estimateHours('FEATURE', 3, CONFIG)).toBe(10.5);
    expect(estimateHours('BUG', 0, CONFIG)).toBe(2);
  });
});