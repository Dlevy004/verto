import { QdrantClient } from '@qdrant/js-client-rest';
import { EMBEDDING_DIM } from '../embeddings/embedder';
import { HNSW, QDRANT_COLLECTION } from '../vectors/vector-sync';

/** Name of the Qdrant collection that only the benchmark uses. */
export const BENCH_COLLECTION = 'bench_doc_embedding';

/**
 * Index settings for the benchmark collection, in the order they are tried. Qdrant builds an
 * HNSW graph only for a segment above `indexing_threshold`, and it scans the points of a
 * filter without the graph below `full_scan_threshold` (both in KB). The corpus has about 840 KB
 * and a project filter matches about 40 KB, so the defaults (20 000 and 10 000 KB) would give a
 * plain scan in both cases. Qdrant validates these values, so the first accepted pair is used;
 * the report records the values that are really set.
 */
const INDEX_SETTINGS = [
  { indexingThresholdKb: 10, fullScanThresholdKb: 1 },
  { indexingThresholdKb: 10, fullScanThresholdKb: 10 },
  { indexingThresholdKb: 100, fullScanThresholdKb: 10 },
  { indexingThresholdKb: 500, fullScanThresholdKb: 10 },
];

/** Waits for a number of milliseconds. */
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The index state of a collection. */
export interface IndexState {
  points: number;
  indexed: number;
}

/**
 * Waits until Qdrant has indexed all vectors of the collection. Stops with an error when this
 * does not happen in time, because the search would then partly be a plain scan.
 */
export async function waitForIndex(
  qdrant: QdrantClient,
  collection: string,
  timeoutMs = 60_000,
): Promise<IndexState> {
  const deadline = Date.now() + timeoutMs;
  let state: IndexState = { points: 0, indexed: 0 };

  while (Date.now() <= deadline) {
    const info = await qdrant.getCollection(collection);
    state = { points: info.points_count ?? 0, indexed: info.indexed_vectors_count ?? 0 };
    if (state.points > 0 && state.indexed >= state.points) return state;
    await sleep(500);
  }
  throw new Error(
    `Qdrant did not index the benchmark collection in time: ${state.indexed} of ${state.points} vectors are indexed`,
  );
}

/** Copies all points (ids, payloads and vectors) from one collection to another. */
async function copyPoints(qdrant: QdrantClient, from: string, to: string): Promise<number> {
  let copied = 0;
  let offset: string | number | null | undefined = undefined;

  do {
    const page = await qdrant.scroll(from, {
      limit: 128,
      offset: offset ?? undefined,
      with_payload: true,
      with_vector: true,
    });
    if (page.points.length > 0) {
      await qdrant.upsert(to, {
        wait: true,
        points: page.points.map((p) => ({
          id: p.id,
          vector: p.vector as number[],
          payload: p.payload ?? {},
        })),
      });
      copied += page.points.length;
    }
    offset = page.next_page_offset as string | number | null | undefined;
  } while (offset !== null && offset !== undefined);

  return copied;
}

/**
 * Creates the benchmark collection: a copy of the application collection with the same HNSW
 * parameters, but with settings that make Qdrant build the graph for this small corpus.
 * The payload indexes are created before the points are uploaded, so the graph can use them
 * for filtered searches. The application collection is not changed.
 */
export async function createQdrantBenchCollection(qdrant: QdrantClient): Promise<IndexState> {
  await qdrant.deleteCollection(BENCH_COLLECTION).catch(() => undefined); // left over from a failed run

  let created = false;
  let lastError: unknown;
  for (const settings of INDEX_SETTINGS) {
    try {
      await qdrant.createCollection(BENCH_COLLECTION, {
        vectors: { size: EMBEDDING_DIM, distance: 'Cosine' },
        hnsw_config: {
          m: HNSW.m,
          ef_construct: HNSW.ef_construction,
          full_scan_threshold: settings.fullScanThresholdKb,
        },
        optimizers_config: {
          default_segment_number: 1, // one segment: the whole corpus is above the threshold
          indexing_threshold: settings.indexingThresholdKb,
        },
      });
      created = true;
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!created) {
    throw new Error(
      `Qdrant rejected every index setting of the benchmark collection: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
    );
  }

  for (const field of ['project_id', 'doc_type', 'category']) {
    await qdrant.createPayloadIndex(BENCH_COLLECTION, {
      field_name: field,
      field_schema: 'keyword',
      wait: true,
    });
  }

  await copyPoints(qdrant, QDRANT_COLLECTION, BENCH_COLLECTION);
  return waitForIndex(qdrant, BENCH_COLLECTION);
}

/** Deletes the benchmark collection (it is only a temporary copy). */
export async function dropQdrantBenchCollection(qdrant: QdrantClient): Promise<void> {
  await qdrant.deleteCollection(BENCH_COLLECTION).catch(() => undefined);
}