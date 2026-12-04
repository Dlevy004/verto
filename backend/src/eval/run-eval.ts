import { QdrantClient } from '@qdrant/js-client-rest';
import { Pool } from 'pg';
import { embed } from '../embeddings/embedder';
import { DecisionConfig, ReasonCode, Verdict, decide } from '../engine/decide';
import { EngineDeps } from '../engine/signals';
import { searchPassagesPg, searchPassagesQdrant } from '../vectors/vector-search';
import { CollectedCase, collectCaseSignals } from './collect';
import { projectRef } from './fixture-refs';
import { DecisionCase, DuplicatePair, PassageLabel } from './frozen';
import {
    ScoredPair,
    ThresholdResult,
    confusionMatrix,
    evaluateThreshold,
    mean,
    recallAtK,
    reciprocalRank,
    sweepThresholds,
} from './metrics';

/** All possible decision verdicts in fixed display order. */
export const VERDICTS = ['IN_SCOPE', 'SCOPE_CREEP', 'REQUIRES_ALIGNMENT', 'REJECTED'] as const;

/** Default remaining hours for scenarios that do not test retainer budget limits. */
const PLENTY_OF_HOURS = 100;

/** Number of top passage results retrieved when computing ranking metrics. */
const RANKING_DEPTH = 10;

/** Cutoff rank `K` used for `Recall@K` and top-hit summaries. */
const RECALL_K = 5;

/** Formats a title and body using the same layout as vector indexing (`vector-sync.ts`). */
const textOf = (t: { title: string; body: string }) => `${t.title}\n${t.body}`;

/** Computes the dot product of two normalized embedding vectors (cosine similarity). */
const dot = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i], 0);

/** Rounds a number to 4 decimal places for clean report output. */
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

// ---------------------------------------------------------------- decisions

/** Evaluation outcome and extracted signals for a single frozen decision test case. */
export interface CaseResult {
    id: string;
    expected: { verdict: Verdict; reason: ReasonCode };
    actual: { verdict: Verdict; reason: ReasonCode };
    verdictOk: boolean;
    reasonOk: boolean;
    signals: {
        scopeSim: number | null;
        scopeKind: string | null;
        scopePassageId: string | null;
        dupSim: number | null;
        affectedModules: number;
        blockers: number;
        estHours: number;
        remainingHours: number;
    };
    note: string;
}

/** Aggregated accuracy metrics, confusion matrix, and case details for the decision suite. */
export interface DecisionReport {
    total: number;
    verdictCorrect: number;
    verdictAccuracy: number;
    reasonCorrect: number;
    reasonAccuracy: number;
    confusion: Record<Verdict, Record<Verdict, number>>;
    byRule: { reason: string; total: number; correct: number }[];
    /** Share of cases where pgvector and Qdrant return the same non-empty top-1 contract passage. */
    vectorStoreAgreement: number;
    cases: CaseResult[];
}

/**
 * Evaluates the decision engine against all frozen decision cases.
 * Resolves fixture company/module names to seeded IDs and records verdict and rule accuracy.
 */
export async function runDecisionEval(
    deps: EngineDeps,
    cases: DecisionCase[],
): Promise<DecisionReport> {
    const results: CaseResult[] = [];
    let agreeing = 0;

    for (const c of cases) {
        const ref = projectRef(c.project);
        const input: RequestInput = {
            projectId: ref.id,
            type: c.type,
            title: c.title,
            body: c.body,
            moduleIds: c.modules.map((name) => moduleId(ref, name)),
            createdAt: new Date(),
            regressionOfDelivered: c.regressionOfDelivered === true,
            remainingHoursOverride: c.remainingHours ?? PLENTY_OF_HOURS,
        };

        const ev = await evaluateRequest(deps, input);
        const shadow = (ev.detail.vector as { shadow: { sameTop1: boolean } }).shadow;
        if (ev.signals.scopePassageId !== null && shadow.sameTop1) agreeing++;

        const actual = { verdict: ev.result.verdict, reason: ev.result.reasonCodes[0] };
        results.push({
            id: c.id,
            expected: c.expected,
            actual,
            verdictOk: actual.verdict === c.expected.verdict,
            reasonOk: actual.reason === c.expected.reason,
            signals: {
                scopeSim: ev.signals.scopeSim === null ? null : r4(ev.signals.scopeSim),
                scopeKind: ev.signals.scopeKind,
                scopePassageId: ev.signals.scopePassageId,
                dupSim: ev.signals.dupSim === null ? null : r4(ev.signals.dupSim),
                affectedModules: ev.signals.affectedModules,
                blockers: ev.signals.blockers,
                estHours: ev.signals.estHours,
                remainingHours: ev.signals.remainingHours,
            },
            note: c.note,
        });
    }

    const verdictCorrect = results.filter((r) => r.verdictOk).length;
    const reasonCorrect = results.filter((r) => r.reasonOk).length;

    const rules = new Map<string, { total: number; correct: number }>();
    for (const r of results) {
        const entry = rules.get(r.expected.reason) ?? { total: 0, correct: 0 };
        entry.total++;
        if (r.verdictOk && r.reasonOk) entry.correct++;
        rules.set(r.expected.reason, entry);
    }

    return {
        total: results.length,
        verdictCorrect,
        verdictAccuracy: verdictCorrect / results.length,
        reasonCorrect,
        reasonAccuracy: reasonCorrect / results.length,
        confusion: confusionMatrix(
            VERDICTS,
            results.map((r) => ({ expected: r.expected.verdict, actual: r.actual.verdict })),
        ),
        byRule: [...rules.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([reason, v]) => ({ reason, ...v })),
        vectorStoreAgreement: agreeing / results.length,
        cases: results,
    };
}

