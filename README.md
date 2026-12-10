# verto

The *verto* helps a software agency decide what to do with change requests from its clients.
When a client asks for a change, *verto* checks the request against the signed contract, the
hours left in the monthly retainer, the dependencies between modules and earlier requests,
and gives one of four verdicts: `IN_SCOPE`, `SCOPE_CREEP`, `REQUIRES_ALIGNMENT` or `REJECTED`.

## The role of the five stores

The decision uses five data stores. Each one keeps the data that fits it best.

| Store | What it holds | Why it is kept here |
| --- | --- | --- |
| PostgreSQL | users, projects, contracts, retainer budgets, requests, decisions | These are structured, linked records where transactions and integrity rules (foreign keys, checks, versioned updates) matter. |
| MongoDB | the original request submissions | The fields differ per request type, so they are flexible documents, and the database enforces the structure of each type with a `$jsonSchema` validator. |
| Redis | cached decisions, triage locks | Computing a decision is slow but reading it is frequent, so it is cached in memory with a TTL, and an atomic lock stops two triage runs of the same request. |
| Neo4j | modules and their dependencies | "What does this change affect?" is a walk through dependency chains of any depth, which one graph pattern expresses. |
| pgvector and Qdrant | embeddings of contract passages and earlier requests | "Is this covered by the contract?" and "was this asked before?" depend on meaning, not keywords, so texts are searched by similarity. The two vector stores hold the same data and are compared side by side. |

PostgreSQL and MongoDB hold the original data. The cached decisions, the graph and the vectors are
copies with a source id and a refresh time.

## Quick start

You need Node.js, pnpm, and Docker Desktop. The first embedding run downloads
a model of about 90 MB, so it needs an internet connection.

```bash
pnpm install
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
docker compose up -d --wait   # starts PostgreSQL + pgvector, MongoDB, Redis, Neo4j and Qdrant
pnpm seed                     # generates the demo data in all five stores
```

PostgreSQL is published on port 5433 of the host (the container uses 5432).

Clear the demo data with `pnpm seed:clear` before you add real data. It deletes the demo projects with
everything inside them (also requests that were added to them later), the demo users, and the rows that
depend on them, for example the membership of a demo user in another project. Real projects and users
are kept, but save anything real that is linked to a demo record first.x0

## Commands

| Command | What it does |
| --- | --- |
| `pnpm db:up`, `pnpm db:stop` | start or stop the five stores |
| `pnpm db:reset [store]` | delete the data of a store and start it again (asks first) |
| `pnpm seed`, `pnpm seed:clear` | generate or remove the demo data |
| `pnpm embed` | rebuild the vectors in pgvector and Qdrant |
| `pnpm evaluate [name]` | measure the decisions, passage retrieval and duplicate detection on the frozen tests (the normal run is `pnpm evaluate tuned`) |
| `pnpm data:export` | export a snapshot of the demo data to `data/export` (real records are never exported) |
| `pnpm tune`, `pnpm compare` | tune the thresholds, then compare the tuned run with the baseline |
| `pnpm bench:vector` | pgvector against Qdrant: ANN recall, shared ids, 5% filter, latency |
| `pnpm demo:*` | demos of the required queries (see below) |
| `pnpm report:numbers` | records and versions per store, key results, consistency checks |
| `pnpm --filter backend test` | unit tests |

## Where to find each result

| Topic | Command | Output |
| --- | --- | --- |
| Approval with a versioned update, two concurrent approvals | `pnpm demo:pg-concurrency` | console |
| Failing inserts per request type (`$jsonSchema`) | `pnpm demo:mongo-validation` | console |
| Cache-aside, TTL, lock, stale entry | `pnpm demo:redis` | console |
| Graph queries and the PostgreSQL query that follows | `pnpm demo:graph` | console |
| One query joined with business tables, in pgvector and in Qdrant | `pnpm demo:vector-join` | console |
| One source update and its derived copies | `pnpm demo:cross-store-update` | console |
| Accuracy before and after tuning | `pnpm evaluate tuned`, `pnpm compare` (against the committed `results/baseline.json`) | `results/` |
| pgvector against Qdrant | `pnpm bench:vector` | `results/vector-benchmark.md` |
| All numbers on one page | `pnpm report:numbers` | `results/summary.md` |

## Tests and labels

The test cases and labels were written before any tuning and are in `tests/`:

- `decision-cases.jsonl`: 30 requests with the expected verdict and reason
- `passage-labels.jsonl`: 20 requests with the contract passages that cover them
- `duplicate-pairs.jsonl`: 25 labelled pairs (12 duplicates)
- `ann-queries.jsonl`: 20 queries for the vector benchmark

`results/baseline.*` is the run before tuning, and it is committed. The normal workflow is
`pnpm evaluate tuned` and `pnpm compare`. The baseline is never overwritten by accident: to create it
again on purpose, delete `results/baseline.*` (the deletion shows up in git) and run
`pnpm evaluate baseline`; that run always uses the pre-tuning configuration. The SHA-256 hashes of
the test files are stored in every result file, so a result can always be tied to the test version it used.

## Data

See [data/SOURCES.md](data/SOURCES.md): the data is generated with a fixed seed, and a snapshot is in `data/export`.

## Vector stores: pgvector and Qdrant

Both stores hold the same 560 vectors (320 contract passages and 240 earlier requests): the same
`all-MiniLM-L6-v2` embeddings (384 dimensions, normalized), cosine distance and the same text ids
(`dcp-0001`, `drq-0001`, ...). Before every benchmark the code checks that the two stores match
(ids, project of every id, and the embeddings within a small tolerance).

