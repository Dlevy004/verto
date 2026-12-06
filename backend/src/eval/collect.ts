import { EngineDeps, CollectedSignals, RequestInput, collectSignals } from '../engine/signals';
import { moduleId, projectRef } from './fixture-refs';
import { DecisionCase } from './frozen';

/** Budget for scenarios without an explicit one: large enough to never limit a request. */
export const PLENTY_OF_HOURS = 100;

/** A decision test case together with the signals collected for it. */
export interface CollectedCase extends CollectedSignals {
  testCase: DecisionCase;
}

/** Turns a test case into the input of the engine (project and module ids come from the seed). */
export function buildRequestInput(testCase: DecisionCase): RequestInput {
  const ref = projectRef(testCase.project);
  return {
    projectId: ref.id,
    type: testCase.type,
    title: testCase.title,
    body: testCase.body,
    moduleIds: testCase.modules.map((name) => moduleId(ref, name)),
    createdAt: new Date(),
    regressionOfDelivered: testCase.regressionOfDelivered === true,
    remainingHoursOverride: testCase.remainingHours ?? PLENTY_OF_HOURS,
  };
}

/**
 * Collects the signals of every test case from the five stores. This is the slow part of
 * an evaluation; the rules can be applied to the result as often as needed.
 */
export async function collectCaseSignals(
  deps: EngineDeps,
  cases: DecisionCase[],
): Promise<CollectedCase[]> {
  const collected: CollectedCase[] = [];
  for (const testCase of cases) {
    const { signals, detail } = await collectSignals(deps, buildRequestInput(testCase));
    collected.push({ testCase, signals, detail });
  }
  return collected;
}