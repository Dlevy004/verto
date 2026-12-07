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
 * Parses the text of the query file: one JSON object per non-empty line.
 * A bad line or a repeated id stops the loading with the line number in the message, because
 * the benchmark keeps its result lists per query id (a repeated id would hide a query).
 */
export function parseAnnQueries(text: string): AnnQuery[] {
  const queries: AnnQuery[] = [];
  const firstLineOfId = new Map<string, number>();

  text.split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    const lineNumber = index + 1;

    let query: AnnQuery;
    try {
      query = JSON.parse(line) as AnnQuery;
    } catch {
      throw new Error(`${ANN_QUERIES_FILE}, line ${lineNumber}: invalid JSON`);
    }

    const firstLine = firstLineOfId.get(query.id);
    if (firstLine !== undefined) {
      throw new Error(
        `${ANN_QUERIES_FILE}, line ${lineNumber}: duplicate query id "${query.id}" (first used on line ${firstLine})`,
      );
    }
    firstLineOfId.set(query.id, lineNumber);
    queries.push(query);
  });

  return queries;
}

/**
 * Reads the frozen benchmark queries once. The hash comes from the same text that was parsed,
 * and it does not depend on the line endings of the operating system.
 */
export function loadAnnQueries(): LoadedAnnQueries {
  const text = normalizeLineEndings(readFileSync(resolve(TESTS_DIR, ANN_QUERIES_FILE), 'utf8'));
  return { queries: parseAnnQueries(text), sha256: hashFixtureText(text) };
}