| | pgvector | Qdrant |
| --- | --- | --- |
| What it is | an extension of PostgreSQL; vectors are a column in a table | a separate vector database with its own API |
| Role in Verto | **primary** store of the decision engine: the nearest contract passages and the duplicate check | **second copy**: it runs the same searches in shadow mode (the decision details record whether both stores return the same top passage) and is the other side of the benchmark |
| Business data | one SQL statement joins the search with contracts, projects and retainer hours | the search returns ids; a second SQL statement loads the business data |
| Consistency | in the same database as the business data (transactions) | a derived copy: it must be refreshed from PostgreSQL (`pnpm embed`) |
| Filtering | a `WHERE` clause that is applied after the HNSW index scan | payload indexes (`project_id`, `doc_type`, `category`); the filter is part of the search |
| Index tuning | `hnsw.ef_search`, `hnsw.iterative_scan` (pgvector 0.8) | `hnsw_ef`, `indexing_threshold`, `full_scan_threshold` |

**What the benchmark shows** (`pnpm bench:vector`, 20 frozen queries, top-10, results in
`results/vector-benchmark.md`). ANN recall@10 is the share of the exact top-10 of the same store that
the HNSW search found.

- The exact top-10 lists of the two stores share 10 of 10 ids for every query, with and without the filter.
- Without a filter, both stores find almost all neighbours: recall 0.990 / 1.000 / 1.000 (pgvector) and
  0.995 / 1.000 / 1.000 (Qdrant) for `ef` = 10 / 40 / 100.
- With a filter that keeps 5.0% of the rows (one project, 28 of 560 vectors), pgvector **without iterative
  scan returns fewer results than asked for**: 1.95 / 5.20 / 8.30 of 10 (recall 0.195 / 0.520 / 0.830).
  The index finds `ef_search` candidates first and the filter removes most of them. With
  `hnsw.iterative_scan` = `relaxed_order` or `strict_order` it returns 10 results with recall 1.000.
  Qdrant, with payload indexes, returns 10 results with recall 0.990 / 1.000 / 1.000.
- The join query (`pnpm demo:vector-join`) needs one SQL statement in pgvector and a vector search plus
  one SQL statement in Qdrant, and both return the same five passages in the same order.

**How to read the results.** The corpus is small (560 vectors). The application collection of Qdrant holds
about 840 KB, which is below its default indexing threshold, so Qdrant would answer from a plain scan.
The benchmark therefore uses a copy of the collection with a low `indexing_threshold`, so the HNSW graph is
built, and reports the index state. The pgvector runs use a temporary table with only the HNSW index, so
the planner cannot use the B-tree index on `project_id` and return exact results. The latency numbers are
measured in the Node.js process and include the network round trip; the Qdrant values (about 55 ms) are
dominated by client and transport overhead on this setup, so they must not be read as a search-speed comparison.

**Which store to choose.** pgvector is the simpler choice when the vectors belong to data that is already in
PostgreSQL: one system, one transaction, joins in SQL, and enough for a corpus of this size, as long as
filtered searches use iterative scan. Qdrant is the better fit when the vector search is large or very
filter-heavy, or needs to scale on its own, at the price of a second system that must be kept in sync.

## Measured results on the test cases

The 30 decision cases, 20 passage labels and 25 duplicate pairs in `tests/` were written and committed
before any tuning. Every result file stores the SHA-256 hash of the test files, and `pnpm compare` stops
if the hashes of two runs differ.

| Command | What it measures |
| --- | --- |
| `pnpm evaluate tuned` | the decisions, the passage retrieval and the duplicate detection with the current thresholds |
| `pnpm compare` | the difference to the committed pre-tuning run (`results/baseline.*`), case by case |
| `pnpm tune` | the threshold search, with a leave-one-out estimate and a sensitivity table |

Results (see `results/summary.md` and `results/comparison.md`):

| Metric | Before tuning | After tuning |
| --- | --- | --- |
| Correct reason (30 cases) | 15/30 (50.0%) | 23/30 (76.7%) |
| Correct verdict (30 cases) | 19/30 (63.3%) | 25/30 (83.3%) |
| Leave-one-out estimate (reasons) | - | 20/30 |
| Passage retrieval recall@5 / MRR | 1.000 / 0.975 | unchanged (does not depend on the thresholds) |
| Duplicate detection at 0.75 (precision / recall) | 0.875 / 0.583 | unchanged |

The tuning changed `thetaScope` from 0.50 to 0.37 and switched on the exclusion signal (`thetaExclude` 0.47).
It fixed 9 cases and broke 1 (`dc-26`). The tuned score is measured on the same 30 cases that were used for
the tuning, so the leave-one-out estimate is the more honest number.

## Known limit

The embedding similarity measures how close the topic of a request is, not whether the contract
covers it. Covered and uncovered requests have overlapping similarity ranges, so no threshold can
separate them. This is the failure case of the project (see `results/comparison.md`).

## Layout

```
backend/    NestJS project: engine, stores, evaluation, benchmark, scripts
frontend/   React + Vite + Tailwind (UI work in progress)
db/         initial schema of PostgreSQL and the validator of MongoDB
tests/      frozen test cases and labels
results/    measured results (JSON and Markdown)
data/       data sources and a snapshot of the generated data
docs/       UI design
```