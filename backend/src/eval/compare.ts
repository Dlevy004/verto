import { DecisionConfig } from '../engine/decide';
import { EvalReport } from './report';
import { CaseResult } from './run-eval';

/** What happened to one test case between two runs. */
export type ChangeKind = 'fixed' | 'broken' | 'still-wrong' | 'still-right';

/**
 * The failure classes of the baseline run. They come from the manual analysis of the 15
 * failures of results/baseline.json and group the cases by their cause.
 */
export const BASELINE_FAILURE_CLASSES: Record<string, string[]> = {
  'Scope threshold too high': ['dc-01', 'dc-05', 'dc-14', 'dc-15', 'dc-24', 'dc-28'],
  'Exclusion not found': ['dc-03', 'dc-12', 'dc-20', 'dc-21', 'dc-25'],
  'Topic similarity is not coverage': ['dc-02', 'dc-10', 'dc-17'],
  'Duplicate threshold too high': ['dc-16'],
};

/** The part of results/tuning.json that the comparison needs. */
export interface TuningSummary {
  fixtures: Record<string, string>; // SHA-256 of the test files the tuning was made with
  duplicate: { used: number; pairsOptimum: { threshold: number; f1: number } };
  decisions: {
    tuned: DecisionConfig;
    inSample: { reasonCorrect: number; verdictCorrect: number; total: number };
    leaveOneOut: { correct: number; total: number };
    optimalRegion: { count: number; thetaScope: number[]; thetaExclude: number[] };
  };
}

/** One test case before and after the tuning. */
export interface CaseChange {
  id: string;
  kind: ChangeKind;
  expected: string;
  before: string;
  after: string;
}

/** The comparison of two evaluation runs. */
export interface Comparison {
  before: { verdictCorrect: number; reasonCorrect: number; total: number };
  after: { verdictCorrect: number; reasonCorrect: number; total: number };
  changes: CaseChange[];
  byRule: { reason: string; total: number; before: number; after: number }[];
  configDiff: { key: string; before: string; after: string }[];
  classes: { name: string; cases: number; fixed: number; stillWrong: number }[];
}

/** A case is correct when both its verdict and its reason are as expected. */
export function isCaseCorrect(c: CaseResult): boolean {
  return c.verdictOk && c.reasonOk;
}

/** Tells whether a case got fixed, broken, or stayed as it was between two runs. */
export function classifyChange(before: CaseResult, after: CaseResult): ChangeKind {
  const wasCorrect = isCaseCorrect(before);
  const isCorrect = isCaseCorrect(after);
  if (!wasCorrect && isCorrect) return 'fixed';
  if (wasCorrect && !isCorrect) return 'broken';
  return isCorrect ? 'still-right' : 'still-wrong';
}

/** Writes a verdict and its reason as one short text. */
function label(x: { verdict: string; reason: string }): string {
  return `${x.verdict} / ${x.reason}`;
}

/** The settings that the tuning is allowed to change. */
const TUNED_KEYS: readonly string[] = ['thetaScope', 'thetaExclude', 'thetaDup'];

/**
 * Returns the ids of the cases whose collected signals differ between two runs.
 * The signals do not depend on the thresholds, so a difference means that the data changed.
 */
export function changedSignals(before: EvalReport, after: EvalReport): string[] {
  const afterSignals = new Map(
    after.decisions.cases.map((c) => [c.id, JSON.stringify(c.signals)]),
  );
  return before.decisions.cases
    .filter((c) => afterSignals.get(c.id) !== JSON.stringify(c.signals))
    .map((c) => c.id);
}

/**
 * Stops when two runs cannot be compared fairly: different test files, different data,
 * different decision cases, or settings other than the thresholds.
 */
export function assertComparable(before: EvalReport, after: EvalReport): void {
  const files = new Set([...Object.keys(before.fixtures), ...Object.keys(after.fixtures)]);
  const different = [...files].filter((f) => before.fixtures[f] !== after.fixtures[f]);
  if (different.length > 0) {
    throw new Error(`The runs used different test files: ${different.join(', ')}`);
  }
  if (JSON.stringify(before.dataset) !== JSON.stringify(after.dataset)) {
    throw new Error('The runs used different data (the dataset sizes differ)');
  }
  const ids = (r: EvalReport) => r.decisions.cases.map((c) => c.id).join(',');
  if (ids(before) !== ids(after)) {
    throw new Error('The runs contain different decision cases');
  }

  // Only the thresholds may differ: every other setting changes the collected signals.
  const otherSettings = configDiff(before.config, after.config).filter(
    (d) => !TUNED_KEYS.includes(d.key),
  );
  if (otherSettings.length > 0) {
    throw new Error(
      `The runs differ in settings other than the thresholds: ${otherSettings.map((d) => d.key).join(', ')}`,
    );
  }

  // Equal test files and equal dataset sizes do not prove equal data (for example, a frozen
  // module can change). The collected signals prove it for every decision case.
  const changed = changedSignals(before, after);
  if (changed.length > 0) {
    throw new Error(
      `The collected signals differ between the runs for: ${changed.join(', ')}. ` +
        'The data changed between the runs, so the threshold gains cannot be reported.',
    );
  }
}

