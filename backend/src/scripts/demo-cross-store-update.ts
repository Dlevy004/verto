import { QdrantClient } from '@qdrant/js-client-rest';
import Redis from 'ioredis';
import { MongoClient } from 'mongodb';
import { Pool } from 'pg';
import { getDecision, invalidateDecision } from '../engine/decision-cache';
import { ENGINE_CONFIG } from '../engine/engine.config';
import { syncGraph } from '../graph/graph-sync';
import { CopyReport, inspectCopies } from '../sync/copy-inspect';
import { refreshRequestCopies } from '../sync/refresh';
import {
  RequestSourceChange,
  RequestSourceSnapshot,
  restoreRequestSource,
  snapshotRequestSource,
  updateRequestSource,
} from '../sync/request-source';
import { syncVectors } from '../vectors/vector-sync';
import { createNeo4j } from './neo4j-runner';

/**
 * The change of the demo: a new text and a different module (the inventory service is frozen
 * in the demo data), so the vector, the graph and the decision all have a reason to change.
 */
const CHANGE: RequestSourceChange = {
  title: 'Gift wrapping and a personal message at checkout',
  body: 'Acme wants customers to add gift wrapping and a personal message to an order while they check out.',
  moduleNames: ['InventoryService'],
};

/** Prints the state of the copies as a table. */
function printReport(title: string, report: CopyReport): void {
  console.log(`\n${title}`);
  console.log(
    `Source record (change request #${report.requestSeq}) last changed: ${report.sourceUpdatedAt.toISOString()}`,
  );
  console.table(
    report.rows.map((row) => ({
      copy: row.copy,
      refreshed_at: row.refreshedAt ? row.refreshedAt.toISOString() : '-',
      'source changed after refresh': row.sourceChangedAfter ? 'yes' : 'no',
      status: row.inSync ? 'in sync' : 'STALE',
      detail: row.detail,
    })),
  );
}

/** Changes one source record and shows its derived copies before the change, while stale, and after the refresh. */
async function main(): Promise<void> {
  const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
  const mongoClient = new MongoClient(process.env.MONGO_URL as string);
  await mongoClient.connect();
  const mongo = mongoClient.db('verto');
  const qdrant = new QdrantClient({ url: process.env.QDRANT_URL as string });
  const redis = new Redis(process.env.REDIS_URL as string);
  const neo = createNeo4j();

  try {
    let snapshot: RequestSourceSnapshot | null = null;
    let requestId: string | null = null;
    let projectId: string | null = null;
    let demoDecisionId: string | null = null; // the only decision this demo may delete

    try {
      const first = await pool.query<{ id: string; project_id: string }>(
        `SELECT cr.id, cr.project_id
           FROM change_request cr JOIN project p ON p.id = cr.project_id
          WHERE p.is_demo AND p.name ILIKE '%Acme%'
          ORDER BY cr.seq LIMIT 1`,
      );
      if (!first.rows[0]) throw new Error('No demo request found. Run `pnpm seed` first.');
      requestId = first.rows[0].id;
      projectId = first.rows[0].project_id;

      const inspect = { pool, mongo, qdrant, redis, read: neo.read };
      const refreshDeps = {
        pool,
        mongo,
        qdrant,
        redis,
        read: neo.read,
        runTx: neo.runTx,
        config: ENGINE_CONFIG,
      };

      snapshot = await snapshotRequestSource(pool, mongo, requestId);

      // 1) the cache is filled, so the demo starts from a state where every copy exists
      await invalidateDecision(redis, requestId);
      const original = (await getDecision(redis, pool, requestId)).decision;
      printReport('1) Before the change: every copy is in sync', await inspectCopies(inspect, requestId));

      // 2) the source record changes; nothing is refreshed yet
      await updateRequestSource(pool, mongo, requestId, CHANGE);
      printReport(
        '2) After the change, BEFORE the refresh: the copies still describe the old record',
        await inspectCopies(inspect, requestId),
      );

      // 3) the copies are refreshed and a new decision is made from them
      const refreshed = await refreshRequestCopies(refreshDeps, requestId);
      if (refreshed.triage.status === 'decided') demoDecisionId = refreshed.triage.decisionId;
      else throw new Error(`The triage did not finish: ${refreshed.triage.status}`);

      const current = (await getDecision(redis, pool, requestId)).decision;
      printReport('3) After the refresh: every copy is in sync again', await inspectCopies(inspect, requestId));

      console.log(
        `\nDecision: ${original?.verdict} (${original?.reason_codes.join(', ')}) -> ` +
          `${current?.verdict} (${current?.reason_codes.join(', ')})`,
      );
    } finally {
      // The demo changed demo data only. Every cleanup step is tried on its own, so one failure
      // (for example an unavailable store) does not skip the others; the errors are reported.
      const cleanupErrors: string[] = [];
      const attempt = async (step: string, run: () => Promise<unknown>): Promise<boolean> => {
        try {
          await run();
          return true;
        } catch (error) {
          cleanupErrors.push(`${step}: ${error instanceof Error ? error.message : String(error)}`);
          return false;
        }
      };

      if (snapshot && requestId && projectId) {
        const restoredId = requestId;
        const restoredProject = projectId;
        const restored = snapshot;

        const sourceRestored = await attempt('restore the source record', () =>
          restoreRequestSource(pool, mongo, restored),
        );
        if (sourceRestored) {
          await attempt('rebuild the graph', () => syncGraph(pool, neo.runTx, [restoredProject]));
          await attempt('rebuild the vectors', () => syncVectors(pool, mongo, qdrant, [restoredProject]));
        } else {
          cleanupErrors.push('the graph and the vectors were not rebuilt, because the source was not restored');
        }

        // only the decision that this demo created: other decisions of the request stay
        if (demoDecisionId) {
          const decisionId = demoDecisionId;
          await attempt('delete the demo decision', () =>
            pool.query('DELETE FROM decision WHERE id = $1', [decisionId]),
          );
        }
        await attempt('invalidate the cached decision', () => invalidateDecision(redis, restoredId));

        if (cleanupErrors.length === 0) {
          console.log('\nDemo data restored.');
        } else {
          console.error('\nThe cleanup was not complete:');
          for (const message of cleanupErrors) console.error(`- ${message}`);
          console.error('Run `pnpm seed` to rebuild the demo data.');
          process.exitCode = 1;
        }
      }
    }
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