import { QdrantClient } from '@qdrant/js-client-rest';
import { Pool, PoolClient } from 'pg';
import { mean, recallAtK } from '../eval/metrics';
import { HNSW, QDRANT_COLLECTION } from '../vectors/vector-sync';
import { CorpusComparison, assertExactCandidates, verifyCorpus } from './corpus-check';
import {
  BENCH_COLLECTION,
  createQdrantBenchCollection,
  dropQdrantBenchCollection,
} from './qdrant-bench-collection';
import { LatencySummary, sharedIds, summarizeLatency } from './stats';

/** How many results every search asks for. */
export const TOP_K = 10;

/** The candidate list sizes that are tested (hnsw.ef_search in pgvector, hnsw_ef in Qdrant). */
export const EF_VALUES = [10, 40, 100];

/** The iterative scan modes of pgvector (the setting hnsw.iterative_scan). */
export type IterativeScan = 'off' | 'relaxed_order' | 'strict_order';

/** A search runs on the whole corpus ('none') or only on the rows of one project ('project'). */
export type FilterMode = 'none' | 'project';

/** The pgvector settings of one run. */
export interface PgSettings {
  ef: number;
  iterative: IterativeScan;
}

/** pgvector runs without a filter: the iterative scan has no effect there, so it stays off. */
const PG_UNFILTERED: PgSettings[] = EF_VALUES.map((ef): PgSettings => ({ ef, iterative: 'off' }));

/** pgvector runs with the project filter, including both iterative scan modes. */
const PG_FILTERED: PgSettings[] = [
  ...EF_VALUES.map((ef): PgSettings => ({ ef, iterative: 'off' })),
  { ef: 40, iterative: 'relaxed_order' },
  { ef: 40, iterative: 'strict_order' },
];

/** One benchmark query: its vector and the project that is used for the filtered runs. */
export interface BenchQuery {
  id: string;
  vector: number[];
  projectId: string;
}

/** The result ids per query id. */
type IdLists = Map<string, string[]>;

/** The result lists and the latencies of one benchmark run. */
interface Measured {
  ids: IdLists;
  latenciesMs: number[];
}

/** The mean and the smallest value of a list of numbers. */
export interface MeanMin {
  mean: number;
  min: number;
}

/** The numbers of one benchmark configuration. */
export interface ConfigSummary {
  system: 'pgvector' | 'qdrant';
  filter: FilterMode;
  settings: Record<string, string | number>;
  returned: MeanMin; // how many results came back (the request asked for TOP_K)
  annRecallAt10: MeanMin; // shared ids with the own exact top-10, divided by 10
  latencyMs: LatencySummary;
}

/** How many ids the top-10 lists of pgvector and Qdrant have in common. */
export interface Overlap {
  filter: FilterMode;
  ef: number;
  iterative: IterativeScan;
  shared: MeanMin;
}

/** The size of the corpus, the filtered part of it and the proof that both stores match. */
export interface CorpusInfo {
  rows: number;
  filteredRows: { min: number; max: number };
  selectivityPercent: number;
  digest: string; // fingerprint of ids, projects and embeddings
  maxVectorDifference: number; // largest difference of a vector value between the stores
}

/** What is known about the pgvector installation. */
export interface PgInfo {
  version: string;
  defaults: { efSearch: string; iterativeScan: string; maxScanTuples: string };
}

/** What is known about the Qdrant installation and the benchmark collection. */
export interface QdrantInfo {
  version: string;
  collection: string;
  hnsw: { m: number; ef_construct: number; full_scan_threshold: number };
  optimizer: { indexingThreshold: number; defaultSegmentNumber: number };
  points: number;
  indexedVectors: number;
  payloadIndexes: string[];
}

/** Everything the benchmark measured. */
export interface BenchmarkResult {
  corpus: CorpusInfo;
  pg: PgInfo;
  qdrant: QdrantInfo;
  plan: string;
  exactOverlap: { filter: FilterMode; shared: MeanMin }[];
  overlaps: Overlap[];
  configs: ConfigSummary[];
}

/** The input of the benchmark. */
export interface BenchmarkInput {
  pool: Pool;
  qdrant: QdrantClient;
  qdrantUrl: string;
  queries: BenchQuery[];
  repeats: number;
}

/** Writes a vector in the text format that pgvector accepts. */
const toVector = (v: number[]): string => `[${v.join(',')}]`;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Calculates the mean and the smallest value of a list. */
function meanMin(values: number[]): MeanMin {
  return { mean: mean(values), min: values.length === 0 ? 0 : Math.min(...values) };
}

