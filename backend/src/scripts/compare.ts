import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  TuningSummary,
  assertTunedMatchesTuning,
  compareRuns,
  renderComparison,
} from '../eval/compare';
import { EvalReport } from '../eval/report';

/** Folder of the result files: <repo root>/results */
const RESULTS_DIR = resolve(__dirname, '../../../results');

/** Reads and parses one JSON file of the results folder. */
function readResult<T>(file: string): T {
  return JSON.parse(readFileSync(resolve(RESULTS_DIR, file), 'utf8')) as T;
}

/** Compares the baseline run with the tuned run and writes results/comparison.md. */
function main(): void {
  const baseline = readResult<EvalReport>('baseline.json');
  const tuned = readResult<EvalReport>('tuned.json');
  const tuning = readResult<TuningSummary>('tuning.json');

  // These checks stop the comparison when the two runs do not belong together.
  assertTunedMatchesTuning(tuned, tuning);
  const comparison = compareRuns(baseline, tuned);

  writeFileSync(
    resolve(RESULTS_DIR, 'comparison.md'),
    renderComparison(comparison, baseline, tuned, tuning),
  );

  const t = comparison.after.total;
  console.log(
    `Reasons: ${comparison.before.reasonCorrect}/${t} -> ${comparison.after.reasonCorrect}/${t}, ` +
      `verdicts: ${comparison.before.verdictCorrect}/${t} -> ${comparison.after.verdictCorrect}/${t}, ` +
      `leave-one-out: ${tuning.decisions.leaveOneOut.correct}/${tuning.decisions.leaveOneOut.total}`,
  );
  console.table(comparison.classes);
  console.table(comparison.changes.filter((c) => c.kind === 'fixed' || c.kind === 'broken'));
  console.log('Saved: results/comparison.md');
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}