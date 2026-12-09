import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MongoClient } from 'mongodb';
import { Pool } from 'pg';
import { EXPORT_TABLES, countSql, exportSql } from '../report/export-tables';

/** Folder of the exported data: <repo root>/data/export */
const EXPORT_DIR = resolve(__dirname, '../../../data/export');

/** The content of one export file and how many records were left out. */
interface ExportFile {
  file: string;
  lines: string[];
  skipped: number; // records that are not demo records
}

/** Turns lines into file text with Unix line endings, so the file is the same on every system. */
function toFileText(lines: string[]): string {
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
}

/**
 * Exports a snapshot of the generated (demo) data as JSON Lines files.
 * Real records are never written. Everything is read first and the files are written at the end,
 * so a failure does not leave a half-written export.
 */
async function main(): Promise<void> {
  const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
  const mongoClient = new MongoClient(process.env.MONGO_URL as string);
  await mongoClient.connect();

  try {
    const files: ExportFile[] = [];

    for (const entry of EXPORT_TABLES) {
      const rows = await pool.query<{ row: string }>(exportSql(entry));
      const total = await pool.query<{ n: number }>(countSql(entry.table));
      files.push({
        file: `${entry.table}.jsonl`,
        lines: rows.rows.map((r) => r.row),
        skipped: total.rows[0].n - rows.rows.length,
      });
    }

    const payloads = mongoClient.db('verto').collection('request_payloads');
    const demoPayloads = await payloads.find({ is_demo: true }).sort({ request_id: 1 }).toArray();
    files.push({
      file: 'mongo-request_payloads.jsonl',
      lines: demoPayloads.map((doc) => JSON.stringify(doc)),
      skipped: (await payloads.countDocuments()) - demoPayloads.length,
    });

    mkdirSync(EXPORT_DIR, { recursive: true });
    for (const f of files) writeFileSync(resolve(EXPORT_DIR, f.file), toFileText(f.lines));

    console.table(
      files.map((f) => ({ file: f.file, rows: f.lines.length, 'skipped (not demo)': f.skipped })),
    );
    const skipped = files.reduce((sum, f) => sum + f.skipped, 0);
    if (skipped > 0) {
      console.warn(`${skipped} record(s) that are not demo records were left out of the export.`);
    }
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