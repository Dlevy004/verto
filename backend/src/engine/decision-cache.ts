import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { StoredDecision, loadLatestDecision } from './decision-store';

/** Time-to-live (5 minutes) for cached decision payloads in Redis. */
export const DECISION_TTL_SECONDS = 300;
/** Time-to-live (24 hours) for per-request cache generation counters. */
export const GENERATION_TTL_SECONDS = 86_400;
/** Lease duration (30 seconds) for distributed per-request triage locks. */
export const LOCK_TTL_MS = 30_000;

/** Redis key storing the JSON-serialized latest decision for a request. */
export const decisionKey = (requestId: string) => `request:${requestId}:decision`;
/** Redis key storing the monotonic generation counter used to fence stale cache fills. */
export const generationKey = (requestId: string) => `request:${requestId}:gen`;
/** Redis key storing the owner token of an active triage lock. */
export const lockKey = (requestId: string) => `triage_lock:${requestId}`;

/** A cached copy of the latest decision row; it keeps the source id and the refresh time. */
export interface CachedDecision {
  verdict: string;
  revision: number;
  reason_codes: string[];
  signals: unknown;
  decided_by: string;
  is_override: boolean;
  /** ISO-8601 timestamp when the decision row was created in PostgreSQL. */
  decided_at: string;
  /** Change request UUID (`change_request.id`). */
  source_id: string;
  /** ISO-8601 timestamp when this cache entry was serialized. */
  refreshed_at: string;
}

/** Result of a cache-aside decision lookup indicating whether Redis or PostgreSQL served the row. */
export interface DecisionRead {
  decision: CachedDecision | null;
  source: 'cache' | 'postgres';
  /** `true` if the entry is currently in Redis (either hit directly or published on miss). */
  cached: boolean;
}

/** Converts a PostgreSQL `StoredDecision` row into a JSON-ready `CachedDecision` payload. */
export function toCachedDecision(stored: StoredDecision): CachedDecision {
  return {
    verdict: stored.verdict,
    revision: stored.revision,
    reason_codes: stored.reason_codes,
    signals: stored.signals,
    decided_by: stored.decided_by,
    is_override: stored.is_override,
    decided_at: stored.created_at.toISOString(),
    source_id: stored.request_id,
    refreshed_at: new Date().toISOString(),
  };
}

// Publishes the entry only if the generation did not change since the reader noted it.
const FENCED_FILL_SCRIPT = `
  local generation = redis.call('get', KEYS[1]) or '0'
  if generation == ARGV[1] then
    redis.call('set', KEYS[2], ARGV[2], 'EX', ARGV[3])
    return 1
  end
  return 0`;

// Bumps the generation (which fences in-flight fills) and deletes the cached value atomically.
const INVALIDATE_SCRIPT = `
  redis.call('incr', KEYS[1])
  redis.call('expire', KEYS[1], ARGV[1])
  redis.call('del', KEYS[2])
  return 1`;

/** Reads the current cache generation for `requestId` (defaults to `'0'` when unset). */
export async function readGeneration(redis: Redis, requestId: string): Promise<string> {
  return (await redis.get(generationKey(requestId))) ?? '0';
}

/**
 * Atomically writes `entry` into Redis only if `requestId`'s generation still matches `generation`.
 * Returns `false` when a concurrent invalidation occurred after `generation` was read.
 */
export async function fillDecisionCache(
  redis: Redis,
  requestId: string,
  generation: string,
  entry: CachedDecision,
): Promise<boolean> {
  const published = await redis.eval(
    FENCED_FILL_SCRIPT,
    2,
    generationKey(requestId),
    decisionKey(requestId),
    generation,
    JSON.stringify(entry),
    String(DECISION_TTL_SECONDS),
  );
  return published === 1;
}

/**
 * Cache-aside decision lookup: checks Redis first, falls back to PostgreSQL on a miss,
 * and populates Redis via a generation-fenced write with a `DECISION_TTL_SECONDS` expiry.
 */
