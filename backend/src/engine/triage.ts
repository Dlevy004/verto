import Redis from 'ioredis';
import { Db } from 'mongodb';
import { acquireTriageLock, releaseTriageLock, tryInvalidateDecision } from './decision-cache';
import { loadLatestRevision, saveDecisionIfCurrent } from './decision-store';
import { EngineDeps, Evaluation, evaluateRequest, loadRequestInput } from './signals';

/** Dependencies needed to run the full triage workflow across all five databases. */
export interface TriageDeps extends EngineDeps {
  mongo: Db;
  redis: Redis;
}

/** Possible results of a triage run for one change request. */
export type TriageOutcome =
  /** Another worker is already checking this request. */
  | { status: 'busy' }
  /** A newer decision (for example, a manual approval) was saved while this check was running. */
  | { status: 'superseded' }
  /** The engine finished the check and saved a new decision revision. */
  | {
      status: 'decided';
      decisionId: string;
      revision: number;
      evaluation: Evaluation;
      cacheInvalidated: boolean;
    };

/**
 * Runs the full automated check for one change request:
 * Lock -> read all five databases -> save safely -> clear cache -> unlock.
 *
 * The Redis lock only stops duplicate work. Data safety comes from `saveDecisionIfCurrent`:
 * it saves the decision only if no newer decision was added since this run started.
 */
export async function triageRequest(deps: TriageDeps, requestId: string): Promise<TriageOutcome> {
  const token = await acquireTriageLock(deps.redis, requestId);
  if (!token) return { status: 'busy' };

  try {
    const baseRevision = await loadLatestRevision(deps.pool, requestId);
    const input = await loadRequestInput(deps.pool, deps.mongo, requestId);
    const evaluation = await evaluateRequest(deps, input);

    const saved = await saveDecisionIfCurrent(
      deps.pool,
      {
        requestId,
        verdict: evaluation.result.verdict,
        reasonCodes: evaluation.result.reasonCodes,
        // Save the thresholds next to the signals so we can explain and tune decisions later
        signals: { signals: evaluation.signals, detail: evaluation.detail, config: deps.config },
        decidedBy: 'ENGINE',
      },
      baseRevision,
    );
    if (!saved) return { status: 'superseded' };

    const invalidation = await tryInvalidateDecision(deps.redis, requestId);
    return {
      status: 'decided',
      decisionId: saved.id,
      revision: saved.revision,
      evaluation,
      cacheInvalidated: invalidation.ok,
    };
  } finally {
    await releaseTriageLock(deps.redis, requestId, token);
  }
}