/** SQL that selects the ids of the demo projects. */
const DEMO_PROJECTS = 'SELECT id FROM project WHERE is_demo';

/** SQL that selects the ids of the demo users. */
const DEMO_USERS = 'SELECT id FROM app_user WHERE is_demo';

/**
 * SQL that selects the ids of the demo requests: a request of a demo project that a demo user
 * submitted. A real request that was added to a demo project later is not a demo record.
 */
const DEMO_REQUESTS = `SELECT id FROM change_request
  WHERE project_id IN (${DEMO_PROJECTS}) AND submitter_id IN (${DEMO_USERS})`;

/** SQL that selects the ids of the modules of the demo projects. */
const DEMO_MODULES = `SELECT id FROM module WHERE project_id IN (${DEMO_PROJECTS})`;

/** SQL that selects the ids of the contracts of the demo projects. */
const DEMO_CONTRACTS = `SELECT id FROM contract WHERE project_id IN (${DEMO_PROJECTS})`;

/** A PostgreSQL table of the export and the condition that keeps only its demo rows. */
export interface ExportTable {
  table: string;
  where: string;
}

/**
 * The tables of the export. The vectors are not exported (`pnpm embed` rebuilds them).
 * The tables are written in the order of their foreign keys.
 */
export const EXPORT_TABLES: ExportTable[] = [
  { table: 'app_user', where: 'is_demo' },
  { table: 'project', where: 'is_demo' },
  {
    table: 'project_member',
    where: `project_id IN (${DEMO_PROJECTS}) AND user_id IN (${DEMO_USERS})`,
  },
  { table: 'contract', where: `project_id IN (${DEMO_PROJECTS})` },
  { table: 'contract_passage', where: `contract_id IN (${DEMO_CONTRACTS})` },
  { table: 'retainer_budget', where: `project_id IN (${DEMO_PROJECTS})` },
  { table: 'module', where: `project_id IN (${DEMO_PROJECTS})` },
  {
    table: 'module_dependency',
    where: `from_module IN (${DEMO_MODULES}) AND to_module IN (${DEMO_MODULES})`,
  },
  { table: 'change_request', where: `id IN (${DEMO_REQUESTS})` },
  { table: 'request_module', where: `request_id IN (${DEMO_REQUESTS})` },
  { table: 'decision', where: `request_id IN (${DEMO_REQUESTS})` },
];

/** Builds the query of a table: its demo rows as JSON text, in a stable order. */
export function exportSql(entry: ExportTable): string {
  return `SELECT row_to_json(t)::text AS row FROM ${entry.table} t WHERE ${entry.where} ORDER BY t::text`;
}

/** Builds the query that counts all rows of a table (demo and real). */
export function countSql(table: string): string {
  return `SELECT count(*)::int AS n FROM ${table}`;
}