/**
 * Creates a temporary copy of the vectors that has only the HNSW index (same parameters as
 * doc_embedding). The production table also has a B-tree index on project_id, which the
 * planner would use for filtered searches: the results would be exact and the benchmark
 * would not measure the HNSW index. The drop is limited to the temporary schema, so it can
 * never remove a persistent table with the same name.
 */
async function createPgBenchTable(client: PoolClient): Promise<void> {
  await client.query('DROP TABLE IF EXISTS pg_temp.bench_embedding');
  await client.query(
    'CREATE TEMP TABLE bench_embedding AS SELECT id, project_id, embedding FROM doc_embedding',
  );
  await client.query(
    `CREATE INDEX bench_embedding_hnsw ON bench_embedding
       USING hnsw (embedding vector_cosine_ops)
       WITH (m = ${HNSW.m}, ef_construction = ${HNSW.ef_construction})`,
  );
  await client.query('ANALYZE bench_embedding');
}

/**
 * Chooses how PostgreSQL answers the searches: 'ann' forces the HNSW index scan,
 * 'exact' forces a full scan with sorting (the exact nearest neighbours).
 */
async function setPlannerMode(client: PoolClient, mode: 'ann' | 'exact'): Promise<void> {
  const exact = mode === 'exact';
  await client.query(
    `SELECT set_config('enable_seqscan', $1, false),
            set_config('enable_indexscan', $2, false),
            set_config('enable_bitmapscan', 'off', false)`,
    [exact ? 'on' : 'off', exact ? 'off' : 'on'],
  );
}

/** Sets the pgvector search settings for the current session. */
async function applyPgSettings(client: PoolClient, settings: PgSettings): Promise<void> {
  await client.query(
    `SELECT set_config('hnsw.ef_search', $1, false), set_config('hnsw.iterative_scan', $2, false)`,
    [String(settings.ef), settings.iterative],
  );
}

/** Reads the version and the default search settings of pgvector. */
async function describePg(client: PoolClient): Promise<PgInfo> {
  const version = await client.query<{ extversion: string }>(
    "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
  );
  const defaults = await client.query<{ ef: string | null; it: string | null; max: string | null }>(
    `SELECT current_setting('hnsw.ef_search', true) AS ef,
            current_setting('hnsw.iterative_scan', true) AS it,
            current_setting('hnsw.max_scan_tuples', true) AS max`,
  );
  const row = defaults.rows[0];
  return {
    version: version.rows[0]?.extversion ?? 'unknown',
    defaults: {
      efSearch: row.ef ?? 'unknown',
      iterativeScan: row.it ?? 'unknown',
      maxScanTuples: row.max ?? 'unknown',
    },
  };
}

/**
 * Reads the version, the index parameters and the index state of a Qdrant collection.
 * The index state shows whether Qdrant really built the HNSW graph.
 */
export async function describeQdrant(
  qdrant: QdrantClient,
  url: string,
  collection: string,
): Promise<QdrantInfo> {
  const root = (await (await fetch(`${url}/`)).json()) as { version: string };
  const info = await qdrant.getCollection(collection);
  const hnsw = info.config.hnsw_config;
  const optimizer = info.config.optimizer_config;
  return {
    version: root.version,
    collection,
    hnsw: {
      m: Number(hnsw.m),
      ef_construct: Number(hnsw.ef_construct),
      full_scan_threshold: Number(hnsw.full_scan_threshold),
    },
    optimizer: {
      indexingThreshold: Number(optimizer.indexing_threshold ?? 0),
      defaultSegmentNumber: Number(optimizer.default_segment_number ?? 0),
    },
    points: info.points_count ?? 0,
    indexedVectors: info.indexed_vectors_count ?? 0,
    payloadIndexes: Object.keys(info.payload_schema ?? {}).sort(),
  };
}

/** Searches the nearest vectors in pgvector, on the whole table or in one project. */
async function pgSearch(
  client: PoolClient,
  vector: number[],
  projectId: string | null,
): Promise<string[]> {
  const result =
    projectId === null
      ? await client.query<{ id: string }>(
          'SELECT id FROM bench_embedding ORDER BY embedding <=> $1::vector LIMIT $2',
          [toVector(vector), TOP_K],
        )
      : await client.query<{ id: string }>(
          `SELECT id FROM bench_embedding WHERE project_id = $2
           ORDER BY embedding <=> $1::vector LIMIT $3`,
          [toVector(vector), projectId, TOP_K],
        );
  return result.rows.map((row) => row.id);
}

