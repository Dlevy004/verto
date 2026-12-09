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

PostgreSQL and MongoDB hold the original records. The Redis entries, the Neo4j graph and the vectors are
copies. Each copy keeps the id of its source and the time of its last refresh.
The embeddings come from the model `all-MiniLM-L6-v2` (384 dimensions, normalized).

## Snapshot and removal

- `data/export/` is a snapshot of the generated data as JSON Lines files (`pnpm data:export`).
  The vectors are not exported: `pnpm embed` rebuilds them.
- Every demo record has `is_demo = true` (PostgreSQL, MongoDB) or a `project_id` of a demo project
  (the other stores). `pnpm seed:clear` removes all of it and leaves real data untouched.