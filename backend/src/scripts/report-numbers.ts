import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QdrantClient } from '@qdrant/js-client-rest';
import Redis from 'ioredis';
import { MongoClient } from 'mongodb';
import { Pool } from 'pg';
import { VectorBenchReport } from '../bench/vector-report';
import { TuningSummary } from '../eval/compare';
import { EvalReport } from '../eval/report';
import { readCounts, readVersions } from '../report/store-info';
import { renderSummary } from '../report/summary';
import { createNeo4j } from './neo4j-runner';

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

/** Reads a result file. A missing file gives null; a file with invalid JSON stops the script. */
function readResult<T>(file: string): T | null {
  const path = resolve(RESULTS_DIR, file);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** Collects the numbers of the project and writes them to results/summary.md. */
async function main(): Promise<void> {
  const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
  const mongoClient = new MongoClient(process.env.MONGO_URL as string);
  await mongoClient.connect();
  const qdrantUrl = process.env.QDRANT_URL as string;
  const redis = new Redis(process.env.REDIS_URL as string);
  const neo = createNeo4j();

  try {
    const deps = {
      pool,
      mongo: mongoClient.db('verto'),
      qdrant: new QdrantClient({ url: qdrantUrl }),
      qdrantUrl,
      redis,
      read: neo.read,
    };

    const status = git(['status', '--porcelain']);
    const markdown = renderSummary({
      generatedAt: new Date().toISOString(),
      git: { commit: git(['rev-parse', 'HEAD']), dirty: status === null ? null : status !== '' },
      counts: await readCounts(deps),
      versions: await readVersions(deps),
      baseline: readResult<EvalReport>('baseline.json'),
      tuned: readResult<EvalReport>('tuned.json'),
      tuning: readResult<TuningSummary>('tuning.json'),
      vectorBench: readResult<VectorBenchReport>('vector-benchmark.json'),
    });

    mkdirSync(RESULTS_DIR, { recursive: true });
    writeFileSync(resolve(RESULTS_DIR, 'summary.md'), markdown);
    console.log(markdown);
    console.log('Saved: results/summary.md');
  } finally {
    await pool.end();
    await mongoClient.close();
    redis.disconnect();
    await neo.driver.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});