// ---------------------------------------------------------------- retrieval

/** Ranking quality report comparing pgvector and Qdrant on contract passage search. */
export interface RetrievalReport {
    recallK: number;
    rankingDepth: number;
    pgvector: { recallAt5: number; mrr: number };
    qdrant: { recallAt5: number; mrr: number };
    requests: { id: string; relevant: string[]; pgvectorTop5: string[]; qdrantTop5: string[] }[];
}

/** Loads all contract passage IDs of a project in deterministic UUID order. */
async function loadPassageIds(pool: Pool, projectId: string): Promise<string[]> {
    const r = await pool.query<{ id: string }>(
        `SELECT cp.id FROM contract_passage cp
           JOIN contract c ON c.id = cp.contract_id
          WHERE c.project_id = $1
          ORDER BY cp.id`,
        [projectId],
    );
    return r.rows.map((row) => row.id);
}

/**
 * Evaluates semantic contract passage retrieval on both pgvector and Qdrant.
 * Maps 1-based fixture passage positions to database IDs and computes `Recall@5` and `MRR`.
 */
export async function runRetrievalEval(
    pool: Pool,
    qdrant: QdrantClient,
    labels: PassageLabel[],
): Promise<RetrievalReport> {
    const vectors = await embed(labels.map(textOf));
    const passageIds = new Map<string, string[]>();

    const pg = { recall: [] as number[], rr: [] as number[] };
    const qd = { recall: [] as number[], rr: [] as number[] };
    const requests: RetrievalReport['requests'] = [];

    for (const [i, label] of labels.entries()) {
        const ref = projectRef(label.project);
        if (!passageIds.has(ref.id)) passageIds.set(ref.id, await loadPassageIds(pool, ref.id));
        const ids = passageIds.get(ref.id) as string[];

        // Labels hold 1-based positions in the contract of the project.
        const relevant = label.relevant.map((position) => {
            const id = ids[position - 1];
            if (!id) {
                throw new Error(`${label.id}: passage ${position} does not exist in ${label.project}`);
            }
            return id;
        });

        const pgRanked = (await searchPassagesPg(pool, vectors[i], ref.id, RANKING_DEPTH)).map(
            (h) => h.id,
        );
        const qdRanked = (
            await searchPassagesQdrant(pool, qdrant, vectors[i], ref.id, RANKING_DEPTH)
        ).map((h) => h.id);

        pg.recall.push(recallAtK(relevant, pgRanked, RECALL_K));
        pg.rr.push(reciprocalRank(relevant, pgRanked));
        qd.recall.push(recallAtK(relevant, qdRanked, RECALL_K));
        qd.rr.push(reciprocalRank(relevant, qdRanked));

        requests.push({
            id: label.id,
            relevant,
            pgvectorTop5: pgRanked.slice(0, RECALL_K),
            qdrantTop5: qdRanked.slice(0, RECALL_K),
        });
    }

    return {
        recallK: RECALL_K,
        rankingDepth: RANKING_DEPTH,
        pgvector: { recallAt5: mean(pg.recall), mrr: mean(pg.rr) },
        qdrant: { recallAt5: mean(qd.recall), mrr: mean(qd.rr) },
        requests,
    };
}

// --------------------------------------------------------------- duplicates

/** Duplicate similarity evaluation report across configured and swept thresholds. */
export interface DuplicateReport {
    pairs: number;
    configuredThreshold: number;
    atConfiguredThreshold: ThresholdResult;
    /** Best F1 across the sweep (informational only; no tuning happens in the baseline). */
    bestF1: ThresholdResult;
    sweep: ThresholdResult[];
    misclassified: { id: string; sim: number; duplicate: boolean; note: string }[];
}

/**
 * Scores every labelled pair by cosine similarity and measures the duplicate detection:
 * at the configured threshold and over a sweep of thresholds.
 */
export async function runDuplicateEval(
  pairs: DuplicatePair[],
  thetaDup: number,
): Promise<DuplicateReport> {
  const vectors = await embed(pairs.flatMap((p) => [textOf(p.a), textOf(p.b)]));

  // The vectors are normalized, so the dot product is the cosine similarity.
  // The raw value is kept for the classification: rounding could move a pair over the threshold.
  const scored: (ScoredPair & { note: string })[] = pairs.map((p, i) => ({
    id: p.id,
    sim: dot(vectors[2 * i], vectors[2 * i + 1]),
    duplicate: p.duplicate,
    note: p.note,
  }));

  const sweep = sweepThresholds(scored);
  const bestF1 = sweep.reduce((best, s) => (s.f1 > best.f1 ? s : best), sweep[0]);

  return {
    pairs: scored.length,
    configuredThreshold: thetaDup,
    atConfiguredThreshold: evaluateThreshold(scored, thetaDup),
    bestF1,
    sweep,
    // Rounding is only for display.
    misclassified: scored
      .filter((p) => p.sim >= thetaDup !== p.duplicate)
      .map(({ id, sim, duplicate, note }) => ({ id, sim: r4(sim), duplicate, note })),
  };
}