export async function getDecision(
  redis: Redis,
  pool: Pool,
  requestId: string,
): Promise<DecisionRead> {
  const raw = await redis.get(decisionKey(requestId));
  if (raw) {
    return { decision: JSON.parse(raw) as CachedDecision, source: 'cache', cached: true };
  }

  // Note the generation BEFORE the database read: an invalidation in between bumps it,
  // and the fill below is rejected instead of publishing an older value.
  const generation = await readGeneration(redis, requestId);
  const stored = await loadLatestDecision(pool, requestId);
  if (!stored) return { decision: null, source: 'postgres', cached: false };

  const entry = toCachedDecision(stored);
  const cached = await fillDecisionCache(redis, requestId, generation, entry);
  return { decision: entry, source: 'postgres', cached };
}

/**
 * Atomically increments the request's generation counter and deletes its cached decision.
 * Must be called AFTER the PostgreSQL transaction commits on every decision-mutating path.
 */
export async function invalidateDecision(redis: Redis, requestId: string): Promise<void> {
  await redis.eval(
    INVALIDATE_SCRIPT,
    2,
    generationKey(requestId),
    decisionKey(requestId),
    String(GENERATION_TTL_SECONDS),
  );
}

/** Outcome of a best-effort post-commit cache invalidation attempt. */
export interface InvalidationOutcome {
  ok: boolean;
  error?: string;
}

/**
 * Non-throwing wrapper around `invalidateDecision` for post-commit code paths.
 * Ensures a transient Redis failure never surfaces as a failed database transaction.
 */
export async function tryInvalidateDecision(
  redis: Redis,
  requestId: string,
): Promise<InvalidationOutcome> {
  try {
    await invalidateDecision(redis, requestId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Scans and deletes all cached decision entries and generation counters in Redis. */
export async function clearDecisionCache(redis: Redis): Promise<number> {
  let deleted = 0;
  for (const pattern of ['request:*:decision', 'request:*:gen']) {
    const stream = redis.scanStream({ match: pattern, count: 200 });
    for await (const keys of stream as unknown as AsyncIterable<string[]>) {
      if (keys.length > 0) deleted += await redis.del(...keys);
    }
  }
  return deleted;
}

/**
 * Attempts to acquire a mutually exclusive triage lock for `requestId` (`LOCK_TTL_MS`).
 * Returns a unique owner UUID token on success, or `null` if another worker holds the lock.
 */
export async function acquireTriageLock(redis: Redis, requestId: string): Promise<string | null> {
  const token = randomUUID();
  const ok = await redis.set(lockKey(requestId), token, 'PX', LOCK_TTL_MS, 'NX');
  return ok === 'OK' ? token : null;
}

// Only the owner may release the lock: compare the token and delete atomically.
const RELEASE_SCRIPT = `
  if redis.call('get', KEYS[1]) == ARGV[1] then
    return redis.call('del', KEYS[1])
  else
    return 0
  end`;

export async function releaseTriageLock(
  redis: Redis,
  requestId: string,
  token: string,
): Promise<boolean> {
  const released = await redis.eval(RELEASE_SCRIPT, 1, lockKey(requestId), token);
  return released === 1;
}

/**
 * Fills the decision cache for the given projects, so the cache holds real entries after a seed.
 * Every entry keeps the normal TTL: the cache stays a copy of the decision table.
 * Returns the number of decisions that are in the cache after the call: cache hits and successful
 * fills. A fill that was rejected (an invalidation came in between) is not counted.
 */
export async function warmDecisionCache(
  redis: Redis,
  pool: Pool,
  projectIds: string[],
): Promise<number> {
  const requests = await pool.query<{ request_id: string }>(
    `SELECT DISTINCT d.request_id
       FROM decision d JOIN change_request cr ON cr.id = d.request_id
      WHERE cr.project_id = ANY($1::uuid[])`,
    [projectIds],
  );

  let cached = 0;
  for (const row of requests.rows) {
    const read = await getDecision(redis, pool, row.request_id);
    if (read.cached) cached++;
  }
  return cached;
}