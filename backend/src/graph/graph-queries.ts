import { Pool } from 'pg';
import { CypherRead } from '../engine/signals';

/** A module that a request affects: touched by the request, or depending on a touched module. */
export interface ImpactedModule {
  id: string;
  name: string;
  frozen: boolean;
}

/** The impact of a request: every affected module and the frozen ones among them (the blockers). */
export interface Impact {
  modules: ImpactedModule[];
  blockers: ImpactedModule[];
}

/** A change request that is being worked on. */
export interface OpenWork {
  seq: number;
  title: string;
  status: string;
  assignee: string | null;
}

/** N1: the modules that a request touches, and everything that depends on them (up to 4 steps). */
export const AFFECTED_MODULES_CYPHER = `
MATCH (r:Request {id: $requestId})-[:TOUCHES]->(m:Module)
MATCH (dep:Module)-[:DEPENDS_ON*0..4]->(m)
RETURN DISTINCT dep.id AS id, dep.name AS name, dep.frozen AS frozen
ORDER BY name`;

/** N2: the modules that depend on something touched by request A and by request B. */
export const COMMON_DEPENDENTS_CYPHER = `
MATCH (a:Request {id: $requestA})-[:TOUCHES]->(:Module)<-[:DEPENDS_ON*0..4]-(x:Module)
MATCH (b:Request {id: $requestB})-[:TOUCHES]->(:Module)<-[:DEPENDS_ON*0..4]-(x)
RETURN DISTINCT x.id AS id, x.name AS name
ORDER BY name`;

/** N3: who works on the given modules right now (one PostgreSQL statement for the graph result). */
export const OPEN_WORK_SQL = `
SELECT DISTINCT cr.seq, cr.title, cr.status::text AS status, u.full_name AS assignee
FROM change_request cr
JOIN request_module rm ON rm.request_id = cr.id
LEFT JOIN app_user u ON u.id = cr.assignee_id
WHERE rm.module_id = ANY($1::uuid[])
  AND cr.status IN ('IN_SCOPE_PLACEHOLDER')
  AND ($2::uuid IS NULL OR cr.id <> $2::uuid)
ORDER BY cr.seq`.replace("'IN_SCOPE_PLACEHOLDER'", "'IN_SPRINT', 'APPROVED'");

/** Turns the rows of query N1 into an impact: all modules, and the frozen ones among them. */
export function summarizeImpact(
  rows: { id: string; name: string; frozen: boolean | null }[],
): Impact {
  const modules = rows.map((row) => ({ id: row.id, name: row.name, frozen: row.frozen === true }));
  return { modules, blockers: modules.filter((m) => m.frozen) };
}

/** Runs N1: the affected modules of a request and its blockers. */
export async function affectedModules(read: CypherRead, requestId: string): Promise<Impact> {
  const rows = await read(AFFECTED_MODULES_CYPHER, { requestId });
  return summarizeImpact(rows as { id: string; name: string; frozen: boolean | null }[]);
}

/** Runs N2: the modules that are affected by both requests. */
export async function commonDependents(
  read: CypherRead,
  requestA: string,
  requestB: string,
): Promise<{ id: string; name: string }[]> {
  const rows = await read(COMMON_DEPENDENTS_CYPHER, { requestA, requestB });
  return rows as { id: string; name: string }[];
}

/** Runs N3: the requests in progress that touch one of the modules (optionally without one request). */
export async function openWorkOnModules(
  pool: Pool,
  moduleIds: string[],
  excludeRequestId: string | null = null,
): Promise<OpenWork[]> {
  const result = await pool.query<OpenWork>(OPEN_WORK_SQL, [moduleIds, excludeRequestId]);
  return result.rows;
}