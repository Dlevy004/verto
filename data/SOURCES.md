# Data sources

All data in the five stores is **generated** by `pnpm seed`. No real data and no public dataset is used.

## How it is generated

- `backend/src/scripts/seed.ts` is the generator. It uses a fixed random seed (`faker.seed(42)`) and
  ids that are derived from names (UUID version 5), so a run always creates the same records.
- Names of people come from `@faker-js/faker`. They are fictional. E-mail addresses use the reserved
  domain `.example`.
- Companies and projects: 20 fictional companies, each with one project. The projects follow four
  templates (web shop, mobile API, analytics dashboard, booking platform). The templates, with their
  modules and dependencies, are in `backend/src/scripts/data/templates.ts`.
- Contract passages (16 per project, 320 in total; included and excluded work) are in
  `backend/src/scripts/data/passages.ts`. Some numbers inside them are random per project.
- Change requests (12 ideas per template, 240 in total, with the expected verdict) are in
  `backend/src/scripts/data/requests.ts`.
- The template texts were written for this project. They were drafted with the help of an AI assistant
  (Claude) and reviewed by the author. <!-- keep or edit this sentence, it is the author's statement -->
- Dates (creation times, retainer months) are relative to the day of the seed run. Everything else is the same in every run.

## Size per store (after `pnpm seed`)

| Store | Records |
| --- | --- |
| PostgreSQL | 11 tables with data, 2,132 rows. Main tables: 240 requests, 320 passages, 275 modules, 360 dependencies, 485 request-module links |
| MongoDB | 240 request payloads |
| Redis | 208 cached decisions (they have a TTL of 300 s, so the count falls over time) |
| Neo4j | 515 nodes, 845 relationships |
| pgvector | 560 embedded texts (320 passages and 240 requests) |
| Qdrant | 560 points (the same texts) |

`pnpm report:numbers` prints the live counts and writes them to `results/summary.md`.

## Derived copies

PostgreSQL and MongoDB hold the original records. The Redis entries, the vectors and the Neo4j nodes are
copies. Each cached decision, each vector row or point, and each Neo4j node keeps the id of its source and
the time of its last refresh. The Neo4j relationships (`DEPENDS_ON`, `TOUCHES`) have no such properties:
they are rebuilt together with the nodes of their project.
The embeddings come from the model `all-MiniLM-L6-v2` (384 dimensions, normalized).

## Snapshot

- `data/export/` is a snapshot of the generated data as JSON Lines files (`pnpm data:export`).
  The vectors are not exported: `pnpm embed` rebuilds them.
- The export contains **demo records only**. Records that are not demo records are left out, and the
  command prints how many were skipped per file. Check `git diff data/export` before you commit a new snapshot.
- The dates in the snapshot (creation times, retainer months) depend on the day of the seed run,
  so a new export changes them.

## How demo records are identified and removed

| Store | How demo records are identified |
| --- | --- |
| PostgreSQL | `app_user.is_demo` and `project.is_demo`. All other tables belong to a demo project through foreign keys: contracts, retainer budgets, modules and requests through the project; passages through their contract; dependencies through their modules; request-module links, decisions, comments and attachments through their request; audit entries through the project. |
| MongoDB | `is_demo: true` on the payload document |
| Neo4j | the `is_demo` property of the nodes |
| Qdrant | the `is_demo` payload field |
| pgvector | the rows belong to a project and are deleted with it |
| Redis | the keys have no project or demo flag; they use the request id (`request:<request id>:decision`). `pnpm seed:clear` drops all cached decisions, because the cache is rebuilt on demand |

**Warning.** `pnpm seed:clear` deletes demo projects with everything inside them, also requests that
were added to a demo project later, whoever created them. It also deletes the demo users and the rows
that depend on them, for example the membership of a demo user in another project. Clear the demo data
before you add real data, and save or move anything real that is linked to a demo record first.