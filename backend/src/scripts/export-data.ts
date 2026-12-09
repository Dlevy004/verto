import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MongoClient } from 'mongodb';
import { Pool } from 'pg';

/** Folder of the exported data: <repo root>/data/export */
const EXPORT_DIR = resolve(__dirname, '../../../data/export');

/** The PostgreSQL tables that are exported (the vectors can be rebuilt with `pnpm embed`). */
const TABLES = [
  'app_user',
  'project',
  'project_member',
  'contract',
  'contract_passage',
  'retainer_budget',
  'module',
  'module_dependency',
  'change_request',
  'request_module',
  'decision',
] as const;

/** Writes lines to a file with Unix line endings, so the file is the same on every system. */
function writeLines(file: string, lines: string[]): void {
  writeFileSync(resolve(EXPORT_DIR, file), lines.length === 0 ? '' : `${lines.join('\n')}\n`);
}

/** Exports a snapshot of the generated data as JSON Lines files. */
async function main(): Promise<void> {
  const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
  const mongoClient = new MongoClient(process.env.MONGO_URL as string);
  await mongoClient.connect();
  mkdirSync(EXPORT_DIR, { recursive: true });

  try {
    const summary: { file: string; rows: number }[] = [];

    for (const table of TABLES) {
      // sorted by the text of the row, so the order does not depend on the physical order
      const result = await pool.query<{ row: string }>(
        `SELECT row_to_json(t)::text AS row FROM ${table} t ORDER BY t::text`,
      );
      const file = `${table}.jsonl`;
      writeLines(file, result.rows.map((r) => r.row));
      summary.push({ file, rows: result.rows.length });
    }

    const payloads = await mongoClient
      .db('verto')
      .collection('request_payloads')
      .find({})
      .sort({ request_id: 1 })
      .toArray();
    writeLines('mongo-request_payloads.jsonl', payloads.map((doc) => JSON.stringify(doc)));
    summary.push({ file: 'mongo-request_payloads.jsonl', rows: payloads.length });

    console.table(summary);
    console.log(`Saved to ${EXPORT_DIR}`);
  } finally {
    await pool.end();
    await mongoClient.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});