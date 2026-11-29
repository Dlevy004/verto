import { Pool } from 'pg';

/** Represents a saved decision row loaded from PostgreSQL. */
export interface StoredDecision {
  id: string;
  request_id: string;
  revision: number;
  verdict: string;
  reason_codes: string[];
  signals: unknown;
  decided_by: string;
  is_override: boolean;
  created_at: Date;
}

/** Input data needed to save a new decision revision. */
export interface NewDecision {
  requestId: string;
  verdict: string;
  reasonCodes: string[];
  signals: unknown;
  /** Who made the decision: `'ENGINE'` or a user ID. */
  decidedBy: string;
  isOverride?: boolean;
}

/** Metadata returned after a new decision row is inserted. */
export interface SavedDecision {
  id: string;
  revision: number;
  created_at: Date;
}

// Calculates the next revision number inside the INSERT query.
// Safe from race conditions only when the caller holds the request row lock (FOR UPDATE).
export const INSERT_DECISION_SQL = `
  INSERT INTO decision
    (request_id, revision, verdict, reason_codes, signals, decided_by, is_override)
  VALUES (
    $1,
    (SELECT COALESCE(MAX(revision), 0) + 1 FROM decision WHERE request_id = $1),
    $2::verdict_status, $3::text[], $4::jsonb, $5, $6
  )
  RETURNING id, revision, created_at`;

/** Builds the ordered parameter array for `INSERT_DECISION_SQL`. */
export const decisionParams = (d: NewDecision): unknown[] => [
  d.requestId,
  d.verdict,
  d.reasonCodes,
  JSON.stringify(d.signals),
  d.decidedBy,
  d.isOverride ?? false,
];

/**
 * Inserts a new decision while holding a lock on the `change_request` row
 * (the same lock used by `approval.ts`), so writes for one request happen one by one.
 * If `expectedRevision` is given, it only saves when that revision is still the latest;
 * otherwise the data is outdated and the function returns `null`.
 */
async function insertDecision(
  pool: Pool,
  decision: NewDecision,
  expectedRevision: number | null,
): Promise<SavedDecision | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT 1 FROM change_request WHERE id = $1 FOR UPDATE', [decision.requestId]);

    if (expectedRevision !== null) {
      const cur = await client.query<{ revision: number }>(
        'SELECT COALESCE(MAX(revision), 0)::int AS revision FROM decision WHERE request_id = $1',
        [decision.requestId],
      );
      if (cur.rows[0].revision !== expectedRevision) {
        await client.query('ROLLBACK');
        return null;
      }
    }

    const r = await client.query<SavedDecision>(INSERT_DECISION_SQL, decisionParams(decision));
    await client.query('COMMIT');
    return r.rows[0];
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** Saves a decision without checking the current revision (used in demos and scripts). */
export async function saveDecision(pool: Pool, decision: NewDecision): Promise<SavedDecision> {
  return (await insertDecision(pool, decision, null)) as SavedDecision;
}

/**
 * Saves a decision only if no newer revision was added since `baseRevision`.
 * Returns `null` if another decision won the race.
 */
export function saveDecisionIfCurrent(
  pool: Pool,
  decision: NewDecision,
  baseRevision: number,
): Promise<SavedDecision | null> {
  return insertDecision(pool, decision, baseRevision);
}

/** Returns the latest revision number for a request, or `0` if no decision exists yet. */
export async function loadLatestRevision(pool: Pool, requestId: string): Promise<number> {
  const r = await pool.query<{ revision: number }>(
    'SELECT COALESCE(MAX(revision), 0)::int AS revision FROM decision WHERE request_id = $1',
    [requestId],
  );
  return r.rows[0].revision;
}

/** Loads the most recent decision row for a request (highest revision number). */
export async function loadLatestDecision(
  pool: Pool,
  requestId: string,
): Promise<StoredDecision | null> {
  const r = await pool.query<StoredDecision>(
    `SELECT id, request_id, revision, verdict::text AS verdict, reason_codes, signals,
            decided_by, is_override, created_at
     FROM decision
     WHERE request_id = $1
     ORDER BY revision DESC
     LIMIT 1`,
    [requestId],
  );
  return r.rows[0] ?? null;
}