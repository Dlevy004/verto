import { DecisionConfig, decide } from '../engine/decide';
import type { CollectedCase } from './collect';
import { ScoredPair, ThresholdResult, mean, sweepThresholds } from './metrics';

/** The value of thetaExclude that switches the exclusion signal off. */
export const EXCLUSION_OFF = 1;

/** The two thresholds that are searched on the decision cases. */
export interface Candidate {
  thetaScope: number;
  thetaExclude: number;
}

/** Builds a list of numbers from `from` to `to`, rounded to two decimals. */
export function range(from: number, to: number, step: number): number[] {
  const count = Math.round((to - from) / step);
  return Array.from({ length: count + 1 }, (_, i) => Math.round((from + i * step) * 100) / 100);
}

/** Returns the configuration with the two searched thresholds replaced. */
function withCandidate(base: DecisionConfig, candidate: Candidate): DecisionConfig {
  return { ...base, ...candidate };
}

/** True when the engine gives the expected reason for the case with this configuration. */
export function isCorrect(item: CollectedCase, config: DecisionConfig): boolean {
  return decide(item.signals, config).reasonCodes[0] === item.testCase.expected.reason;
}

/**
 * Counts the cases with a correct reason. Every reason belongs to exactly one verdict,
 * so a correct reason is always a correct verdict as well.
 */
export function score(cases: CollectedCase[], config: DecisionConfig): number {
  return cases.filter((item) => isCorrect(item, config)).length;
}

/**
 * Chooses one candidate from the best ones: the member that is nearest to the middle of the
 * best region. A value in the middle of a plateau is safer than one at its edge.
 * If the exclusion signal can stay off, only candidates with the signal off are used.
 */
export function pickCenter(optimal: Candidate[]): Candidate {
  if (optimal.length === 0) throw new Error('There are no candidates to choose from');

  const off = optimal.filter((c) => c.thetaExclude === EXCLUSION_OFF);
  const pool = off.length > 0 ? off : optimal;

  const centerScope = mean(pool.map((c) => c.thetaScope));
  const centerExclude = mean(pool.map((c) => c.thetaExclude));
  const distance = (c: Candidate) =>
    Math.hypot(c.thetaScope - centerScope, c.thetaExclude - centerExclude);

  return pool.reduce((best, c) => (distance(c) < distance(best) ? c : best), pool[0]);
}

/**
 * Chooses the strictest scope threshold among the best candidates, then the middle of the
 * exclusion thresholds that go with it. When the data does not care about the scope threshold,
 * a stricter value is safer: it keeps the out-of-scope rule able to flag requests that are
 * clearly unrelated to the contract.
 */
export function pickStrictScope(optimal: Candidate[]): Candidate {
  if (optimal.length === 0) throw new Error('There are no candidates to choose from');
  const strictest = Math.max(...optimal.map((c) => c.thetaScope));
  return pickCenter(optimal.filter((c) => c.thetaScope === strictest));
}

/** The outcome of a grid search. */
export interface SearchResult {
  bestScore: number;
  optimal: Candidate[]; // all candidates that reach the best score
  chosen: Candidate; // the middle of the optimal region
  evaluated: number; // number of tested combinations
}

/** Tests every combination of the given thresholds and keeps the best ones. */
export function search(
  cases: CollectedCase[],
  base: DecisionConfig,
  scopes: number[],
  excludes: number[],
  pick: (optimal: Candidate[]) => Candidate = pickCenter,
): SearchResult {
  let bestScore = -1;
  let optimal: Candidate[] = [];
  let evaluated = 0;

  for (const thetaScope of scopes) {
    for (const thetaExclude of excludes) {
      const candidate = { thetaScope, thetaExclude };
      const current = score(cases, withCandidate(base, candidate));
      evaluated++;
      if (current > bestScore) {
        bestScore = current;
        optimal = [candidate];
      } else if (current === bestScore) {
        optimal.push(candidate);
      }
    }
  }
  return { bestScore, optimal, chosen: pick(optimal), evaluated };
}

