import { DecisionConfig } from './decide';

/**
 * The thresholds of the first evaluation run (results/baseline.json), before any tuning.
 * thetaExclude = 1 switches the new exclusion signal off, so the rules behave exactly as in
 * the baseline. Do not change this object: it proves that refactoring kept the baseline intact.
 */
export const BASELINE_CONFIG: DecisionConfig = {
  thetaScope: 0.5,
  thetaExclude: 1,
  thetaDup: 0.75,
  topK: 5,
  exclusionDepth: 20,
  hoursPerModule: 1.5,
  baseHours: { FEATURE: 6, BUG: 2, UI_UX: 4, CONTENT: 2, TECHNICAL: 5 },
};

/**
 * The configuration the engine runs with: the baseline plus the thresholds of the tuning run
 * (results/tuning.json). The frozen tests were not changed for it.
 */
export const ENGINE_CONFIG: DecisionConfig = {
  ...BASELINE_CONFIG,
  thetaScope: 0.37,
  thetaExclude: 0.47,
  thetaDup: 0.75,
};

/**
 * Chooses the configuration of an evaluation run. The run called "baseline" is the
 * pre-tuning reference, so it must always use BASELINE_CONFIG; every other run uses ENGINE_CONFIG.
 */
export function configForRun(name: string): DecisionConfig {
  return name === 'baseline' ? BASELINE_CONFIG : ENGINE_CONFIG;
}