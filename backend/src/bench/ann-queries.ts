import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TESTS_DIR, hashFixtureText, normalizeLineEndings } from '../eval/frozen';

/** Name of the frozen file with the benchmark queries. */
export const ANN_QUERIES_FILE = 'ann-queries.jsonl';

/** One fixed benchmark query and the company whose project is used for the filtered runs. */
export interface AnnQuery {
  id: string;
  project: string; // company short name, e.g. "Acme"
  text: string;
}

/** The queries together with the hash of the file they were read from. */
export interface LoadedAnnQueries {
  queries: AnnQuery[];
  sha256: string;
}

/**
 * Reads the frozen benchmark queries once. The hash comes from the same text that was parsed,
 * and it does not depend on the line endings of the operating system.
 */
export function loadAnnQueries(): LoadedAnnQueries {
  const text = normalizeLineEndings(readFileSync(resolve(TESTS_DIR, ANN_QUERIES_FILE), 'utf8'));
  const queries: AnnQuery[] = [];

  text.split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    try {
      queries.push(JSON.parse(line) as AnnQuery);
    } catch {
      throw new Error(`${ANN_QUERIES_FILE}, line ${index + 1}: invalid JSON`);
    }
  });

  return { queries, sha256: hashFixtureText(text) };
}