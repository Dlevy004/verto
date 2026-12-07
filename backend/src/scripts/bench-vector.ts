import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QdrantClient } from '@qdrant/js-client-rest';
import { Pool } from 'pg';
import { ANN_QUERIES_FILE, loadAnnQueries } from '../bench/ann-queries';
import { TOP_K, runVectorBenchmark } from '../bench/vector-bench';
import { VectorBenchReport, renderVectorReport } from '../bench/vector-report';
import { EMBEDDING_MODEL, embed } from '../embeddings/embedder';
import { projectRef } from '../eval/fixture-refs';
import { HNSW } from '../vectors/vector-sync';

/** Folder of the result files: <repo root>/results */
const RESULTS_DIR = resolve(__dirname, '../../../results');

/** Runs a git command and returns its output, or null when git is not available. */
function git(args: string[]): string | null {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

/** Runs the vector benchmark and saves the report to results/vector-benchmark.{json,md}. */
async function main(): Promise<void> {
  const repeats = Number(process.argv[2] ?? 5);
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 50) {
    throw new Error('The number of timed rounds must be an integer between 1 and 50');
  }

  const { queries, sha256 } = loadAnnQueries();
  if (queries.length !== 20) throw new Error(`Expected 20 frozen queries, found ${queries.length}`);

  const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
  const qdrantUrl = process.env.QDRANT_URL as string;
  const qdrant = new QdrantClient({ url: qdrantUrl });

  try {
    const demo = await pool.query<{ projects: number }>(
      'SELECT count(*)::int AS projects FROM project WHERE is_demo',
    );
    if (demo.rows[0].projects !== 20) {
      throw new Error('The demo data is missing or incomplete. Run `pnpm seed` first.');
    }

    // the queries are embedded once: the embedding time is not part of the measured latency
    const vectors = await embed(queries.map((q) => q.text));
    const benchQueries = queries.map((q, i) => ({
      id: q.id,
      vector: vectors[i],
      projectId: projectRef(q.project).id,
    }));

    console.log(`Running the benchmark (${repeats} timed rounds) ...`);
    const result = await runVectorBenchmark({
        pool,
        qdrant,
        qdrantUrl,
        queries: benchQueries,
        repeats,
    });

    const status = git(['status', '--porcelain']);
    const report: VectorBenchReport = {
      generatedAt: new Date().toISOString(),
      git: { commit: git(['rev-parse', 'HEAD']), dirty: status === null ? null : status !== '' },
      embeddingModel: EMBEDDING_MODEL,
      queriesFile: ANN_QUERIES_FILE,
      queriesSha256: sha256,
      repeats,
      topK: TOP_K,
      hnswPgvector: { m: HNSW.m, ef_construction: HNSW.ef_construction },
      result,
    };

    // ---------------------------------------------------------------- console output
    console.log(`\nCorpus: ${result.corpus.rows} rows; the filter keeps ${result.corpus.filteredRows.min}` +
        ` to ${result.corpus.filteredRows.max} rows (${result.corpus.selectivityPercent.toFixed(1)}%)`);
    console.log(
      `pgvector ${result.pg.version}, Qdrant ${result.qdrant.version} ` +
        `(${result.qdrant.indexedVectors} of ${result.qdrant.points} vectors indexed in the benchmark collection)`,
    );
    for (const filter of ['none', 'project'] as const) {
      console.log(`\nSearch ${filter === 'none' ? 'without a filter' : 'with the 5% filter'}:`);
      console.table(
        result.configs
          .filter((c) => c.filter === filter)
          .map((c) => ({
            store: c.system,
            settings: Object.entries(c.settings)
              .map(([k, v]) => `${k}=${v}`)
              .join(', '),
            results: c.returned.mean.toFixed(2),
            recall: c.annRecallAt10.mean.toFixed(3),
            p50ms: c.latencyMs.p50.toFixed(2),
            p95ms: c.latencyMs.p95.toFixed(2),
          })),
      );
    }
    console.log('Shared ids in the exact top-10 lists:');
    console.table(
      result.exactOverlap.map((o) => ({ filter: o.filter, sharedMean: o.shared.mean, sharedMin: o.shared.min })),
    );
    console.log('Shared ids in the approximate top-10 lists:');
    console.table(
      result.overlaps.map((o) => ({
        filter: o.filter,
        ef: o.ef,
        iterative: o.iterative,
        sharedMean: o.shared.mean.toFixed(2),
        sharedMin: o.shared.min,
      })),
    );
    console.log(`\nPlan of the filtered approximate search:\n${result.plan}`);

    // ----------------------------------------------------------------------- files
    mkdirSync(RESULTS_DIR, { recursive: true });
    writeFileSync(
      resolve(RESULTS_DIR, 'vector-benchmark.json'),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    writeFileSync(resolve(RESULTS_DIR, 'vector-benchmark.md'), renderVectorReport(report));
    console.log('\nSaved: results/vector-benchmark.json and results/vector-benchmark.md');
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});