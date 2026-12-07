import { QdrantClient } from '@qdrant/js-client-rest';
import { Pool } from 'pg';
import { QDRANT_COLLECTION } from './vector-sync';

/** A contract passage with the business data that is joined to it. */
export interface JoinedPassage {
  id: string;
  kind: string;
  text: string;
  contract: string;
  project: string;
  remainingHours: number | null;
  sim: number;
}

/** The PostgreSQL columns of a joined passage (the same in both variants). */
const JOINED_COLUMNS = `
  cp.id, cp.kind, left(cp.text, 90) AS text, c.title AS contract, p.name AS project,
  rb.remaining_hours::float8 AS remaining_hours`;

/** The business tables that belong to a passage. */
const JOINED_TABLES = `
  JOIN contract c ON c.id = cp.contract_id
  JOIN project p ON p.id = c.project_id
  LEFT JOIN retainer_budget rb
    ON rb.project_id = p.id AND rb.period = date_trunc('month', now())::date`;

/**
 * pgvector: the vector search and the business tables in ONE SQL statement.
 * The nearest passages, their contract, project and the hours left in the retainer.
 */
export const PG_JOIN_SQL = `
SELECT ${JOINED_COLUMNS},
       1 - (e.embedding <=> $1::vector) AS sim
FROM doc_embedding e
JOIN contract_passage cp ON cp.id = e.id
${JOINED_TABLES}
WHERE e.doc_type = 'contract_passage' AND p.id = $2
ORDER BY e.embedding <=> $1::vector
LIMIT $3`;

/** The row of a joined query, as PostgreSQL returns it. */
interface JoinedRow {
  id: string;
  kind: string;
  text: string;
  contract: string;
  project: string;
  remaining_hours: number | null;
  sim?: number;
}

/** Converts a database row to a joined passage. */
function toJoined(row: JoinedRow, sim: number): JoinedPassage {
  return {
    id: row.id,
    kind: row.kind,
    text: row.text,
    contract: row.contract,
    project: row.project,
    remainingHours: row.remaining_hours,
    sim,
  };
}

/** The result of one variant and the number of database round trips it needed. */
export interface JoinedResult {
  rows: JoinedPassage[];
  statements: number;
}

/** pgvector variant: one SQL statement does the search and the joins. */
export async function joinedPassagesPg(
  pool: Pool,
  vector: number[],
  projectId: string,
  k: number,
): Promise<JoinedResult> {
  const result = await pool.query<JoinedRow>(PG_JOIN_SQL, [`[${vector.join(',')}]`, projectId, k]);
  return { rows: result.rows.map((row) => toJoined(row, row.sim ?? 0)), statements: 1 };
}

/**
 * Qdrant variant: the vector store knows nothing about the business tables, so the search
 * is one request and the joined data comes from a second PostgreSQL statement.
 */
export async function joinedPassagesQdrant(
  pool: Pool,
  qdrant: QdrantClient,
  vector: number[],
  projectId: string,
  k: number,
): Promise<JoinedResult> {
  const found = await qdrant.query(QDRANT_COLLECTION, {
    query: vector,
    limit: k,
    with_payload: true,
    filter: {
      must: [
        { key: 'project_id', match: { value: projectId } },
        { key: 'doc_type', match: { value: 'contract_passage' } },
      ],
    },
  });
  const scored = found.points.map((p) => ({
    id: (p.payload as { text_id: string }).text_id,
    sim: p.score,
  }));
  if (scored.length === 0) return { rows: [], statements: 1 };

  const result = await pool.query<JoinedRow>(
    `SELECT ${JOINED_COLUMNS}
     FROM contract_passage cp
     ${JOINED_TABLES}
     WHERE cp.id = ANY($1::text[])`,
    [scored.map((s) => s.id)],
  );
  const byId = new Map(result.rows.map((row) => [row.id, row]));
  const rows = scored.flatMap((s) => {
    const row = byId.get(s.id);
    return row ? [toJoined(row, s.sim)] : [];
  });
  return { rows, statements: 2 };
}