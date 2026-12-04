import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QdrantClient } from '@qdrant/js-client-rest';
import { Pool } from 'pg';
import { BASELINE_CONFIG } from '../engine/engine.config';
import { collectCaseSignals } from '../eval/collect';
import { loadFixtures } from '../eval/frozen';
import { scoreDecisions, scoreDuplicatePairs } from '../eval/run-eval';
import {
  Candidate,
  EXCLUSION_OFF,
  dupInteraction,
  isCorrect,
  leaveOneOut,
  pickDuplicateThreshold,
  range,
  score,
  search,
  sensitivity,
} from '../eval/tuning';
import { createNeo4j } from './neo4j-runner';

/** Folder of the result files: <repo root>/results */
const RESULTS_DIR = resolve(__dirname, '../../../results');

// The searched values. The exclusion threshold also has the "off" value.
const SCOPES = range(0.3, 0.65, 0.01);
const EXCLUDES = [...range(0.25, 0.6, 0.01), EXCLUSION_OFF];
const DUP_CANDIDATES = [0.6, 0.65, 0.7, 0.75, 0.8];

/** The parts of results/baseline.json that the tuning needs. */
interface BaselineFile {
  fixtures: Record<string, string>;
  decisions: { reasonCorrect: number; verdictCorrect: number; total: number };
}

/** Reads the saved baseline run. */
function readBaseline(): BaselineFile {
  const path = resolve(RESULTS_DIR, 'baseline.json');
  if (!existsSync(path)) {
    throw new Error('results/baseline.json is missing. Create it first: pnpm evaluate baseline');
  }
  return JSON.parse(readFileSync(path, 'utf8')) as BaselineFile;
}

/** Stops when the frozen tests are not the ones the baseline was measured with. */
function assertSameFixtures(current: Record<string, string>, baseline: Record<string, string>) {
  const changed = Object.keys(current).filter((file) => current[file] !== baseline[file]);
  if (changed.length > 0) {
    throw new Error(
      `The frozen tests changed since the baseline: ${changed.join(', ')}. ` +
        'Tuning on different tests would make the comparison with the baseline meaningless.',
    );
  }
}

