import { Pool } from 'pg';
import {
  AFFECTED_MODULES_CYPHER,
  COMMON_DEPENDENTS_CYPHER,
  OPEN_WORK_SQL,
  affectedModules,
  commonDependents,
  openWorkOnModules,
} from '../graph/graph-queries';
import { createNeo4j } from './neo4j-runner';

/** Shows the three graph queries on two demo requests, and the PostgreSQL query that follows the graph result. */
async function main(): Promise<void> {
  const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
  const neo = createNeo4j();

  try {
    const requests = await pool.query<{ id: string; seq: number; title: string }>(
      `SELECT cr.id, cr.seq, cr.title
         FROM change_request cr JOIN project p ON p.id = cr.project_id
        WHERE p.is_demo AND p.name ILIKE '%Acme%'
        ORDER BY cr.seq LIMIT 5`,
    );
    if (requests.rows.length < 5) throw new Error('No demo requests found. Run `pnpm seed` first.');
    const a = requests.rows[0];
    const b = requests.rows[4];

    console.log(`Request A: #${a.seq} ${a.title}`);
    console.log(`Request B: #${b.seq} ${b.title}\n`);

    console.log(`N1: affected modules of a request\n${AFFECTED_MODULES_CYPHER}\n`);
    for (const request of [a, b]) {
      const impact = await affectedModules(neo.read, request.id);
      console.log(
        `#${request.seq}: ${impact.modules.length} affected modules, ${impact.blockers.length} blockers`,
      );
      console.table(impact.modules.map((m) => ({ module: m.name, frozen: m.frozen })));
    }

    console.log(`N2: modules that both requests affect\n${COMMON_DEPENDENTS_CYPHER}\n`);
    const common = await commonDependents(neo.read, a.id, b.id);
    console.table(common.map((m) => ({ module: m.name })));

    console.log(`N3: one PostgreSQL statement for the graph result\n${OPEN_WORK_SQL}\n`);
    const impactOfA = await affectedModules(neo.read, a.id);
    const work = await openWorkOnModules(
      pool,
      impactOfA.modules.map((m) => m.id),
      a.id,
    );
    console.log(`Requests in progress that touch the ${impactOfA.modules.length} modules of #${a.seq}:`);
    console.table(work);
  } finally {
    await pool.end();
    await neo.driver.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});