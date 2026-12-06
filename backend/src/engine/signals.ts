import { QdrantClient } from '@qdrant/js-client-rest';
import { Db } from 'mongodb';
import { Pool } from 'pg';
import { embed } from '../embeddings/embedder';
import {
  searchDuplicatePg,
  searchDuplicateQdrant,
  searchPassagesPg,
  searchPassagesQdrant,
} from '../vectors/vector-search';
import {
  DecisionConfig,
  DecisionResult,
  DecisionSignals,
  RequestType,
  decide,
  estimateHours,
} from './decide';

/** Runs a read-only Cypher query and returns the rows as plain objects. */
export type CypherRead = (
  cypher: string,
  params?: Record<string, unknown>,
) => Promise<Record<string, unknown>[]>;

/** Everything the engine needs to know about one request. */
export interface RequestInput {
  requestId?: string; // existing request: its own vector is excluded from the duplicate search
  projectId: string;
  type: RequestType;
  title: string;
  body: string;
  moduleIds: string[];
  createdAt: Date;
  regressionOfDelivered: boolean; // comes from the MongoDB payload
  remainingHoursOverride?: number; // evaluation scenarios: replaces the budget read from PostgreSQL
}

/** The connections and the settings the engine works with. */
export interface EngineDeps {
  pool: Pool;
  qdrant: QdrantClient;
  read: CypherRead;
  config: DecisionConfig;
  primaryVector?: 'pgvector' | 'qdrant';
}

/** The signals and details of a request, before any rule is applied. */
export interface CollectedSignals {
  signals: DecisionSignals;
  detail: Record<string, unknown>; // for the decision matrix and the decision.signals column
}

/** The full outcome of an evaluation: the decision with the signals and details behind it. */
export interface Evaluation extends CollectedSignals {
  result: DecisionResult;
}

/** Rounds to four decimals. Used for display values only. */
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** Loads an existing request from PostgreSQL and MongoDB. */
export async function loadRequestInput(
  pool: Pool,
  mongo: Db,
  requestId: string,
): Promise<RequestInput> {
  const r = await pool.query<{
    id: string;
    project_id: string;
    type: RequestType;
    title: string;
    created_at: Date;
  }>(
    `SELECT id, project_id, type::text AS type, title, created_at
     FROM change_request WHERE id = $1`,
    [requestId],
  );
  const row = r.rows[0];
  if (!row) throw new Error(`Change request not found: ${requestId}`);

  const mods = await pool.query<{ module_id: string }>(
    'SELECT module_id FROM request_module WHERE request_id = $1',
    [requestId],
  );
  const payload = await mongo.collection('request_payloads').findOne({ request_id: requestId });
  if (!payload) throw new Error(`Missing MongoDB payload for request: ${requestId}`);
  const fields = payload.fields as { regression_of_delivered?: boolean } | undefined;

  return {
    requestId,
    projectId: row.project_id,
    type: row.type,
    title: row.title,
    body: payload.markdown_raw as string,
    moduleIds: mods.rows.map((m) => m.module_id),
    createdAt: row.created_at,
    regressionOfDelivered: fields?.regression_of_delivered === true,
  };
}

/**
 * Collects the signals of the five stores for one request (without Redis).
 * No rule is applied here, so the same signals can be decided again with other thresholds.
 */
