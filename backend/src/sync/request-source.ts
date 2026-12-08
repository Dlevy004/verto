import { Db } from 'mongodb';
import { Pool } from 'pg';

/** The editable source data of a change request: its text and the modules it touches. */
export interface RequestSourceChange {
  title: string;
  body: string;
  moduleNames: string[];
}

/** The source data of a request as it was, so a demo can put it back. */
export interface RequestSourceSnapshot {
  requestId: string;
  title: string;
  updatedAt: Date;
  moduleIds: string[];
  markdownRaw: string;
  richText: unknown;
}

/** Builds the rich text document of a plain text body (the same shape as in the seed). */
function richTextOf(body: string): unknown {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: body }] }] };
}

/** Reads the current source data of a request from PostgreSQL and MongoDB. */
export async function snapshotRequestSource(
  pool: Pool,
  mongo: Db,
  requestId: string,
): Promise<RequestSourceSnapshot> {
  const request = await pool.query<{ title: string; updated_at: Date }>(
    'SELECT title, updated_at FROM change_request WHERE id = $1',
    [requestId],
  );
  const modules = await pool.query<{ module_id: string }>(
    'SELECT module_id FROM request_module WHERE request_id = $1',
    [requestId],
  );
  const payload = await mongo.collection('request_payloads').findOne({ request_id: requestId });
  if (!request.rows[0] || !payload) throw new Error(`Change request not found: ${requestId}`);

  return {
    requestId,
    title: request.rows[0].title,
    updatedAt: request.rows[0].updated_at,
    moduleIds: modules.rows.map((m) => m.module_id),
    markdownRaw: payload.markdown_raw as string,
    richText: payload.rich_text,
  };
}

/** Replaces the modules of a request in PostgreSQL (inside the transaction of the caller). */
async function replaceModules(
  client: { query: Pool['query'] },
  requestId: string,
  moduleIds: string[],
): Promise<void> {
  await client.query('DELETE FROM request_module WHERE request_id = $1', [requestId]);
  for (const moduleId of moduleIds) {
    await client.query('INSERT INTO request_module (request_id, module_id) VALUES ($1, $2)', [
      requestId,
      moduleId,
    ]);
  }
}

/**
 * Changes the source record of a request: title and modules in PostgreSQL, text in MongoDB.
 * PostgreSQL goes first. The two writes are not atomic: if the MongoDB update fails, the
 * sources disagree. The real edit path of the API needs a compensation step for this.
 * The change time is passed in, so it comes from the same clock as the refresh times of the copies.
 */
export async function updateRequestSource(
  pool: Pool,
  mongo: Db,
  requestId: string,
  change: RequestSourceChange,
  changedAt: Date = new Date(),
): Promise<void> {
  const project = await pool.query<{ project_id: string }>(
    'SELECT project_id FROM change_request WHERE id = $1',
    [requestId],
  );
  if (!project.rows[0]) throw new Error(`Change request not found: ${requestId}`);

  const wanted = [...new Set(change.moduleNames)];
  const modules = await pool.query<{ id: string; name: string }>(
    'SELECT id, name FROM module WHERE project_id = $1 AND name = ANY($2::text[])',
    [project.rows[0].project_id, wanted],
  );
  if (modules.rows.length !== wanted.length) {
    const found = new Set(modules.rows.map((m) => m.name));
    throw new Error(`Unknown module(s): ${wanted.filter((n) => !found.has(n)).join(', ')}`);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE change_request SET title = $2, updated_at = $3 WHERE id = $1', [
      requestId,
      change.title,
      changedAt,
    ]);
    await replaceModules(client, requestId, modules.rows.map((m) => m.id));
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }

  const updated = await mongo
    .collection('request_payloads')
    .updateOne(
      { request_id: requestId },
      { $set: { markdown_raw: change.body, rich_text: richTextOf(change.body) } },
    );
  if (updated.matchedCount !== 1) throw new Error(`Missing MongoDB payload for request: ${requestId}`);
}

/** Puts the source data of a request back to a snapshot (used by the demos). */
export async function restoreRequestSource(
  pool: Pool,
  mongo: Db,
  snapshot: RequestSourceSnapshot,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE change_request SET title = $2, updated_at = $3 WHERE id = $1', [
      snapshot.requestId,
      snapshot.title,
      snapshot.updatedAt,
    ]);
    await replaceModules(client, snapshot.requestId, snapshot.moduleIds);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }

  await mongo
    .collection('request_payloads')
    .updateOne(
      { request_id: snapshot.requestId },
      { $set: { markdown_raw: snapshot.markdownRaw, rich_text: snapshot.richText } },
    );
}