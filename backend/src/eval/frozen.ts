import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ReasonCode, RequestType, Verdict } from '../engine/decide';

/** Folder of the frozen test files: <repo root>/tests */
export const TESTS_DIR = resolve(__dirname, '../../../tests');

/** Names of the frozen test files. */
export const FIXTURE_FILES = {
  decisionCases: 'decision-cases.jsonl',
  passageLabels: 'passage-labels.jsonl',
  duplicatePairs: 'duplicate-pairs.jsonl',
} as const;

/** A request with the decision we expect from the engine. */
export interface DecisionCase {
  id: string;
  project: string; // company short name, e.g. "Acme"
  type: RequestType;
  title: string;
  body: string;
  modules: string[]; // module names of the project template
  regressionOfDelivered?: boolean;
  remainingHours?: number; // budget left in this scenario (default: plenty)
  expected: { verdict: Verdict; reason: ReasonCode };
  note: string;
}

/** A request with the contract passages that cover it. */
export interface PassageLabel {
  id: string;
  project: string;
  title: string;
  body: string;
  relevant: number[]; // 1-based position of the relevant passages in the project's contract
}

/** The text of one request in a duplicate pair. */
export interface TextPair {
  title: string;
  body: string;
}

/** Two requests, labelled as duplicate or not. */
export interface DuplicatePair {
  id: string;
  a: TextPair;
  b: TextPair;
  duplicate: boolean;
  note: string;
}

/** A fixture file that was read once: the records and the hash come from the same bytes. */
interface LoadedFixture<T> {
  records: T[];
  sha256: string;
}

/** Everything the evaluation needs from the frozen tests. */
export interface Fixtures {
  decisionCases: DecisionCase[];
  passageLabels: PassageLabel[];
  duplicatePairs: DuplicatePair[];
  /** SHA-256 per file name, calculated from the same bytes that were parsed. */
  hashes: Record<string, string>;
}

/**
 * Parses JSON Lines text: one JSON object per non-empty line.
 * The error message names the file and the line number, so a bad line is easy to find.
 */
function parseJsonl<T>(text: string, file: string): T[] {
  const records: T[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.trim() === '') return;
    try {
      records.push(JSON.parse(line) as T);
    } catch {
      throw new Error(`${file}, line ${index + 1}: invalid JSON`);
    }
  });
  return records;
}

/** Converts Windows line endings (CRLF) to Unix line endings (LF). */
export function normalizeLineEndings(text: string): string {
  return text.replaceAll('\r\n', '\n');
}

/**
 * Calculates the SHA-256 of a fixture text after the line endings were normalized,
 * so the same test content gives the same hash on every system.
 */
export function hashFixtureText(text: string): string {
  return createHash('sha256').update(normalizeLineEndings(text), 'utf8').digest('hex');
}

/** Reads one fixture file a single time and derives both the records and the hash from it. */
function loadFixture<T>(file: string): LoadedFixture<T> {
  const text = normalizeLineEndings(readFileSync(resolve(TESTS_DIR, file), 'utf8'));
  return { records: parseJsonl<T>(text, file), sha256: hashFixtureText(text) };
}

/**
 * Loads all frozen test files. Each file is read exactly once, so the hashes in the report
 * always describe the same test version that was evaluated, even if a file changes later.
 */
export function loadFixtures(): Fixtures {
  const cases = loadFixture<DecisionCase>(FIXTURE_FILES.decisionCases);
  const labels = loadFixture<PassageLabel>(FIXTURE_FILES.passageLabels);
  const pairs = loadFixture<DuplicatePair>(FIXTURE_FILES.duplicatePairs);

  return {
    decisionCases: cases.records,
    passageLabels: labels.records,
    duplicatePairs: pairs.records,
    hashes: {
      [FIXTURE_FILES.decisionCases]: cases.sha256,
      [FIXTURE_FILES.passageLabels]: labels.sha256,
      [FIXTURE_FILES.duplicatePairs]: pairs.sha256,
    },
  };
}