export const mean = (values: number[]): number =>
  values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;

/** Share of the relevant items that appear in the top k of the ranking. */
export function recallAtK<T>(relevant: T[], ranked: T[], k: number): number {
  if (relevant.length === 0) return 0;
  const top = new Set(ranked.slice(0, k));
  return relevant.filter((item) => top.has(item)).length / relevant.length;
}

/** 1 / rank of the first relevant item; 0 when none of them is in the ranking. */
export function reciprocalRank<T>(relevant: T[], ranked: T[]): number {
  const wanted = new Set(relevant);
  const index = ranked.findIndex((item) => wanted.has(item));
  return index === -1 ? 0 : 1 / (index + 1);
}

export interface ScoredPair {
  id: string;
  sim: number;
  duplicate: boolean;
}

export interface ThresholdResult {
  threshold: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
  f1: number;
}

/**
 * A pair is predicted to be a duplicate when its similarity is >= the threshold.
 * Convention: precision, recall and F1 are 0 when their denominator is 0.
 */
export function evaluateThreshold(pairs: ScoredPair[], threshold: number): ThresholdResult {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (const pair of pairs) {
    const predicted = pair.sim >= threshold;
    if (predicted && pair.duplicate) tp++;
    else if (predicted) fp++;
    else if (pair.duplicate) fn++;
    else tn++;
  }
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { threshold, tp, fp, fn, tn, precision, recall, f1 };
}

export function sweepThresholds(
  pairs: ScoredPair[],
  from = 0.5,
  to = 0.95,
  step = 0.05,
): ThresholdResult[] {
  const count = Math.round((to - from) / step);
  return Array.from({ length: count + 1 }, (_, i) =>
    evaluateThreshold(pairs, Math.round((from + i * step) * 100) / 100),
  );
}

export function confusionMatrix<L extends string>(
  labels: readonly L[],
  items: { expected: L; actual: L }[],
): Record<L, Record<L, number>> {
  const matrix = {} as Record<L, Record<L, number>>;
  for (const expected of labels) {
    matrix[expected] = {} as Record<L, number>;
    for (const actual of labels) matrix[expected][actual] = 0;
  }
  for (const item of items) matrix[item.expected][item.actual]++;
  return matrix;
}