/**
 * Stops when the tuned run does not belong to the tuning result: different test files,
 * a different number of cases, other thresholds, or a different in-sample score.
 * Without this, a stale tuning.json could be combined with a refreshed evaluation.
 */
export function assertTunedMatchesTuning(tuned: EvalReport, tuning: TuningSummary): void {
  const files = new Set([...Object.keys(tuned.fixtures), ...Object.keys(tuning.fixtures)]);
  const differentFiles = [...files].filter((f) => tuned.fixtures[f] !== tuning.fixtures[f]);
  if (differentFiles.length > 0) {
    throw new Error(
      `The tuning result was made with different test files: ${differentFiles.join(', ')}. ` +
        'Run the tuning again.',
    );
  }

  const total = tuned.decisions.total;
  if (tuning.decisions.inSample.total !== total || tuning.decisions.leaveOneOut.total !== total) {
    throw new Error(
      `The tuning result covers ${tuning.decisions.inSample.total} cases, but the evaluation has ${total}. ` +
        'Run the tuning again.',
    );
  }

  const keys = ['thetaScope', 'thetaExclude', 'thetaDup'] as const;
  const wrong = keys.filter((k) => tuned.config[k] !== tuning.decisions.tuned[k]);
  if (wrong.length > 0) {
    throw new Error(
      `ENGINE_CONFIG differs from the tuning result in: ${wrong.join(', ')}. ` +
        'Update engine.config.ts or run the tuning again.',
    );
  }
  if (tuned.decisions.reasonCorrect !== tuning.decisions.inSample.reasonCorrect) {
    throw new Error(
      `The tuned run has ${tuned.decisions.reasonCorrect} correct reasons, but the tuning ` +
        `result promised ${tuning.decisions.inSample.reasonCorrect}. The data or the code changed.`,
    );
  }
}

/** Lists the configuration values that are different in the two configurations. */
export function configDiff(
  before: DecisionConfig,
  after: DecisionConfig,
): { key: string; before: string; after: string }[] {
  return (Object.keys(after) as (keyof DecisionConfig)[])
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map((key) => ({
      key,
      before: JSON.stringify(before[key]),
      after: JSON.stringify(after[key]),
    }));
}

/** Compares the baseline run with the tuned run, case by case and rule by rule. */
export function compareRuns(before: EvalReport, after: EvalReport): Comparison {
  assertComparable(before, after);

  const afterById = new Map(after.decisions.cases.map((c) => [c.id, c]));
  const changes: CaseChange[] = before.decisions.cases.map((b) => {
    const a = afterById.get(b.id) as CaseResult;
    return {
      id: b.id,
      kind: classifyChange(b, a),
      expected: label(b.expected),
      before: label(b.actual),
      after: label(a.actual),
    };
  });

  const afterRules = new Map(after.decisions.byRule.map((r) => [r.reason, r]));
  const byRule = before.decisions.byRule.map((r) => ({
    reason: r.reason,
    total: r.total,
    before: r.correct,
    after: afterRules.get(r.reason)?.correct ?? 0,
  }));

  const kindById = new Map(changes.map((c) => [c.id, c.kind]));
  const classes = Object.entries(BASELINE_FAILURE_CLASSES).map(([name, ids]) => ({
    name,
    cases: ids.length,
    fixed: ids.filter((id) => kindById.get(id) === 'fixed').length,
    stillWrong: ids.filter((id) => kindById.get(id) === 'still-wrong').length,
  }));

  const summary = (r: EvalReport) => ({
    verdictCorrect: r.decisions.verdictCorrect,
    reasonCorrect: r.decisions.reasonCorrect,
    total: r.decisions.total,
  });

  return {
    before: summary(before),
    after: summary(after),
    changes,
    byRule,
    configDiff: configDiff(before.config, after.config),
    classes,
  };
}

const pct = (n: number, total: number) => `${((n / total) * 100).toFixed(1)}%`;

/** Builds a Markdown table from a header and rows. */
function mdTable(head: string[], rows: (string | number)[][]): string {
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n');
}

