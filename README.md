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