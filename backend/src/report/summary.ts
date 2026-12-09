import { BenchmarkResult, ConfigSummary } from '../bench/vector-bench';
import { VectorBenchReport } from '../bench/vector-report';
import { TuningSummary, configDiff } from '../eval/compare';
import { mdTable, EvalReport } from '../eval/report';
import { StoreCounts, StoreVersions } from './store-info';

/** Everything the summary needs. A result file that does not exist yet is null. */
export interface SummaryInput {
  generatedAt: string;
  git: { commit: string | null; dirty: boolean | null };
  counts: StoreCounts;
  versions: StoreVersions;
  baseline: EvalReport | null;
  tuned: EvalReport | null;
  tuning: TuningSummary | null;
  vectorBench: VectorBenchReport | null;
}

const pct = (n: number, total: number) => `${n}/${total} (${((n / total) * 100).toFixed(1)}%)`;

/** The message that replaces a section when its result file does not exist yet. */
const missing = (file: string, command: string) =>
  `Missing: \`results/${file}\`. Run \`${command}\`.`;

/** True when two sets of file hashes are the same (same files, same SHA-256 values). */
export function fixturesAgree(a: Record<string, string>, b: Record<string, string>): boolean {
  const files = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...files].every((file) => a[file] === b[file]);
}

/** Writes the settings of a benchmark run as short text. */
function settingsOf(config: ConfigSummary): string {
  return Object.entries(config.settings)
    .map(([key, value]) => `${key}=${value}`)
    .join(', ');
}

/** The part of the summary about the records of the five stores. */
function dataSection(counts: StoreCounts, versions: StoreVersions): string[] {
  return [
    '## Data (records per store)',
    '',
    mdTable(
      ['store', 'what is stored', 'records', 'version'],
      [
        ['PostgreSQL', `rows of ${Object.keys(counts.postgres).length} tables`, counts.postgresTotal, versions.postgres],
        ['MongoDB', 'request payloads (original submissions)', counts.mongoPayloads, versions.mongo],
        [
          'Redis',
          'cached decisions (TTL 300 s: the count falls when entries expire)',
          counts.redisCachedDecisions,
          versions.redis,
        ],
        [
          'Neo4j',
          'nodes / relationships (modules, requests)',
          `${counts.neo4jNodes} / ${counts.neo4jRelationships}`,
          versions.neo4j,
        ],
        ['pgvector', 'embedded texts (passages and requests)', counts.pgvectorRows, versions.pgvector],
        ['Qdrant', 'points (the same texts)', counts.qdrantPoints, versions.qdrant],
      ],
    ),
    '',
    'Rows per PostgreSQL table:',
    '',
    mdTable(
      ['table', 'rows'],
      Object.entries(counts.postgres).map(([table, rows]) => [table, rows]),
    ),
    '',
  ];
}

/** The part of the summary about the decision tests: baseline against the tuned thresholds. */
function decisionSection(
  baseline: EvalReport | null,
  tuned: EvalReport | null,
  tuning: TuningSummary | null,
): string[] {
  if (!baseline || !tuned) {
    return ['## Decisions', '', missing('baseline.json / tuned.json', 'pnpm evaluate baseline; pnpm evaluate tuned'), ''];
  }
  const b = baseline.decisions;
  const t = tuned.decisions;
  const loo = tuning?.decisions.leaveOneOut;

  return [
    '## Decisions (30 frozen test cases)',
    '',
    mdTable(
      ['metric', 'baseline', 'tuned'],
      [
        ['Reason accuracy', pct(b.reasonCorrect, b.total), pct(t.reasonCorrect, t.total)],
        ['Verdict accuracy', pct(b.verdictCorrect, b.total), pct(t.verdictCorrect, t.total)],
        ['Leave-one-out estimate (reasons)', '-', loo ? `${loo.correct}/${loo.total}` : 'missing (run `pnpm tune`)'],
      ],
    ),
    '',
    'Changed settings:',
    '',
    mdTable(
      ['setting', 'baseline', 'tuned'],
      configDiff(baseline.config, tuned.config).map((d) => [d.key, d.before, d.after]),
    ),
    '',
    'The tuned score is measured on the same cases that were used for the tuning (in-sample). The leave-one-out estimate is the more honest number.',
    '',
    '## Passage retrieval and duplicate detection (independent of the thresholds)',
    '',
    mdTable(
      ['store', 'recall@5', 'MRR'],
      [
        ['pgvector', tuned.retrieval.pgvector.recallAt5.toFixed(3), tuned.retrieval.pgvector.mrr.toFixed(3)],
        ['Qdrant', tuned.retrieval.qdrant.recallAt5.toFixed(3), tuned.retrieval.qdrant.mrr.toFixed(3)],
      ],
    ),
    '',
    `Duplicate detection at ${tuned.duplicates.configuredThreshold}: precision ${tuned.duplicates.atConfiguredThreshold.precision.toFixed(3)}, recall ${tuned.duplicates.atConfiguredThreshold.recall.toFixed(3)}, F1 ${tuned.duplicates.atConfiguredThreshold.f1.toFixed(3)}.`,
    '',
  ];
}

