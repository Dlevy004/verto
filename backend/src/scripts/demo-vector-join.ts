import { QdrantClient } from '@qdrant/js-client-rest';
import { Pool } from 'pg';
import { embed } from '../embeddings/embedder';
import { projectRef } from '../eval/fixture-refs';
import { PG_JOIN_SQL, joinedPassagesPg, joinedPassagesQdrant } from '../vectors/vector-join';

/** Shows the same vector query in pgvector (one SQL statement) and in Qdrant (search + SQL). */
async function main(): Promise<void> {
  const query = process.argv[2] ?? 'Customers want to pay with Apple Pay at checkout';
  const company = process.argv[3] ?? 'Acme';
  const projectId = projectRef(company).id;

  const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
  const qdrant = new QdrantClient({ url: process.env.QDRANT_URL as string });

  try {
    const [vector] = await embed([query]);
    console.log(`Query: "${query}" (project of ${company})\n`);
    console.log(`pgvector: one SQL statement\n${PG_JOIN_SQL}\n`);

    const pg = await joinedPassagesPg(pool, vector, projectId, 5);
    console.log(`pgvector: ${pg.statements} statement`);
    console.table(pg.rows.map((r) => ({ ...r, sim: r.sim.toFixed(4) })));

    const qd = await joinedPassagesQdrant(pool, qdrant, vector, projectId, 5);
    console.log(
      qd.statements === 2
        ? 'Qdrant: 2 round trips (one vector search, one SQL statement)'
        : 'Qdrant: 1 round trip (the vector search found no passage, so no SQL statement was needed)',
    );
    console.table(qd.rows.map((r) => ({ ...r, sim: r.sim.toFixed(4) })));

    const sameOrder = pg.rows.map((r) => r.id).join() === qd.rows.map((r) => r.id).join();
    console.log(`Same passages in the same order: ${sameOrder}`);
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});