export async function collectSignals(
  deps: EngineDeps,
  input: RequestInput,
): Promise<CollectedSignals> {
  const { pool, qdrant, read, config } = deps;
  const primary = deps.primaryVector ?? 'pgvector';
  const excludeId = input.requestId ?? null;
  // The nearest exclusion can rank below the top K, so the passage search goes deeper than topK.
  const depth = Math.max(config.topK, config.exclusionDepth);

  // same text format as the stored vectors (vector-sync.ts)
  const [vec] = await embed([`${input.title}\n${input.body}`]);

  const [passagesPg, passagesQd, dupPg, dupQd, graphRows, budgetRows] = await Promise.all([
    searchPassagesPg(pool, vec, input.projectId, depth),
    searchPassagesQdrant(pool, qdrant, vec, input.projectId, depth),
    searchDuplicatePg(pool, vec, input.projectId, excludeId, input.createdAt),
    searchDuplicateQdrant(pool, qdrant, vec, input.projectId, excludeId, input.createdAt),
    // Neo4j: the affected modules and everything that depends on them (up to 4 steps)
    read(
      `UNWIND $ids AS mid
       MATCH (m:Module {id: mid})
       MATCH (dep:Module)-[:DEPENDS_ON*0..4]->(m)
       RETURN DISTINCT dep.id AS id, dep.name AS name, dep.frozen AS frozen`,
      { ids: input.moduleIds },
    ),
    // PostgreSQL: the retainer budget of the current month and its version
    pool.query<{ id: string; remaining_hours: number; version: number }>(
      `SELECT id, remaining_hours::float8 AS remaining_hours, version
       FROM retainer_budget
       WHERE project_id = $1 AND period = date_trunc('month', now())::date`,
      [input.projectId],
    ),
  ]);

  const passages = primary === 'pgvector' ? passagesPg : passagesQd;
  const dup = primary === 'pgvector' ? dupPg : dupQd;
  const shadowPassages = primary === 'pgvector' ? passagesQd : passagesPg;
  const shadowDup = primary === 'pgvector' ? dupQd : dupPg;

  // The hits are sorted by similarity, so the first match is the closest one.
  const top = passages[0] ?? null;
  const nearestExclusion = passages.find((p) => p.kind === 'EXCLUDED') ?? null;

  const modules = graphRows as { id: string; name: string; frozen: boolean }[];
  const frozen = modules.filter((m) => m.frozen === true);
  const budget = budgetRows.rows[0] ?? null;
  const remainingHours = input.remainingHoursOverride ?? budget?.remaining_hours ?? 0;

  const signals: DecisionSignals = {
    type: input.type,
    scopeSim: top?.sim ?? null,
    scopePassageId: top?.id ?? null,
    scopeKind: top?.kind ?? null,
    excludeSim: nearestExclusion?.sim ?? null,
    excludePassageId: nearestExclusion?.id ?? null,
    dupSim: dup?.sim ?? null,
    dupRequestId: dup?.requestId ?? null,
    affectedModules: modules.length,
    blockers: frozen.length,
    estHours: estimateHours(input.type, modules.length, config),
    remainingHours,
    regressionOfDelivered: input.regressionOfDelivered,
  };

  const detail = {
    vector: {
      primary,
      passages: passages
        .slice(0, config.topK)
        .map((p) => ({ id: p.id, sim: r4(p.sim), kind: p.kind })),
      exclusion: nearestExclusion
        ? { id: nearestExclusion.id, sim: r4(nearestExclusion.sim) }
        : null,
      duplicate: dup ? { requestId: dup.requestId, textId: dup.textId, sim: r4(dup.sim) } : null,
      shadow: {
        passageTop1: shadowPassages[0]
          ? { id: shadowPassages[0].id, sim: r4(shadowPassages[0].sim) }
          : null,
        sameTop1: passagesPg[0]?.id === passagesQd[0]?.id,
        duplicate: shadowDup ? { textId: shadowDup.textId, sim: r4(shadowDup.sim) } : null,
      },
    },
    graph: { affected: modules.map((m) => m.name), frozen: frozen.map((m) => m.name) },
    budget: budget ? { id: budget.id, version: budget.version, remainingHours } : null,
    mongo: { regressionOfDelivered: input.regressionOfDelivered },
  };

  return { signals, detail };
}

/** Collects the signals of a request and applies the decision rules to them. */
export async function evaluateRequest(deps: EngineDeps, input: RequestInput): Promise<Evaluation> {
  const { signals, detail } = await collectSignals(deps, input);
  return { result: decide(signals, deps.config), signals, detail };
}