import { GraphSyncResult, CypherTransaction, syncGraph } from '../graph/graph-sync';
import { TriageDeps, TriageOutcome, triageRequest } from '../engine/triage';
import { VectorSyncResult, syncVectors } from '../vectors/vector-sync';

/** The connections that the refresh needs. */
export interface RefreshDeps extends TriageDeps {
  runTx: CypherTransaction;
}

/** What the refresh did. */
export interface RefreshResult {
  projectId: string;
  graph: GraphSyncResult;
  vectors: VectorSyncResult;
  triage: TriageOutcome;
}

/**
 * Refreshes every derived copy after the source record of a request changed.
 * The order matters: first the graph and the vectors (the engine reads them), then a new
 * decision from the fresh copies, which also drops the cached decision of the request.
 * The graph and the vectors are rebuilt for the whole project: this keeps the code simple,
 * and a project is small (28 vectors in the demo data). A single-request refresh would be an optimization.
 */
export async function refreshRequestCopies(
  deps: RefreshDeps,
  requestId: string,
): Promise<RefreshResult> {
  const project = await deps.pool.query<{ project_id: string }>(
    'SELECT project_id FROM change_request WHERE id = $1',
    [requestId],
  );
  if (!project.rows[0]) throw new Error(`Change request not found: ${requestId}`);
  const projectId = project.rows[0].project_id;

  const graph = await syncGraph(deps.pool, deps.runTx, [projectId]);
  const vectors = await syncVectors(deps.pool, deps.mongo, deps.qdrant, [projectId]);
  const triage = await triageRequest(deps, requestId);

  return { projectId, graph, vectors, triage };
}