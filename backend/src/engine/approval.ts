import Redis from 'ioredis';
import { Pool } from 'pg';
import { tryInvalidateDecision } from './decision-cache';
import { INSERT_DECISION_SQL, decisionParams } from './decision-store';

/** Thrown when the target change request UUID does not exist in PostgreSQL. */
export class RequestNotFoundError extends Error {
  constructor(readonly requestId: string) {
    super(`Change request not found: ${requestId}`);
    this.name = 'RequestNotFoundError';
  }
}

/** Thrown when a change request is not in an approvable workflow state (`NEEDS_TRIAGE` or `NEEDS_ACTION`). */
export class NotApprovableError extends Error {
  constructor(
    readonly requestId: string,
    readonly status: string,
  ) {
    super(`Request ${requestId} cannot be approved in status ${status}`);
    this.name = 'NotApprovableError';
  }
}

/** Thrown when the monthly `retainer_budget` was concurrently modified (`version` mismatch). */
export class VersionConflictError extends Error {
  constructor(
    readonly expectedVersion: number,
    readonly currentVersion: number,
  ) {
    super(`Budget version conflict: expected v${expectedVersion}, current v${currentVersion}`);
    this.name = 'VersionConflictError';
  }
}

/** Thrown when the monthly `retainer_budget` lacks enough `remaining_hours` to cover the request. */
export class InsufficientHoursError extends Error {
  constructor(
    readonly requestedHours: number,
    readonly remainingHours: number,
  ) {
    super(`Not enough retainer hours: requested ${requestedHours}, remaining ${remainingHours}`);
    this.name = 'InsufficientHoursError';
  }
}

/** Parameters required to manually approve a change request and reserve retainer hours. */
export interface ApproveInput {
  requestId: string;
  budgetId: string;
  /** Optimistic-locking version of `retainer_budget` observed by the approver. */
  expectedVersion: number;
  /** Confirmed effort estimate in hours (must be a positive multiple of `0.5`). */
  hours: number;
  userId: string;
}

/** Outcome returned after a manual approval commits to PostgreSQL. */
export interface ApproveResult {
  requestId: string;
  hours: number;
  remainingHours: number;
  version: number;
  /** `true` when the manual approval overrode a non-`IN_SCOPE` engine verdict. */
  isOverride: boolean;
}
// If these values of the change_request.status are, the system marks the request as approvable
const APPROVABLE_STATUSES = new Set(['NEEDS_TRIAGE', 'NEEDS_ACTION']);

/**
 * Approves a change request inside a single ACID transaction:
 * 1. Acquires a pessimistic `FOR UPDATE` row lock on `change_request` to prevent duplicate approvals.
 * 2. Deducts hours from `retainer_budget` using optimistic locking (`version = expectedVersion`).
 * 3. Persists the `hours_reservation`, `MANUAL_APPROVAL` decision revision, `APPROVED` status, and `audit_log`.
 */
export async function approveRequest(pool: Pool, input: ApproveInput): Promise<ApproveResult> {
  if (input.hours <= 0 || (input.hours * 2) % 1 !== 0) {
    throw new RangeError('hours must be a positive multiple of 0.5');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1) lock the request row, so the same request cannot be approved twice at once
    const req = await client.query<{ project_id: string; status: string }>(
      'SELECT project_id, status::text AS status FROM change_request WHERE id = $1 FOR UPDATE',
      [input.requestId],
    );
    const request = req.rows[0];
    if (!request) throw new RequestNotFoundError(input.requestId);
    if (!APPROVABLE_STATUSES.has(request.status)) {
      throw new NotApprovableError(input.requestId, request.status);
    }

    // 2) optimistic lock on the retainer budget: version check + enough remaining hours
    const upd = await client.query<{ remaining_hours: number; version: number }>(
      `UPDATE retainer_budget
          SET remaining_hours = remaining_hours - $1, version = version + 1
        WHERE id = $2 AND project_id = $3 AND version = $4 AND remaining_hours >= $1
        RETURNING remaining_hours::float8 AS remaining_hours, version`,
      [input.hours, input.budgetId, request.project_id, input.expectedVersion],
    );

    if (upd.rowCount === 0) {
      // Find out why: a stale version means a concurrent change, otherwise the budget is too small.
      const cur = await client.query<{ remaining_hours: number; version: number }>(
        `SELECT remaining_hours::float8 AS remaining_hours, version
           FROM retainer_budget WHERE id = $1 AND project_id = $2`,
        [input.budgetId, request.project_id],
      );
      const budget = cur.rows[0];
      if (!budget) {
        throw new Error(`Budget ${input.budgetId} does not belong to the project of this request`);
      }
      if (budget.version !== input.expectedVersion) {
        throw new VersionConflictError(input.expectedVersion, budget.version);
      }
      throw new InsufficientHoursError(input.hours, budget.remaining_hours);
    }
    const after = upd.rows[0];

    // 3) the manual approval overrides every engine verdict other than IN_SCOPE
    const latest = await client.query<{ verdict: string }>(
      `SELECT verdict::text AS verdict FROM decision
        WHERE request_id = $1 ORDER BY revision DESC LIMIT 1`,
      [input.requestId],
    );
    const isOverride = (latest.rows[0]?.verdict ?? null) !== 'IN_SCOPE';

    // 4) reservation, decision, status and audit log, all in the same transaction
    await client.query(
      'INSERT INTO hours_reservation (request_id, budget_id, hours) VALUES ($1, $2, $3)',
      [input.requestId, input.budgetId, input.hours],
    );
    await client.query(
      INSERT_DECISION_SQL,
      decisionParams({
        requestId: input.requestId,
        verdict: 'IN_SCOPE',
        reasonCodes: ['MANUAL_APPROVAL'],
        signals: { approvedHours: input.hours, budgetVersionAfter: after.version },
        decidedBy: input.userId,
        isOverride,
      }),
    );
    await client.query(
      `UPDATE change_request
          SET status = 'APPROVED', estimated_hours = $2, updated_at = now()
        WHERE id = $1`,
      [input.requestId, input.hours],
    );
    await client.query(
      `INSERT INTO audit_log (project_id, request_id, actor_id, action, details)
       VALUES ($1, $2, $3, 'APPROVE_REQUEST', $4::jsonb)`,
      [
        request.project_id,
        input.requestId,
        input.userId,
        JSON.stringify({
          hours: input.hours,
          budgetId: input.budgetId,
          versionBefore: input.expectedVersion,
          versionAfter: after.version,
          isOverride,
        }),
      ],
    );

    await client.query('COMMIT');
    return {
      requestId: input.requestId,
      hours: input.hours,
      remainingHours: after.remaining_hours,
      version: after.version,
      isOverride,
    };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** Approves, then drops the cached (Redis) decision of the request (after the commit). */
export interface ApproveAndRefreshResult extends ApproveResult {
  cacheInvalidated: boolean;
  cacheError?: string;
}

/**
 * Commits the manual approval in PostgreSQL and then invalidates the cached decision in Redis.
 * A cache failure is reported in the result, it never turns a committed approval into an error.
 * Recovery: call invalidateDecision again; do NOT repeat the approval.
 */
export async function approveAndRefreshCache(
  pool: Pool,
  redis: Redis,
  input: ApproveInput,
): Promise<ApproveAndRefreshResult> {
  const result = await approveRequest(pool, input);
  const invalidation = await tryInvalidateDecision(redis, input.requestId);
  // Note: other open requests of the project may now exceed the remaining hours;
  // re-triaging them is a separate step.
  return { ...result, cacheInvalidated: invalidation.ok, cacheError: invalidation.error };
}