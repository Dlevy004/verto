/** A stored vector counts as up to date when its similarity to the embedding of the current text is at least this value. */
export const UP_TO_DATE_SIMILARITY = 0.999;

/** Calculates the cosine similarity of two vectors (the vectors do not have to be normalized). */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new Error('The vectors have different sizes');
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * The staleness rule of the copies: a copy is stale when its source record changed after the
 * copy was refreshed (source.updated_at > copy.refreshed_at). A copy without a refresh time counts as stale.
 */
export function changedAfterRefresh(sourceUpdatedAt: Date, copyRefreshedAt: Date | null): boolean {
  return copyRefreshedAt === null || sourceUpdatedAt.getTime() > copyRefreshedAt.getTime();
}

/** Compares two lists of names as sets (the order does not matter). */
export function sameNames(a: string[], b: string[]): boolean {
  const left = [...new Set(a)].sort();
  const right = [...new Set(b)].sort();
  return left.length === right.length && left.every((name, i) => name === right[i]);
}

/**
 * True when a decision was made before the source record changed: it cannot describe the change.
 * Equal times count as fresh (an approval saves the decision and the change in one transaction).
 */
export function decisionPredatesSource(decidedAt: Date, sourceUpdatedAt: Date): boolean {
  return decidedAt.getTime() < sourceUpdatedAt.getTime();
}