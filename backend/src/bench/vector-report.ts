import { mdTable } from '../eval/report';
import { BenchmarkResult, ConfigSummary, FilterMode, QdrantInfo } from './vector-bench';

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
  qdrant: QdrantInfo;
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

  return [
    '# Vector benchmark: pgvector vs Qdrant',
    '',
    `- Generated: ${r.generatedAt}`,
    `- Git commit: ${r.git.commit ?? 'unknown'}${r.git.dirty ? ' (the working tree had uncommitted changes)' : ''}`,
    `- Embedding model: ${r.embeddingModel} (normalized vectors, cosine distance)`,
    `- Queries: ${r.queriesFile}, SHA-256 \`${r.queriesSha256}\``,
    `- Corpus: ${corpus.rows} rows in pgvector, ${corpus.qdrantPoints} points in Qdrant, same text ids in both`,
    `- Filter: one project, ${corpus.filteredRows.min} to ${corpus.filteredRows.max} rows = ${num(corpus.selectivityPercent, 1)}% of the corpus`,
    `- Every search asks for the top ${r.topK}; latency: ${r.repeats} timed rounds of the 20 queries after one warm-up round`,
    '',
    '## Settings',
    '',
    mdTable(
      ['', 'pgvector', 'Qdrant'],
      [
        ['version', result.pg.version, r.qdrant.version],
        [
          'HNSW build',
          `m=${r.hnswPgvector.m}, ef_construction=${r.hnswPgvector.ef_construction}`,
          `m=${r.qdrant.hnsw.m}, ef_construct=${r.qdrant.hnsw.ef_construct}`,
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
          `payload indexes: ${r.qdrant.payloadIndexes.join(', ')}`,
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
      result.exactOverlap.map((o) => [
        o.filter,
        `${num(o.shared.mean, 2)} / ${o.shared.min}`,
      ]),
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
    '- Recall is the share of the exact top-10 of the same store that the approximate search found.',
    '- Latency is measured in the Node.js process: it includes the network round trip and the parsing of the answer, not only the search.',
    '',
  ].join('\n');
}