/** The result of the leave-one-out estimate. */
export interface LeaveOneOutResult {
  correct: number;
  total: number;
  perCase: { id: string; ok: boolean; chosen: Candidate }[];
}

/**
 * Estimates how well the tuning works on cases it has not seen: for every case, the
 * thresholds are tuned on all the other cases, and then used on the left-out case.
 */
export function leaveOneOut(
  cases: CollectedCase[],
  base: DecisionConfig,
  scopes: number[],
  excludes: number[],
  pick: (optimal: Candidate[]) => Candidate = pickCenter,
): LeaveOneOutResult {
  const perCase = cases.map((heldOut, index) => {
    const training = cases.filter((_, i) => i !== index);
    const chosen = search(training, base, scopes, excludes, pick).chosen;
    return {
      id: heldOut.testCase.id,
      ok: isCorrect(heldOut, withCandidate(base, chosen)),
      chosen,
    };
  });
  return { correct: perCase.filter((p) => p.ok).length, total: cases.length, perCase };
}

/** How the number of correct cases changes when one threshold moves around the chosen value. */
export interface Sensitivity {
  scope: { thetaScope: number; correct: number }[];
  exclude: { thetaExclude: number; correct: number }[];
}

/** Moves each threshold by small steps (the other one stays fixed) and counts the correct cases. */
export function sensitivity(
  cases: CollectedCase[],
  base: DecisionConfig,
  chosen: Candidate,
  deltas: number[] = [-0.1, -0.05, -0.02, 0, 0.02, 0.05, 0.1],
): Sensitivity {
  const round2 = (n: number) => Math.round(n * 100) / 100;

  const scope = deltas.map((d) => {
    const thetaScope = round2(chosen.thetaScope + d);
    return { thetaScope, correct: score(cases, withCandidate(base, { ...chosen, thetaScope })) };
  });

  // Nothing to show when the exclusion signal is off.
  const exclude =
    chosen.thetaExclude === EXCLUSION_OFF
      ? []
      : deltas
          .map((d) => round2(chosen.thetaExclude + d))
          .filter((thetaExclude) => thetaExclude > 0 && thetaExclude < EXCLUSION_OFF)
          .map((thetaExclude) => ({
            thetaExclude,
            correct: score(cases, withCandidate(base, { ...chosen, thetaExclude })),
          }));

  return { scope, exclude };
}

/** The best correct count for each tested duplicate threshold, after tuning the other two. */
export interface DuplicateInteraction {
  thetaDup: number;
  bestScore: number;
  chosen: Candidate;
}

/**
 * The duplicate threshold also changes some decisions. This shows how the best result
 * depends on it, so the choice from the labelled pairs can be checked against the cases.
 */
export function dupInteraction(
  cases: CollectedCase[],
  base: DecisionConfig,
  thetaDups: number[],
  scopes: number[],
  excludes: number[],
  pick: (optimal: Candidate[]) => Candidate = pickCenter,
): DuplicateInteraction[] {
  return thetaDups.map((thetaDup) => {
    const found = search(cases, { ...base, thetaDup }, scopes, excludes, pick);
    return { thetaDup, bestScore: found.bestScore, chosen: found.chosen };
  });
}

/** The outcome of the duplicate threshold selection. */
export interface DuplicateChoice {
  chosen: ThresholdResult;
  plateau: ThresholdResult[]; // all thresholds with the best F1
  sweep: ThresholdResult[];
}

/**
 * Chooses the duplicate threshold with the best F1 on the labelled pairs.
 * When several thresholds are equally good, the one in the middle of them wins.
 */
export function pickDuplicateThreshold(pairs: ScoredPair[]): DuplicateChoice {
  const sweep = sweepThresholds(pairs, 0.5, 0.9, 0.01);
  const bestF1 = Math.max(...sweep.map((s) => s.f1));
  const plateau = sweep.filter((s) => Math.abs(s.f1 - bestF1) < 1e-9);

  const center = mean(plateau.map((s) => s.threshold));
  const chosen = plateau.reduce(
    (best, s) => (Math.abs(s.threshold - center) < Math.abs(best.threshold - center) ? s : best),
    plateau[0],
  );
  return { chosen, plateau, sweep };
}