/** The part of the summary about the pgvector and Qdrant benchmark. */
function benchmarkSection(bench: VectorBenchReport | null): string[] {
  if (!bench) {
    return ['## Vector benchmark', '', missing('vector-benchmark.json', 'pnpm bench:vector'), ''];
  }
  const result: BenchmarkResult = bench.result;
  const rows = (filter: 'none' | 'project') =>
    result.configs
      .filter((c) => c.filter === filter)
      .map((c) => [
        c.system,
        settingsOf(c),
        c.returned.mean.toFixed(2),
        c.annRecallAt10.mean.toFixed(3),
        c.latencyMs.p50.toFixed(2),
        c.latencyMs.p95.toFixed(2),
      ]);
  const head = ['store', 'settings', 'results', 'ANN recall@10', 'p50 ms', 'p95 ms'];

  return [
    '## Vector benchmark (pgvector vs Qdrant, 20 frozen queries)',
    '',
    `Corpus: ${result.corpus.rows} vectors, filter keeps ${result.corpus.selectivityPercent.toFixed(1)}% of the rows. Corpus fingerprint \`${result.corpus.digest}\`.`,
    '',
    'Without a filter:',
    '',
    mdTable(head, rows('none')),
    '',
    'With the 5% filter:',
    '',
    mdTable(head, rows('project')),
    '',
    'Shared ids in the exact top-10 lists: ' +
      result.exactOverlap.map((o) => `${o.filter} ${o.shared.mean.toFixed(1)} (min ${o.shared.min})`).join(', ') +
      '.',
    '',
  ];
}

/** The part of the summary that checks that the results belong together. */
function consistencySection(input: SummaryInput): string[] {
  const { baseline, tuned, tuning } = input;
  const yesNo = (value: boolean) => (value ? 'yes' : 'NO');
  const rows: string[][] = [];

  if (baseline && tuned) {
    rows.push(['baseline and tuned run used the same test files', yesNo(fixturesAgree(baseline.fixtures, tuned.fixtures))]);
  }
  if (tuned && tuning) {
    rows.push(['tuning result and tuned run used the same test files', yesNo(fixturesAgree(tuned.fixtures, tuning.fixtures))]);
  }
  if (rows.length === 0) return [];

  return ['## Consistency checks', '', mdTable(['check', 'result'], rows), ''];
}

/** Where every number of the report comes from. */
const SOURCES_TABLE = mdTable(
  ['numbers', 'command', 'output'],
  [
    ['decision accuracy before / after tuning', '`pnpm evaluate baseline`, `pnpm evaluate tuned`', 'results/baseline.json, results/tuned.json'],
    ['thresholds, leave-one-out, sensitivity', '`pnpm tune`', 'results/tuning.json'],
    ['what the tuning fixed and broke', '`pnpm compare`', 'results/comparison.md'],
    ['pgvector vs Qdrant', '`pnpm bench:vector`', 'results/vector-benchmark.json / .md'],
    ['join query in both stores', '`pnpm demo:vector-join`', 'console'],
    ['approval concurrency (PostgreSQL)', '`pnpm demo:pg-concurrency`', 'console'],
    ['cache, lock, stale entry (Redis)', '`pnpm demo:redis`', 'console'],
    ['failing inserts (MongoDB)', '`pnpm demo:mongo-validation`', 'console'],
    ['graph queries (Neo4j)', '`pnpm demo:graph`', 'console'],
    ['update across stores', '`pnpm demo:cross-store-update`', 'console'],
    ['records and versions per store', '`pnpm report:numbers`', 'results/summary.md'],
  ],
);

/** Builds the Markdown summary of all numbers of the project. */
export function renderSummary(input: SummaryInput): string {
  return [
    '# Verto: numbers for the report',
    '',
    `- Generated: ${input.generatedAt}`,
    `- Git commit: ${input.git.commit ?? 'unknown'}${input.git.dirty ? ' (the working tree had uncommitted changes)' : ''}`,
    '',
    ...dataSection(input.counts, input.versions),
    ...decisionSection(input.baseline, input.tuned, input.tuning),
    ...benchmarkSection(input.vectorBench),
    ...consistencySection(input),
    '## Where the numbers come from',
    '',
    SOURCES_TABLE,
    '',
  ].join('\n');
}