/** Searches the nearest vectors in the Qdrant benchmark collection: approximate or exact. */
async function qdrantSearch(
  qdrant: QdrantClient,
  vector: number[],
  projectId: string | null,
  search: { exact: true } | { exact: false; ef: number },
): Promise<string[]> {
  const result = await qdrant.query(BENCH_COLLECTION, {
    query: vector,
    limit: TOP_K,
    with_payload: true,
    ...(projectId === null
      ? {}
      : { filter: { must: [{ key: 'project_id', match: { value: projectId } }] } }),
    params: search.exact ? { exact: true } : { exact: false, hnsw_ef: search.ef },
  });
  return result.points.map((point) => (point.payload as { text_id: string }).text_id);
}

/** Runs a search for every query once and keeps the result lists (no timing). */
async function collect(
  queries: BenchQuery[],
  search: (q: BenchQuery) => Promise<string[]>,
): Promise<IdLists> {
  const ids: IdLists = new Map();
  for (const q of queries) ids.set(q.id, await search(q));
  return ids;
}

/**
 * Runs every query once as a warm-up, then `repeats` times with timing.
 * The latency is measured in this process, so it includes the network round trip.
 */
async function measure(
  queries: BenchQuery[],
  search: (q: BenchQuery) => Promise<string[]>,
  repeats: number,
): Promise<Measured> {
  const ids: IdLists = new Map();
  for (const q of queries) await search(q);

  const latenciesMs: number[] = [];
  for (let round = 0; round < repeats; round++) {
    for (const q of queries) {
      const start = performance.now();
      const result = await search(q);
      latenciesMs.push(performance.now() - start);
      ids.set(q.id, result);
    }
  }
  return { ids, latenciesMs };
}

/** Turns the raw lists of one run into the numbers of the report. */
function summarize(
  system: 'pgvector' | 'qdrant',
  filter: FilterMode,
  settings: Record<string, string | number>,
  measured: Measured,
  exact: IdLists,
  queries: BenchQuery[],
): ConfigSummary {
  const idsOf = (q: BenchQuery) => measured.ids.get(q.id) ?? [];
  const exactOf = (q: BenchQuery) => exact.get(q.id) ?? [];
  return {
    system,
    filter,
    settings,
    returned: meanMin(queries.map((q) => idsOf(q).length)),
    annRecallAt10: meanMin(queries.map((q) => recallAtK(exactOf(q), idsOf(q), TOP_K))),
    latencyMs: summarizeLatency(measured.latenciesMs),
  };
}

/** Counts the ids that the two result sets have in common, per query. */
function overlapOf(queries: BenchQuery[], a: IdLists, b: IdLists): MeanMin {
  return meanMin(queries.map((q) => sharedIds(a.get(q.id) ?? [], b.get(q.id) ?? [])));
}

/** Counts the rows of the projects that the filtered runs use, and adds the corpus proof. */
async function describeCorpus(
  client: PoolClient,
  queries: BenchQuery[],
  verified: CorpusComparison,
): Promise<CorpusInfo> {
  const perProject = await client.query<{ project_id: string; n: number }>(
    'SELECT project_id, count(*)::int AS n FROM bench_embedding GROUP BY project_id',
  );
  const counts = new Map(perProject.rows.map((row) => [row.project_id, row.n]));
  const filtered = queries.map((q) => counts.get(q.projectId) ?? 0);

  return {
    rows: verified.rows,
    filteredRows: { min: Math.min(...filtered), max: Math.max(...filtered) },
    selectivityPercent: (mean(filtered) / verified.rows) * 100,
    digest: verified.digest,
    maxVectorDifference: verified.maxDifference,
  };
}

/**
 * Shows how PostgreSQL runs the filtered approximate search. Throws when the HNSW index is
 * not used, because then the benchmark would measure something else.
 */
async function explainFilteredSearch(client: PoolClient, query: BenchQuery): Promise<string> {
  if (!UUID_PATTERN.test(query.projectId)) throw new Error('Unexpected project id format');
  await setPlannerMode(client, 'ann');

  const plan = await client.query<{ 'QUERY PLAN': string }>(
    `EXPLAIN (COSTS OFF)
     SELECT id FROM bench_embedding WHERE project_id = '${query.projectId}'
     ORDER BY embedding <=> '${toVector(query.vector)}'::vector LIMIT ${TOP_K}`,
  );
  const text = plan.rows.map((row) => row['QUERY PLAN']).join('\n');
  if (!text.includes('bench_embedding_hnsw')) {
    throw new Error(`The planner did not use the HNSW index. The plan was:\n${text}`);
  }
  return text.replace(/'\[[^']*\]'::vector/g, "'[...]'::vector"); // the vector literal is very long
}

