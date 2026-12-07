import { createHash } from 'node:crypto';
import { QdrantClient } from '@qdrant/js-client-rest';
import { PoolClient } from 'pg';

/**
 * The largest allowed difference of one vector value between the two stores.
 * Qdrant normalizes cosine vectors when it stores them, so the values can differ in the last
 * digits. A real difference (an old embedding of an edited text) is far above this limit.
 */
export const VECTOR_TOLERANCE = 1e-4;

/** One vector of the corpus with its id and its project. */
export interface CorpusRow {
  id: string;
  projectId: string;
  vector: number[];
}

/** The outcome of a successful corpus comparison. */
export interface CorpusComparison {
  rows: number;
  maxDifference: number; // the largest difference of one vector value
  digest: string; // fingerprint of the pgvector corpus
}

/** The largest absolute difference between two vectors of the same length. */
function maxAbsDifference(a: number[], b: number[]): number {
  return a.reduce((max, value, i) => Math.max(max, Math.abs(value - b[i])), 0);
}

/**
 * Calculates a fingerprint (SHA-256) of ids, projects and embeddings.
 * The values are rounded to six decimals, so the digest is stable for the same data.
 */
export function corpusDigest(rows: CorpusRow[]): string {
  const lines = [...rows]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((r) => `${r.id}|${r.projectId}|${r.vector.map((v) => v.toFixed(6)).join(',')}`);
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

/**
 * Checks that the two stores hold the same corpus: the same ids, the same project of every id
 * and the same embedding (within the tolerance). Matching counts alone are not enough: an
 * edited passage whose new embedding did not reach Qdrant keeps its id and its count.
 */
export function compareCorpora(
  pg: CorpusRow[],
  qdrant: CorpusRow[],
  tolerance: number = VECTOR_TOLERANCE,
): CorpusComparison {
  if (pg.length !== qdrant.length) {
    throw new Error(
      `The stores hold a different number of vectors: pgvector has ${pg.length}, Qdrant has ${qdrant.length}. Run \`pnpm embed\`.`,
    );
  }

  const qdrantById = new Map(qdrant.map((r) => [r.id, r]));
  if (qdrantById.size !== qdrant.length) {
    throw new Error('Qdrant returned the same text id more than once');
  }

  const missing = pg.filter((r) => !qdrantById.has(r.id)).map((r) => r.id);
  if (missing.length > 0) {
    throw new Error(
      `Qdrant has no point for ${missing.length} ids, for example: ${missing.slice(0, 3).join(', ')}. Run \`pnpm embed\`.`,
    );
  }

  let maxDifference = 0;
  for (const row of pg) {
    const other = qdrantById.get(row.id) as CorpusRow;
    if (other.projectId !== row.projectId) {
      throw new Error(`${row.id} belongs to a different project in the two stores`);
    }
    if (other.vector.length !== row.vector.length) {
      throw new Error(`${row.id} has vectors of different sizes in the two stores`);
    }
    const difference = maxAbsDifference(row.vector, other.vector);
    if (difference > tolerance) {
      throw new Error(
        `The embedding of ${row.id} is different in the two stores (largest difference ${difference.toExponential(2)}). Run \`pnpm embed\`.`,
      );
    }
    maxDifference = Math.max(maxDifference, difference);
  }

  return { rows: pg.length, maxDifference, digest: corpusDigest(pg) };
}

/**
 * Stops when a store has too few exact results for a query. A missing exact baseline would
 * look like a poor ANN recall in the report, but it means that the data is missing.
 */
export function assertExactCandidates(
  store: string,
  queryIds: string[],
  exact: Map<string, string[]>,
  minimum: number,
): void {
  for (const id of queryIds) {
    const found = exact.get(id)?.length ?? 0;
    if (found < minimum) {
      throw new Error(
        `The exact search of ${store} returned ${found} results for query ${id}, but at least ${minimum} are needed. Does the project of the query have vectors?`,
      );
    }
  }
}

/** Reads the whole vector corpus from the pgvector table of the application. */
export async function loadPgCorpus(client: PoolClient): Promise<CorpusRow[]> {
  const result = await client.query<{ id: string; project_id: string; embedding: string }>(
    'SELECT id, project_id, embedding::text AS embedding FROM doc_embedding ORDER BY id',
  );
  return result.rows.map((row) => ({
    id: row.id,
    projectId: row.project_id,
    vector: JSON.parse(row.embedding) as number[], // pgvector prints a vector as "[1,2,3]"
  }));
}

/** Reads the whole vector corpus of a Qdrant collection (ids, projects and vectors). */
export async function loadQdrantCorpus(
  qdrant: QdrantClient,
  collection: string,
): Promise<CorpusRow[]> {
  const rows: CorpusRow[] = [];
  let offset: string | number | null | undefined = undefined;

  do {
    const page = await qdrant.scroll(collection, {
      limit: 256,
      offset: offset ?? undefined,
      with_payload: true,
      with_vector: true,
    });
    for (const point of page.points) {
      const payload = point.payload as { text_id: string; project_id: string };
      rows.push({
        id: payload.text_id,
        projectId: payload.project_id,
        vector: point.vector as number[],
      });
    }
    offset = page.next_page_offset as string | number | null | undefined;
  } while (offset !== null && offset !== undefined);

  return rows;
}

/** Compares the pgvector corpus with a Qdrant collection and stops when they differ. */
export async function verifyCorpus(
  client: PoolClient,
  qdrant: QdrantClient,
  collection: string,
): Promise<CorpusComparison> {
  const [pg, qd] = await Promise.all([loadPgCorpus(client), loadQdrantCorpus(qdrant, collection)]);
  return compareCorpora(pg, qd);
}