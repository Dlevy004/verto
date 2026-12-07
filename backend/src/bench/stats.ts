/**
 * Returns the p-th percentile (0 to 100) of the values.
 * Between two values it uses linear interpolation.
 */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (rank - lower);
}

/** Counts the ids that appear in both lists (every id is counted once). */
export function sharedIds(a: string[], b: string[]): number {
  const inA = new Set(a);
  return new Set(b.filter((id) => inA.has(id))).size;
}

/** The latency numbers of one benchmark run, in milliseconds. */
export interface LatencySummary {
  p50: number;
  p95: number;
  mean: number;
  samples: number;
}

/** Summarizes a list of latency samples. */
export function summarizeLatency(samplesMs: number[]): LatencySummary {
  const total = samplesMs.reduce((sum, value) => sum + value, 0);
  return {
    p50: percentile(samplesMs, 50),
    p95: percentile(samplesMs, 95),
    mean: samplesMs.length === 0 ? 0 : total / samplesMs.length,
    samples: samplesMs.length,
  };
}