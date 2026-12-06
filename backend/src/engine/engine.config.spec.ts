import { BASELINE_CONFIG, configForRun, ENGINE_CONFIG } from './engine.config';

/** Sanity checks that catch placeholder or mistyped values before an evaluation run. */
describe('ENGINE_CONFIG', () => {
  it('uses similarity thresholds in a sensible range', () => {
    expect(ENGINE_CONFIG.thetaScope).toBeGreaterThanOrEqual(0.2);
    expect(ENGINE_CONFIG.thetaScope).toBeLessThanOrEqual(0.8);
    expect(ENGINE_CONFIG.thetaExclude).toBeGreaterThanOrEqual(0.2);
    expect(ENGINE_CONFIG.thetaExclude).toBeLessThanOrEqual(1);
    expect(ENGINE_CONFIG.thetaDup).toBeGreaterThanOrEqual(0.5);
    expect(ENGINE_CONFIG.thetaDup).toBeLessThanOrEqual(0.95);
  });
});

/** The baseline configuration is the reference of the comparison: it must never change. */
describe('BASELINE_CONFIG', () => {
  it('has the values of the pre-tuning run', () => {
    expect(BASELINE_CONFIG).toEqual({
      thetaScope: 0.5,
      thetaExclude: 1,
      thetaDup: 0.75,
      topK: 5,
      exclusionDepth: 20,
      hoursPerModule: 1.5,
      baseHours: { FEATURE: 6, BUG: 2, UI_UX: 4, CONTENT: 2, TECHNICAL: 5 },
    });
  });
});

describe('configForRun', () => {
  it('uses the baseline configuration for the baseline run', () => {
    expect(configForRun('baseline')).toBe(BASELINE_CONFIG);
  });

  it('uses the engine configuration for every other run', () => {
    expect(configForRun('tuned')).toBe(ENGINE_CONFIG);
    expect(configForRun('latest')).toBe(ENGINE_CONFIG);
  });
});