/** Runs a git command and returns its output, or null when git is not available. */
function git(args: string[]): string | null {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

/** Summarizes a list of candidates as the smallest and largest value of each threshold. */
function regionOf(candidates: Candidate[]) {
  const scopes = candidates.map((c) => c.thetaScope);
  const excludes = candidates.map((c) => c.thetaExclude);
  return {
    count: candidates.length,
    thetaScope: [Math.min(...scopes), Math.max(...scopes)],
    thetaExclude: [Math.min(...excludes), Math.max(...excludes)],
  };
}

async function main() {
  const fixtures = loadFixtures();
  const baseline = readBaseline();
  assertSameFixtures(fixtures.hashes, baseline.fixtures);

  const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
  const qdrant = new QdrantClient({ url: process.env.QDRANT_URL! });
  const neo = createNeo4j();

  try {
    const demo = await pool.query<{ projects: number }>(
      'SELECT count(*)::int AS projects FROM project WHERE is_demo',
    );
    if (demo.rows[0].projects !== 20) {
      throw new Error('The demo data is missing or incomplete. Run `pnpm seed` first.');
    }

    // 1) The signals are collected once, from the five stores. The rest runs in memory.
    console.log('Collecting the signals of the decision cases ...');
    const collected = await collectCaseSignals(
      { pool, qdrant, read: neo.read, config: BASELINE_CONFIG, primaryVector: 'pgvector' },
      fixtures.decisionCases,
    );

    // Safety check: the signals must reproduce the baseline result.
    const baselineScore = score(collected, BASELINE_CONFIG);
    if (baselineScore !== baseline.decisions.reasonCorrect) {
      throw new Error(
        `The collected signals give ${baselineScore} correct reasons with the baseline ` +
          `configuration, but the baseline run had ${baseline.decisions.reasonCorrect}. ` +
          'The data or the code changed since the baseline.',
      );
    }

    // 2) The duplicate threshold is chosen on the labelled pairs.
    const duplicate = pickDuplicateThreshold(await scoreDuplicatePairs(fixtures.duplicatePairs));
    const thetaDup = duplicate.chosen.threshold;
    const base = { ...BASELINE_CONFIG, thetaDup };

    // 3) Grid search for the scope and the exclusion threshold.
    const found = search(collected, base, SCOPES, EXCLUDES);
    const tuned = { ...base, ...found.chosen };

    // 4) Checks: leave-one-out estimate, sensitivity and the duplicate interaction.
    const loo = leaveOneOut(collected, base, SCOPES, EXCLUDES);
    const sens = sensitivity(collected, base, found.chosen);
    const interaction = dupInteraction(
      collected,
      BASELINE_CONFIG,
      [...new Set([...DUP_CANDIDATES, thetaDup])].sort((a, b) => a - b),
      SCOPES,
      EXCLUDES,
    );
    const inSample = scoreDecisions(collected, tuned);
    const remaining = collected.filter((c) => !isCorrect(c, tuned));

    // -------------------------------------------------------------- console output
    const total = collected.length;
    console.log(`\nBaseline: ${baselineScore}/${total} correct reasons`);
    console.log(
      `\nDuplicate threshold (labelled pairs): ${thetaDup} ` +
        `(F1 ${duplicate.chosen.f1.toFixed(3)}, precision ${duplicate.chosen.precision.toFixed(3)}, ` +
        `recall ${duplicate.chosen.recall.toFixed(3)}); best F1 on ${duplicate.plateau.length} thresholds ` +
        `from ${duplicate.plateau[0].threshold} to ${duplicate.plateau[duplicate.plateau.length - 1].threshold}`,
    );
    console.log(
      `\nGrid search: ${found.evaluated} combinations, best ${found.bestScore}/${total} correct reasons, ` +
        `reached by ${found.optimal.length} of them`,
    );
    console.log('Region of the best combinations:', JSON.stringify(regionOf(found.optimal)));
    console.log(
      `Chosen (middle of the region): thetaScope ${found.chosen.thetaScope}, ` +
        `thetaExclude ${found.chosen.thetaExclude === EXCLUSION_OFF ? 'off' : found.chosen.thetaExclude}`,
    );
    console.log(
      `\nIn-sample: ${inSample.reasonCorrect}/${total} reasons, ${inSample.verdictCorrect}/${total} verdicts`,
    );
    console.log(
      `Leave-one-out estimate: ${loo.correct}/${loo.total} reasons ` +
        '(the honest number: the tuning has never seen the case it is tested on)',
    );

    console.log('\nSensitivity of thetaScope (the other values stay fixed):');
    console.table(sens.scope);
    if (sens.exclude.length > 0) {
      console.log('Sensitivity of thetaExclude:');
      console.table(sens.exclude);
    }
    console.log('Best result for other duplicate thresholds (scope and exclusion tuned again):');
    console.table(
      interaction.map((i) => ({
        thetaDup: i.thetaDup,
        bestCorrect: i.bestScore,
        thetaScope: i.chosen.thetaScope,
        thetaExclude: i.chosen.thetaExclude === EXCLUSION_OFF ? 'off' : i.chosen.thetaExclude,
      })),
    );

    if (remaining.length > 0) {
      console.log('Cases that stay wrong with the chosen thresholds:');
      console.table(
        inSample.cases
          .filter((c) => !c.reasonOk)
          .map((c) => ({
            case: c.id,
            expected: `${c.expected.verdict} / ${c.expected.reason}`,
            actual: `${c.actual.verdict} / ${c.actual.reason}`,
            scopeSim: c.signals.scopeSim,
            excludeSim: c.signals.excludeSim,
            dupSim: c.signals.dupSim,
          })),
      );
    }

    console.log('\nTo use these values, update ENGINE_CONFIG in backend/src/engine/engine.config.ts:');
    console.log(
      `export const ENGINE_CONFIG: DecisionConfig = {\n` +
        `  ...BASELINE_CONFIG,\n` +
        `  thetaScope: ${tuned.thetaScope},\n` +
        `  thetaExclude: ${tuned.thetaExclude},\n` +
        `  thetaDup: ${tuned.thetaDup},\n` +
        `};`,
    );

    // ----------------------------------------------------------------- result file
    mkdirSync(RESULTS_DIR, { recursive: true });
    const report = {
      generatedAt: new Date().toISOString(),
      git: { commit: git(['rev-parse', 'HEAD']) },
      fixtures: fixtures.hashes,
      baseline: { reasonCorrect: baselineScore, total },
      searchSpace: {
        thetaScope: [SCOPES[0], SCOPES[SCOPES.length - 1]],
        thetaExclude: [EXCLUDES[0], EXCLUDES[EXCLUDES.length - 2], 'off'],
        step: 0.01,
      },
      duplicate: {
        chosen: duplicate.chosen,
        plateau: [duplicate.plateau[0].threshold, duplicate.plateau[duplicate.plateau.length - 1].threshold],
        sweep: duplicate.sweep,
      },
      decisions: {
        bestScore: found.bestScore,
        evaluated: found.evaluated,
        optimalRegion: regionOf(found.optimal),
        chosen: found.chosen,
        tuned,
        inSample: { reasonCorrect: inSample.reasonCorrect, verdictCorrect: inSample.verdictCorrect, total },
        leaveOneOut: loo,
        sensitivity: sens,
        duplicateInteraction: interaction,
        remainingErrors: inSample.cases.filter((c) => !c.reasonOk),
      },
    };
    writeFileSync(resolve(RESULTS_DIR, 'tuning.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log('\nSaved: results/tuning.json');
  } finally {
    await pool.end();
    await neo.driver.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});