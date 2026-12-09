import { QdrantClient } from '@qdrant/js-client-rest';
import Redis from 'ioredis';
import { Db } from 'mongodb';
import { Pool } from 'pg';
import { CypherRead } from '../engine/signals';
import { QDRANT_COLLECTION } from '../vectors/vector-sync';

/** The PostgreSQL tables with application data (the vector table is counted separately). */
export const POSTGRES_TABLES = [
  'app_user',
  'project',
  'project_member',
  'contract',
  'contract_passage',
  'retainer_budget',
  'module',
  'module_dependency',
  'change_request',
  'request_module',
  'decision',
  'hours_reservation',
  'comment',
  'attachment',
  'audit_log',
] as const;

/** The connections the report needs. */
export interface StoreDeps {
  pool: Pool;
  mongo: Db;
  qdrant: QdrantClient;
  qdrantUrl: string;
  redis: Redis;
  read: CypherRead;
}

/** How many records every store holds. */
export interface StoreCounts {
  postgres: Record<string, number>;
  postgresTotal: number;
  mongoPayloads: number;
  redisKeys: number;
  redisCachedDecisions: number;
  neo4jNodes: number;
  neo4jRelationships: number;
  pgvectorRows: number;
  qdrantPoints: number;
}

/** The version of every store. */
export interface StoreVersions {
  postgres: string;
  pgvector: string;
  mongo: string;
  redis: string;
  neo4j: string;
  qdrant: string;
}

/** Converts a number from a database driver (a number or an Integer object) to a JavaScript number. */
export function asNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number(String(value));
}

/** Reads the Redis version from the text of the INFO server command. */
export function parseRedisVersion(info: string): string {
  return /redis_version:(\S+)/.exec(info)?.[1] ?? 'unknown';
}

/** Counts the Redis keys that match a pattern (SCAN, so Redis is never blocked). */
async function countKeys(redis: Redis, pattern: string): Promise<number> {
  let count = 0;
  const stream = redis.scanStream({ match: pattern, count: 200 });
  for await (const keys of stream as unknown as AsyncIterable<string[]>) count += keys.length;
  return count;
}

/** Counts the records of the five stores. */
export async function readCounts(deps: StoreDeps): Promise<StoreCounts> {
  const postgres: Record<string, number> = {};
  for (const table of POSTGRES_TABLES) {
    const r = await deps.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
    postgres[table] = r.rows[0].n;
  }
  const vectors = await deps.pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM doc_embedding',
  );
  const nodes = await deps.read('MATCH (n) RETURN count(n) AS n');
  const relationships = await deps.read('MATCH ()-[r]->() RETURN count(r) AS n');

  return {
    postgres,
    postgresTotal: Object.values(postgres).reduce((sum, n) => sum + n, 0),
    mongoPayloads: await deps.mongo.collection('request_payloads').countDocuments(),
    redisKeys: await deps.redis.dbsize(),
    redisCachedDecisions: await countKeys(deps.redis, 'request:*:decision'),
    neo4jNodes: asNumber(nodes[0].n),
    neo4jRelationships: asNumber(relationships[0].n),
    pgvectorRows: vectors.rows[0].n,
    qdrantPoints: (await deps.qdrant.count(QDRANT_COLLECTION, { exact: true })).count,
  };
}

/** Reads the version of the five stores (pgvector is an extension of PostgreSQL). */
export async function readVersions(deps: StoreDeps): Promise<StoreVersions> {
  const server = await deps.pool.query<{ v: string }>(
    "SELECT current_setting('server_version') AS v",
  );
  const extension = await deps.pool.query<{ v: string }>(
    "SELECT extversion AS v FROM pg_extension WHERE extname = 'vector'",
  );
  const mongo = (await deps.mongo.admin().command({ buildInfo: 1 })) as { version: string };
  const neo4j = await deps.read(
    'CALL dbms.components() YIELD name, versions RETURN versions[0] AS version',
  );
  const qdrant = (await (await fetch(`${deps.qdrantUrl}/`)).json()) as { version: string };

  return {
    postgres: server.rows[0].v,
    pgvector: extension.rows[0]?.v ?? 'unknown',
    mongo: mongo.version,
    redis: parseRedisVersion(await deps.redis.info('server')),
    neo4j: String(neo4j[0]?.version ?? 'unknown'),
    qdrant: qdrant.version,
  };
}