/**
 * Runs the whole benchmark: unfiltered and filtered searches, in pgvector and in Qdrant,
 * each compared with the exact result of the same store.
 */
export async function runVectorBenchmark(input: BenchmarkInput): Promise<BenchmarkResult> {
  const { pool, qdrant, qdrantUrl, queries, repeats } = input;
  const client = await pool.connect();
  let benchCollectionStarted = false;

  try {
    await createPgBenchTable(client);
    const pg = await describePg(client);

    // 1) The application stores must hold the same corpus: ids, projects and embeddings.
    const verified = await verifyCorpus(client, qdrant, QDRANT_COLLECTION);

    // 2) Qdrant answers from a benchmark copy with a built HNSW graph (see qdrant-bench-collection.ts).
    benchCollectionStarted = true;
    await createQdrantBenchCollection(qdrant);
    await verifyCorpus(client, qdrant, BENCH_COLLECTION); // the copy must match as well
    const qdrantInfo = await describeQdrant(qdrant, qdrantUrl, BENCH_COLLECTION);
    if (qdrantInfo.indexedVectors === 0) {
      throw new Error('Qdrant has not indexed any vector: the "ANN" rows would be plain scans');
    }

    const corpus = await describeCorpus(client, queries, verified);
    const plan = await explainFilteredSearch(client, queries[0]);
    const queryIds = queries.map((q) => q.id);

    const configs: ConfigSummary[] = [];
    const overlaps: Overlap[] = [];
    const exactOverlap: BenchmarkResult['exactOverlap'] = [];

    for (const filter of ['none', 'project'] as FilterMode[]) {
      const projectOf = (q: BenchQuery) => (filter === 'project' ? q.projectId : null);

      // exact results of both stores (these do not depend on the ef value)
      await setPlannerMode(client, 'exact');
      const pgExact = await collect(queries, (q) => pgSearch(client, q.vector, projectOf(q)));
      const qdrantExact = await collect(queries, (q) =>
        qdrantSearch(qdrant, q.vector, projectOf(q), { exact: true }),
      );
      // A missing exact baseline would look like a poor recall: stop before any ANN row.
      assertExactCandidates('pgvector', queryIds, pgExact, TOP_K);
      assertExactCandidates('Qdrant', queryIds, qdrantExact, TOP_K);
      exactOverlap.push({ filter, shared: overlapOf(queries, pgExact, qdrantExact) });

      // Qdrant: approximate search for every hnsw_ef value
      const qdrantRuns = new Map<number, Measured>();
      for (const ef of EF_VALUES) {
        const measured = await measure(
          queries,
          (q) => qdrantSearch(qdrant, q.vector, projectOf(q), { exact: false, ef }),
          repeats,
        );
        qdrantRuns.set(ef, measured);
        configs.push(summarize('qdrant', filter, { hnsw_ef: ef }, measured, qdrantExact, queries));
      }

      // pgvector: approximate search for every setting
      await setPlannerMode(client, 'ann');
      for (const settings of filter === 'none' ? PG_UNFILTERED : PG_FILTERED) {
        await applyPgSettings(client, settings);
        const measured = await measure(
          queries,
          (q) => pgSearch(client, q.vector, projectOf(q)),
          repeats,
        );
        configs.push(
          summarize(
            'pgvector',
            filter,
            { ef_search: settings.ef, iterative_scan: settings.iterative },
            measured,
            pgExact,
            queries,
          ),
        );
        overlaps.push({
          filter,
          ef: settings.ef,
          iterative: settings.iterative,
          shared: overlapOf(queries, measured.ids, (qdrantRuns.get(settings.ef) as Measured).ids),
        });
      }
    }

    return { corpus, pg, qdrant: qdrantInfo, plan, exactOverlap, overlaps, configs };
  } finally {
    await client.query('DROP TABLE IF EXISTS pg_temp.bench_embedding').catch(() => undefined);
    if (benchCollectionStarted) await dropQdrantBenchCollection(qdrant);
    client.release();
  }
}