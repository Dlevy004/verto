import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QdrantClient } from '@qdrant/js-client-rest';
import { Pool } from 'pg';
import { EMBEDDING_MODEL } from '../embeddings/embedder';
import { ENGINE_CONFIG } from '../engine/engine.config';
import {
  fixtureHashes,
  loadDecisionCases,
  loadDuplicatePairs,
  loadPassageLabels,
} from '../eval/frozen';
import { EvalReport, renderMarkdown } from '../eval/report';
import { runDecisionEval, runDuplicateEval, runRetrievalEval } from '../eval/run-eval';
import { QDRANT_COLLECTION } from '../vectors/vector-sync';
import { createNeo4j } from './neo4j-runner';

// <repo root>/results
const RESULTS_DIR = resolve(__dirname, '../../../results');

function git(args: string[]): string | null {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

async function main() {
  const name = process.argv[2] ?? 'latest';
  if (!/^[a-z0-9-]+$/.test(name)) {
    throw new Error('The run name may only contain lowercase letters, digits and dashes');
  }
  const jsonPath = resolve(RESULTS_DIR, `${name}.json`);
  if (name === 'baseline' && existsSync(jsonPath)) {
    throw new Error(
      'results/baseline.json already exists. The baseline is the pre-tuning reference: ' +
        'delete the files on purpose (so it shows up in git) if it really has to be recreated.',
    );
  }

  const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
  const qdrant = new QdrantClient({ url: process.env.QDRANT_URL! });
  const neo = createNeo4j();

  try {
    const demo = await pool.query<{ projects: number }>(
      'SELECT count(*)::int AS projects FROM project WHERE is_demo',
    );
    if (demo.rows[0].projects !== 20) {
      throw new Error('The demo data is missing or incomplete. Run `pnpm seed` first.');
    }

    const count = async (table: string) =>
      (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
    const dataset = {
      change_requests: await count('change_request'),
      contract_passages: await count('contract_passage'),
      pgvector_rows: await count('doc_embedding'),
      qdrant_points: (await qdrant.count(QDRANT_COLLECTION, { exact: true })).count,
    };

    const decisions = await runDecisionEval(
      { pool, qdrant, read: neo.read, config: ENGINE_CONFIG, primaryVector: 'pgvector' },
      loadDecisionCases(),
    );
    const retrieval = await runRetrievalEval(pool, qdrant, loadPassageLabels());
    const duplicates = await runDuplicateEval(loadDuplicatePairs(), ENGINE_CONFIG.thetaDup);

    const report: EvalReport = {
      name,
      generatedAt: new Date().toISOString(),
      git: {
        commit: git(['rev-parse', 'HEAD']),
        dirty: git(['status', '--porcelain']) === null ? null : git(['status', '--porcelain']) !== '',
      },
      embeddingModel: EMBEDDING_MODEL,
      primaryVector: 'pgvector',
      config: ENGINE_CONFIG,
      fixtures: fixtureHashes(),
      dataset,
      decisions,
      retrieval,
      duplicates,
    };

    // ----------------------------------------------------------- console output
    console.log(
      `\nDecisions: verdict accuracy ${decisions.verdictCorrect}/${decisions.total} (${pct(decisions.verdictAccuracy)}), ` +
        `reason accuracy ${decisions.reasonCorrect}/${decisions.total} (${pct(decisions.reasonAccuracy)})`,
    );
    console.log('Confusion matrix (rows: expected, columns: actual):');
    console.table(decisions.confusion);
    console.log('Accuracy per rule:');
    console.table(decisions.byRule);

    const failures = decisions.cases.filter((c) => !c.verdictOk || !c.reasonOk);
    if (failures.length > 0) {
      console.log('Failures:');
      console.table(
        failures.map((c) => ({
          case: c.id,
          expected: `${c.expected.verdict} / ${c.expected.reason}`,
          actual: `${c.actual.verdict} / ${c.actual.reason}`,
          scopeSim: c.signals.scopeSim,
          scopeKind: c.signals.scopeKind,
          dupSim: c.signals.dupSim,
          blockers: c.signals.blockers,
          est: c.signals.estHours,
          left: c.signals.remainingHours,
        })),
      );
    }

    console.log(`\nPassage retrieval (recall@${retrieval.recallK}, MRR):`);
    console.table({
      pgvector: { recall: retrieval.pgvector.recallAt5.toFixed(3), mrr: retrieval.pgvector.mrr.toFixed(3) },
      qdrant: { recall: retrieval.qdrant.recallAt5.toFixed(3), mrr: retrieval.qdrant.mrr.toFixed(3) },
    });

    const at = duplicates.atConfiguredThreshold;
    console.log(
      `\nDuplicate detection at ${duplicates.configuredThreshold}: precision ${at.precision.toFixed(3)}, ` +
        `recall ${at.recall.toFixed(3)}, F1 ${at.f1.toFixed(3)}`,
    );
    console.table(
      duplicates.sweep.map((s) => ({
        threshold: s.threshold,
        precision: s.precision.toFixed(3),
        recall: s.recall.toFixed(3),
        f1: s.f1.toFixed(3),
        tp: s.tp,
        fp: s.fp,
        fn: s.fn,
      })),
    );

    // ------------------------------------------------------------------- files
    mkdirSync(RESULTS_DIR, { recursive: true });
    writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(resolve(RESULTS_DIR, `${name}.md`), renderMarkdown(report));
    console.log(`\nSaved: results/${name}.json and results/${name}.md`);
  } finally {
    await pool.end();
    await neo.driver.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});