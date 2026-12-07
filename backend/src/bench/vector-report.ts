import { mdTable } from '../eval/report';
import { BenchmarkResult, ConfigSummary, FilterMode } from './vector-bench';

/** The full benchmark report that is saved in results/vector-benchmark.json. */
export interface VectorBenchReport {
  generatedAt: string;
  git: { commit: string | null; dirty: boolean | null };
  embeddingModel: string;
  queriesFile: string;
  queriesSha256: string;
  repeats: number;
  topK: number;
  hnswPgvector: { m: number; ef_construction: number };
  result: BenchmarkResult;
}

const num = (n: number, digits = 3) => n.toFixed(digits);

/** Writes the settings of a run as short text, e.g. "ef_search=40, iterative_scan=off". */
function settingsText(config: ConfigSummary): string {
  return Object.entries(config.settings)
    .map(([key, value]) => `${key}=${value}`)
    .join(', ');
}

/** Builds the table of the runs with the given filter. */
function configTable(configs: ConfigSummary[], filter: FilterMode): string {
  return mdTable(
    ['store', 'settings', 'results (mean / min)', 'ANN recall@10 (mean / min)', 'p50 ms', 'p95 ms'],
    configs
      .filter((c) => c.filter === filter)
      .map((c) => [
        c.system,
        settingsText(c),
        `${num(c.returned.mean, 2)} / ${c.returned.min}`,
        `${num(c.annRecallAt10.mean)} / ${num(c.annRecallAt10.min)}`,
        num(c.latencyMs.p50, 2),
        num(c.latencyMs.p95, 2),
      ]),
  );
}

/** Renders the benchmark report as Markdown (for the repository and the course report). */
export function renderVectorReport(r: VectorBenchReport): string {
  const { result } = r;
  const corpus = result.corpus;
  const q = result.qdrant;

  return [
    '# Vector benchmark: pgvector vs Qdrant',
    '',
    `- Generated: ${r.generatedAt}`,
    `- Git commit: ${r.git.commit ?? 'unknown'}${r.git.dirty ? ' (the working tree had uncommitted changes)' : ''}`,
    `- Embedding model: ${r.embeddingModel} (normalized vectors, cosine distance)`,
    `- Queries: ${r.queriesFile}, SHA-256 \`${r.queriesSha256}\``,
    `- Corpus: ${corpus.rows} vectors in pgvector and in Qdrant. Checked before the timing: same ids, same project of every id, same embeddings (largest difference of a vector value: ${corpus.maxVectorDifference.toExponential(2)})`,
    `- Corpus fingerprint (SHA-256 of the ids, projects and rounded embeddings of the pgvector table): \`${corpus.digest}\``,
    `- Filter: one project, ${corpus.filteredRows.min} to ${corpus.filteredRows.max} rows = ${num(corpus.selectivityPercent, 1)}% of the corpus`,
    `- Every search asks for the top ${r.topK}; latency: ${r.repeats} timed rounds of the 20 queries after one warm-up round`,
    '',
    '## Settings',
    '',
    mdTable(
      ['', 'pgvector', 'Qdrant'],
      [
        ['version', result.pg.version, q.version],
        [
          'HNSW build',
          `m=${r.hnswPgvector.m}, ef_construction=${r.hnswPgvector.ef_construction}`,
          `m=${q.hnsw.m}, ef_construct=${q.hnsw.ef_construct}`,
        ],
        [
          'search setting',
          'hnsw.ef_search (tested: 10, 40, 100)',
          'hnsw_ef (tested: 10, 40, 100)',
        ],
        [
          'server defaults',
          `ef_search=${result.pg.defaults.efSearch}, iterative_scan=${result.pg.defaults.iterativeScan}, max_scan_tuples=${result.pg.defaults.maxScanTuples}`,
          '-',
        ],
        [
          'filter support',
          'WHERE clause, applied after the index scan; hnsw.iterative_scan tested: off, relaxed_order, strict_order',
          `payload indexes: ${q.payloadIndexes.join(', ')}`,
        ],
        [
          'index state',
          'HNSW index on a temporary table (the only index of the table)',
          `collection ${q.collection}: ${q.indexedVectors} of ${q.points} vectors indexed; indexing_threshold=${q.optimizer.indexingThreshold} KB, default_segment_number=${q.optimizer.defaultSegmentNumber}, full_scan_threshold=${q.hnsw.full_scan_threshold} KB`,
        ],
      ],
    ),
    '',
    '## Search without a filter',
    '',
    configTable(result.configs, 'none'),
    '',
    '## Search with a filter that keeps about 5% of the rows',
    '',
    configTable(result.configs, 'project'),
    '',
    '## Shared ids in the top-10 lists of the two stores',
    '',
    'Exact search (the same exact top-10 is expected in both stores):',
    '',
    mdTable(
      ['filter', 'shared ids (mean / min)'],
      result.exactOverlap.map((o) => [o.filter, `${num(o.shared.mean, 2)} / ${o.shared.min}`]),
    ),
    '',
    'Approximate search (pgvector setting against Qdrant with the same ef):',
    '',
    mdTable(
      ['filter', 'ef', 'pgvector iterative scan', 'shared ids (mean / min)'],
      result.overlaps.map((o) => [
        o.filter,
        o.ef,
        o.iterative,
        `${num(o.shared.mean, 2)} / ${o.shared.min}`,
      ]),
    ),
    '',
    '## pgvector plan of the filtered approximate search',
    '',
    '```',
    result.plan,
    '```',
    '',
    '## Notes',
    '',
    '- The pgvector runs use a temporary copy of the vectors with only the HNSW index, so the planner cannot choose the B-tree index on project_id and return exact results.',
    '- The Qdrant runs use a benchmark copy of the collection with the same HNSW parameters and a low `indexing_threshold` and `full_scan_threshold`. The application collection holds only about 840 KB of vectors, which is below the default indexing threshold of Qdrant: it would answer from a plain scan, and `hnsw_ef` would have no effect. The index state above shows that the graph was built for the benchmark collection.',
    '- The payload indexes of the benchmark collection were created before the vectors were uploaded, so the graph can use them for filtered searches. Qdrant does not report which search path a query used.',
    '- Recall is the share of the exact top-10 of the same store that the approximate search found.',
    '- Latency is measured in the Node.js process: it includes the network round trip and the parsing of the answer, not only the search.',
    '',
  ].join('\n');
}