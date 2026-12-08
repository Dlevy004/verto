import { QdrantClient } from '@qdrant/js-client-rest';
import Redis from 'ioredis';
import { Db } from 'mongodb';
import { Pool } from 'pg';
import { uuidv5 } from '../common/ids';
import { embed } from '../embeddings/embedder';
import { CachedDecision, decisionKey } from '../engine/decision-cache';
import { CypherRead } from '../engine/signals';
import { QDRANT_COLLECTION, requestVectorId } from '../vectors/vector-sync';
import {
  UP_TO_DATE_SIMILARITY,
  changedAfterRefresh,
  cosineSimilarity,
  decisionPredatesSource,
  sameNames,
} from './copy-status';

/** The connections that the inspection needs. */
export interface InspectDeps {
  pool: Pool;
  mongo: Db;
  qdrant: QdrantClient;
  redis: Redis;
  read: CypherRead;
}

/** The state of one derived copy of a change request. */
export interface CopyRow {
  copy: string;
  refreshedAt: Date | null;
  sourceChangedAfter: boolean; // the staleness rule: source.updated_at > copy.refreshed_at
  inSync: boolean; // the time rule and the content check both pass
  detail: string; // the evidence behind the status
}

/** The state of all copies of one change request. */
export interface CopyReport {
  requestSeq: number;
  sourceUpdatedAt: Date;
  rows: CopyRow[];
}

/** Converts a number from the Neo4j driver (a number or an Integer object) to a JavaScript number. */
function toNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number(String(value));
}

/** Builds the report row of a stored vector, using the time rule and the similarity to the current text. */
function vectorRow(
  copy: string,
  sourceUpdatedAt: Date,
  stored: { refreshedAt: Date; vector: number[] } | null,
  current: number[],
): CopyRow {
  if (!stored) {
    return { copy, refreshedAt: null, sourceChangedAfter: true, inSync: false, detail: 'missing' };
  }
  const similarity = cosineSimilarity(stored.vector, current);
  const stale = changedAfterRefresh(sourceUpdatedAt, stored.refreshedAt);
  return {
    copy,
    refreshedAt: stored.refreshedAt,
    sourceChangedAfter: stale,
    inSync: !stale && similarity >= UP_TO_DATE_SIMILARITY,
    detail: `similarity of the stored vector to the current text: ${similarity.toFixed(4)}`,
  };
}

/**
 * Compares the source record of a change request with its four derived copies: the cached
 * decision in Redis, the vector in pgvector and in Qdrant, and the request node in Neo4j.
 * Each copy is checked by the time rule and by its content.
 */
export async function inspectCopies(deps: InspectDeps, requestId: string): Promise<CopyReport> {
  const { pool, mongo, qdrant, redis, read } = deps;

  const request = await pool.query<{
    seq: number;
    title: string;
    updated_at: Date;
    is_demo: boolean;
  }>(
    `SELECT cr.seq, cr.title, cr.updated_at, p.is_demo
       FROM change_request cr JOIN project p ON p.id = cr.project_id
      WHERE cr.id = $1`,
    [requestId],
  );
  const source = request.rows[0];
  if (!source) throw new Error(`Change request not found: ${requestId}`);

  const modules = await pool.query<{ name: string }>(
    `SELECT m.name FROM request_module rm JOIN module m ON m.id = rm.module_id
      WHERE rm.request_id = $1 ORDER BY m.name`,
    [requestId],
  );
  const payload = await mongo.collection('request_payloads').findOne({ request_id: requestId });
  if (!payload) throw new Error(`Missing MongoDB payload for request: ${requestId}`);

  const [current] = await embed([`${source.title}\n${payload.markdown_raw as string}`]);
  const textId = requestVectorId(source.is_demo, source.seq);
  const rows: CopyRow[] = [];

  // Redis: the cached decision
  const raw = await redis.get(decisionKey(requestId));
  if (raw) {
    const cached = JSON.parse(raw) as CachedDecision;
    // refreshed_at is the time the entry was written to the cache. It is shown, but it is not
    // evidence: after an expiry the cache can load an OLD decision and stamp it with a new time.
    const refreshedAt = new Date(cached.refreshed_at);
    const stale = changedAfterRefresh(source.updated_at, refreshedAt);
    const decidedAt = new Date(cached.decided_at);
    const decisionOutdated = decisionPredatesSource(decidedAt, source.updated_at);
    rows.push({
      copy: 'Redis decision cache',
      refreshedAt,
      sourceChangedAfter: stale,
      inSync: !stale && !decisionOutdated,
      detail:
        `cached verdict ${cached.verdict} (revision ${cached.revision}, decided ${decidedAt.toISOString()}` +
        `${decisionOutdated ? ', BEFORE the source change' : ''})`,
    });
  } else {
    rows.push({
      copy: 'Redis decision cache',
      refreshedAt: null,
      sourceChangedAfter: false,
      inSync: true,
      detail: 'no entry (the next read loads it from PostgreSQL)',
    });
  }

  // pgvector: the stored vector
  const pgRow = await pool.query<{ embedding: string; refreshed_at: Date }>(
    'SELECT embedding::text AS embedding, refreshed_at FROM doc_embedding WHERE id = $1',
    [textId],
  );
  rows.push(
    vectorRow(
      'pgvector row',
      source.updated_at,
      pgRow.rows[0]
        ? {
            refreshedAt: pgRow.rows[0].refreshed_at,
            vector: JSON.parse(pgRow.rows[0].embedding) as number[],
          }
        : null,
      current,
    ),
  );

  // Qdrant: the stored point
  const points = await qdrant.retrieve(QDRANT_COLLECTION, {
    ids: [uuidv5(`vector:${textId}`)],
    with_payload: true,
    with_vector: true,
  });
  const point = points[0];
  rows.push(
    vectorRow(
      'Qdrant point',
      source.updated_at,
      point
        ? {
            refreshedAt: new Date((point.payload as { refreshed_at: string }).refreshed_at),
            vector: point.vector as number[],
          }
        : null,
      current,
    ),
  );

  // Neo4j: the request node and the modules it touches
  const graph = await read(
    `MATCH (r:Request {id: $id})
     OPTIONAL MATCH (r)-[:TOUCHES]->(m:Module)
     RETURN r.refreshed_at.epochMillis AS refreshedMs, collect(m.name) AS modules`,
    { id: requestId },
  );
  const node = graph[0];
  const neoModules = ((node?.modules as string[] | undefined) ?? []).slice().sort();
  const pgModules = modules.rows.map((m) => m.name);
  const refreshedAt =
    node && node.refreshedMs !== null && node.refreshedMs !== undefined
      ? new Date(toNumber(node.refreshedMs))
      : null;
  const staleNode = changedAfterRefresh(source.updated_at, refreshedAt);
  rows.push({
    copy: 'Neo4j request node',
    refreshedAt,
    sourceChangedAfter: staleNode,
    inSync: !staleNode && sameNames(neoModules, pgModules),
    detail: `touches ${neoModules.join(', ') || '-'} (PostgreSQL: ${pgModules.join(', ') || '-'})`,
  });

  return { requestSeq: source.seq, sourceUpdatedAt: source.updated_at, rows };
}