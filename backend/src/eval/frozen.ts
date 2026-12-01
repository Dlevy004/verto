import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ReasonCode, RequestType, Verdict } from '../engine/decide';

/** Absolute path to the repository's `<repo root>/tests` folder. */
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

/** Parsed fixture records together with the SHA-256 hash of the exact bytes read from disk. */
export interface LoadedFixture<T> {
    file: string;
    hash: string;
    records: T[];
}

/** All three frozen evaluation datasets loaded once with their byte-level SHA-256 hashes. */
export interface LoadedFixtures {
    decisionCases: LoadedFixture<DecisionCase>;
    passageLabels: LoadedFixture<PassageLabel>;
    duplicatePairs: LoadedFixture<DuplicatePair>;
}

/**
 * Reads a `.jsonl` fixture file once as raw bytes, computes its SHA-256 hash,
 * and parses each non-empty line as JSON while preserving physical line numbers.
 */
function readFixture<T>(file: string): LoadedFixture<T> {
    const raw = readFileSync(resolve(TESTS_DIR, file));
    const hash = createHash('sha256').update(raw).digest('hex');
    const records = raw
        .toString('utf8')
        .split(/\r?\n/)
        .map((line, i) => ({ line, lineNo: i + 1 }))
        .filter(({ line }) => line.trim() !== '')
        .map(({ line, lineNo }) => {
            try {
                return JSON.parse(line) as T;
            } catch {
                throw new Error(`${file}, line ${lineNo}: invalid JSON`);
            }
        });
    return { file, hash, records };
}

/** Loads all three frozen fixture datasets once and retains their byte hashes for reporting. */
export function loadFixtures(): LoadedFixtures {
    return {
        decisionCases: readFixture<DecisionCase>(FIXTURE_FILES.decisionCases),
        passageLabels: readFixture<PassageLabel>(FIXTURE_FILES.passageLabels),
        duplicatePairs: readFixture<DuplicatePair>(FIXTURE_FILES.duplicatePairs),
    };
}

/** Loads all frozen decision test cases from `decision-cases.jsonl`. */
export const loadDecisionCases = () =>
    readFixture<DecisionCase>(FIXTURE_FILES.decisionCases).records;

/** Loads all frozen contract passage retrieval labels from `passage-labels.jsonl`. */
export const loadPassageLabels = () =>
    readFixture<PassageLabel>(FIXTURE_FILES.passageLabels).records;

/** Loads all frozen duplicate request pairs from `duplicate-pairs.jsonl`. */
export const loadDuplicatePairs = () =>
    readFixture<DuplicatePair>(FIXTURE_FILES.duplicatePairs).records;

/**
 * Computes the SHA-256 hash of each fixture file from raw bytes.
 * Kept for standalone verification; prefer `loadFixtures()` during evaluation runs.
 */
export function fixtureHashes(): Record<string, string> {
    return Object.fromEntries(
        Object.values(FIXTURE_FILES).map((file) => [file, readFixture(file).hash]),
    );
}