/** Renders the comparison as a Markdown report for the repository and the course report. */
export function renderComparison(
  c: Comparison,
  baseline: EvalReport,
  tuned: EvalReport,
  tuning: TuningSummary,
): string {
  const t = c.after.total;
  const loo = tuning.decisions.leaveOneOut;
  const changed = (kind: ChangeKind) => c.changes.filter((x) => x.kind === kind);
  const caseTable = (items: CaseChange[]) =>
    items.length === 0
      ? 'None.'
      : mdTable(
          ['case', 'expected', 'before', 'after'],
          items.map((x) => [x.id, x.expected, x.before, x.after]),
        );

  return [
    '# Tuning result: baseline vs tuned',
    '',
    `- Baseline run: ${baseline.git.commit ?? 'unknown'}, tuned run: ${tuned.git.commit ?? 'unknown'}`,
    '- Same frozen test files in both runs (the SHA-256 hashes of the test files are equal). This check does not cover the vector corpus.',
    `- The signals collected for all ${c.after.total} decision cases are identical in both runs, so only the thresholds differ.`,
    '',
    '## Summary',
    '',
    mdTable(
      ['metric', 'baseline', 'tuned'],
      [
        [
          'Reason accuracy',
          `${c.before.reasonCorrect}/${t} (${pct(c.before.reasonCorrect, t)})`,
          `${c.after.reasonCorrect}/${t} (${pct(c.after.reasonCorrect, t)})`,
        ],
        [
          'Verdict accuracy',
          `${c.before.verdictCorrect}/${t} (${pct(c.before.verdictCorrect, t)})`,
          `${c.after.verdictCorrect}/${t} (${pct(c.after.verdictCorrect, t)})`,
        ],
        ['Leave-one-out estimate (reasons)', '-', `${loo.correct}/${loo.total}`],
        [
          'Passage retrieval recall@5 / MRR (pgvector)',
          `${baseline.retrieval.pgvector.recallAt5.toFixed(3)} / ${baseline.retrieval.pgvector.mrr.toFixed(3)}`,
          `${tuned.retrieval.pgvector.recallAt5.toFixed(3)} / ${tuned.retrieval.pgvector.mrr.toFixed(3)}`,
        ],
        [
          'Duplicate precision / recall',
          `${baseline.duplicates.atConfiguredThreshold.precision.toFixed(3)} / ${baseline.duplicates.atConfiguredThreshold.recall.toFixed(3)}`,
          `${tuned.duplicates.atConfiguredThreshold.precision.toFixed(3)} / ${tuned.duplicates.atConfiguredThreshold.recall.toFixed(3)}`,
        ],
      ],
    ),
    '',
    '## Changed thresholds',
    '',
    mdTable(
      ['setting', 'baseline', 'tuned'],
      c.configDiff.map((d) => [d.key, d.before, d.after]),
    ),
    '',
    `The best result was reached by ${tuning.decisions.optimalRegion.count} combinations of the scope and the exclusion threshold. ` +
      `The duplicate threshold stays ${tuning.duplicate.used}: the labelled pairs alone would choose ${tuning.duplicate.pairsOptimum.threshold} ` +
      `(F1 ${tuning.duplicate.pairsOptimum.f1.toFixed(3)}), but on the decision cases that value rejects legitimate requests as duplicates.`,
    '',
    '## Accuracy per rule (verdict and reason both correct)',
    '',
    mdTable(
      ['expected reason', 'cases', 'baseline', 'tuned'],
      c.byRule.map((r) => [r.reason, r.total, r.before, r.after]),
    ),
    '',
    '## Failure classes of the baseline',
    '',
    mdTable(
      ['class', 'cases', 'fixed', 'still wrong'],
      c.classes.map((x) => [x.name, x.cases, x.fixed, x.stillWrong]),
    ),
    '',
    '## Cases that got fixed',
    '',
    caseTable(changed('fixed')),
    '',
    '## Cases that got broken by the tuning',
    '',
    caseTable(changed('broken')),
    '',
    '## Cases that are still wrong',
    '',
    caseTable(changed('still-wrong')),
    '',
    '## How to read these numbers',
    '',
    '- The tuning uses the same 30 cases that measure it, so the tuned score is an in-sample result. ' +
      'The leave-one-out estimate is the more honest number: each case is tested with thresholds that were tuned without it.',
    '- The duplicate threshold was fixed after looking at the decision cases, so even the leave-one-out number is slightly optimistic.',
    '- Some cases cannot be fixed with thresholds. The embedding similarity measures how close the topic is, not whether the contract covers the request: ' +
      'covered and uncovered requests have overlapping similarity ranges.',
    '- Passage retrieval does not depend on the thresholds, so it did not change.',
    '',
  ].join('\n');
}