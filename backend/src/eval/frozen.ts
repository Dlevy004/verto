import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ReasonCode, RequestType, Verdict } from '../engine/decide';

// <repo root>/tests
export const TESTS_DIR = resolve(__dirname, '../../../tests');

/** Filenames of the frozen JSONL evaluation datasets. */
export const FIXTURE_FILES = {
  decisionCases: 'decision-cases.jsonl',
  passageLabels: 'passage-labels.jsonl',
  duplicatePairs: 'duplicate-pairs.jsonl',
} as const;

/** One frozen end-to-end test case for the decision engine. */
export interface DecisionCase {
  id: string;
  /** Company short name matching `COMPANIES` in `templates.ts` (e.g. "Acme"). */
  project: string;
  type: RequestType;
  title: string;
  body: string;
  /** Module names defined in the project's template. */
  modules: string[];
  regressionOfDelivered?: boolean;
  /** Optional budget override in hours for this scenario (defaults to plenty of hours). */
  remainingHours?: number;
  expected: { verdict: Verdict; reason: ReasonCode };
  note: string;
}

/** One frozen search query with the 1-based positions of its relevant contract passages. */
export interface PassageLabel {
  id: string;
  project: string;
  title: string;
  body: string;
  /** 1-based positions of the relevant passages in the project's contract. */
  relevant: number[];
}

/** Title and description pair used when comparing two requests for similarity. */
export interface TextPair {
  title: string;
  body: string;
}

/** One frozen pair of requests labeled as a duplicate or non-duplicate. */
export interface DuplicatePair {
  id: string;
  a: TextPair;
  b: TextPair;
  duplicate: boolean;
  note: string;
}

/**
 * Reads a `.jsonl` fixture file line by line and parses each non-empty line as JSON.
 * Throws an error with the filename and 1-based line number if any line is invalid JSON.
 */
function readJsonl<T>(file: string): T[] {
  return readFileSync(resolve(TESTS_DIR, file), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      try {
        return JSON.parse(line) as T;
      } catch {
        throw new Error(`${file}, line ${i + 1}: invalid JSON`);
      }
    });
}

/** Loads all frozen decision test cases from `decision-cases.jsonl`. */
export const loadDecisionCases = () => readJsonl<DecisionCase>(FIXTURE_FILES.decisionCases);

/** Loads all frozen contract passage retrieval labels from `passage-labels.jsonl`. */
export const loadPassageLabels = () => readJsonl<PassageLabel>(FIXTURE_FILES.passageLabels);

/** Loads all frozen duplicate request pairs from `duplicate-pairs.jsonl`. */
export const loadDuplicatePairs = () => readJsonl<DuplicatePair>(FIXTURE_FILES.duplicatePairs);

/**
 * Computes the SHA-256 hash of each fixture file from raw bytes.
 * Saved in evaluation reports to prove which test set version produced the numbers.
 */
export function fixtureHashes(): Record<string, string> {
  return Object.fromEntries(
    Object.values(FIXTURE_FILES).map((file) => [
      file,
      createHash('sha256').update(readFileSync(resolve(TESTS_DIR, file))).digest('hex'),
    ]),
  );
}