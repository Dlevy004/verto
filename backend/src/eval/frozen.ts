import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ReasonCode, RequestType, Verdict } from '../engine/decide';

// <repo root>/tests
export const TESTS_DIR = resolve(__dirname, '../../../tests');

export const FIXTURE_FILES = {
  decisionCases: 'decision-cases.jsonl',
  passageLabels: 'passage-labels.jsonl',
  duplicatePairs: 'duplicate-pairs.jsonl',
} as const;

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

export interface PassageLabel {
  id: string;
  project: string;
  title: string;
  body: string;
  relevant: number[]; // 1-based position of the relevant passages in the project's contract
}

export interface TextPair {
  title: string;
  body: string;
}

export interface DuplicatePair {
  id: string;
  a: TextPair;
  b: TextPair;
  duplicate: boolean;
  note: string;
}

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

export const loadDecisionCases = () => readJsonl<DecisionCase>(FIXTURE_FILES.decisionCases);
export const loadPassageLabels = () => readJsonl<PassageLabel>(FIXTURE_FILES.passageLabels);
export const loadDuplicatePairs = () => readJsonl<DuplicatePair>(FIXTURE_FILES.duplicatePairs);

/** SHA-256 of every fixture file, stored next to the results to prove which test version was used. */
export function fixtureHashes(): Record<string, string> {
  return Object.fromEntries(
    Object.values(FIXTURE_FILES).map((file) => [
      file,
      createHash('sha256').update(readFileSync(resolve(TESTS_DIR, file))).digest('hex'),
    ]),
  );
}