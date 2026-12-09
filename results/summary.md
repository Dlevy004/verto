# Verto: numbers for the report

- Generated: 2026-12-09T09:55:20.634Z
- Git commit: d75d7f3655790df212ad769c10655a12877ab325 (the working tree had uncommitted changes)

## Data (records per store)

| store | what is stored | records | version |
| --- | --- | --- | --- |
| PostgreSQL | rows of 15 tables | 2132 | 16.10 (Debian 16.10-1.pgdg12+1) |
| MongoDB | request payloads (original submissions) | 240 | 7.0.45 |
| Redis | cached decisions (TTL 300 s: the count falls when entries expire) | 208 | 7.4.12 |
| Neo4j | nodes / relationships (modules, requests) | 515 / 845 | 5.26.32 |
| pgvector | embedded texts (passages and requests) | 560 | 0.8.0 |
| Qdrant | points (the same texts) | 560 | 1.12.1 |

Rows per PostgreSQL table:

| table | rows |
| --- | --- |
| app_user | 44 |
| project | 20 |
| project_member | 100 |
| contract | 20 |
| contract_passage | 320 |
| retainer_budget | 60 |
| module | 275 |
| module_dependency | 360 |
| change_request | 240 |
| request_module | 485 |
| decision | 208 |
| hours_reservation | 0 |
| comment | 0 |
| attachment | 0 |
| audit_log | 0 |

## Decisions (30 frozen test cases)

| metric | baseline | tuned |
| --- | --- | --- |
| Reason accuracy | 15/30 (50.0%) | 23/30 (76.7%) |
| Verdict accuracy | 19/30 (63.3%) | 25/30 (83.3%) |
| Leave-one-out estimate (reasons) | - | 20/30 |

Changed settings:

| setting | baseline | tuned |
| --- | --- | --- |
| thetaScope | 0.5 | 0.37 |
| thetaExclude | 1 | 0.47 |

The tuned score is measured on the same cases that were used for the tuning (in-sample). The leave-one-out estimate is the more honest number.

## Passage retrieval and duplicate detection (independent of the thresholds)

| store | recall@5 | MRR |
| --- | --- | --- |
| pgvector | 1.000 | 0.975 |
| Qdrant | 1.000 | 0.975 |

Duplicate detection at 0.75: precision 0.875, recall 0.583, F1 0.700.

## Vector benchmark (pgvector vs Qdrant, 20 frozen queries)

Corpus: 560 vectors, filter keeps 5.0% of the rows. Corpus fingerprint `059be9b4ef0b738a8815e7deb6e4eda3444f9d59840dfcc5cb08dd6de0426f2c`.

Without a filter:

| store | settings | results | ANN recall@10 | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- |
| qdrant | hnsw_ef=10 | 10.00 | 0.995 | 54.54 | 60.64 |
| qdrant | hnsw_ef=40 | 10.00 | 1.000 | 55.92 | 58.54 |
| qdrant | hnsw_ef=100 | 10.00 | 1.000 | 54.20 | 57.51 |
| pgvector | ef_search=10, iterative_scan=off | 10.00 | 0.990 | 2.39 | 3.77 |
| pgvector | ef_search=40, iterative_scan=off | 10.00 | 1.000 | 2.52 | 3.90 |
| pgvector | ef_search=100, iterative_scan=off | 10.00 | 1.000 | 1.83 | 3.57 |

With the 5% filter:

| store | settings | results | ANN recall@10 | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- |
| qdrant | hnsw_ef=10 | 10.00 | 0.990 | 56.04 | 59.45 |
| qdrant | hnsw_ef=40 | 10.00 | 1.000 | 53.10 | 59.83 |
| qdrant | hnsw_ef=100 | 10.00 | 1.000 | 55.40 | 58.52 |
| pgvector | ef_search=10, iterative_scan=off | 1.95 | 0.195 | 1.32 | 2.85 |
| pgvector | ef_search=40, iterative_scan=off | 5.20 | 0.520 | 1.38 | 2.97 |
| pgvector | ef_search=100, iterative_scan=off | 8.30 | 0.830 | 1.64 | 3.49 |
| pgvector | ef_search=40, iterative_scan=relaxed_order | 10.00 | 1.000 | 3.27 | 4.98 |
| pgvector | ef_search=40, iterative_scan=strict_order | 10.00 | 1.000 | 3.33 | 4.88 |

Shared ids in the exact top-10 lists: none 10.0 (min 10), project 10.0 (min 10).

## Consistency checks

| check | result |
| --- | --- |
| baseline and tuned run used the same test files | yes |
| tuning result and tuned run used the same test files | yes |

## Where the numbers come from

| numbers | command | output |
| --- | --- | --- |
| decision accuracy before / after tuning | `pnpm evaluate baseline`, `pnpm evaluate tuned` | results/baseline.json, results/tuned.json |
| thresholds, leave-one-out, sensitivity | `pnpm tune` | results/tuning.json |
| what the tuning fixed and broke | `pnpm compare` | results/comparison.md |
| pgvector vs Qdrant | `pnpm bench:vector` | results/vector-benchmark.json / .md |
| join query in both stores | `pnpm demo:vector-join` | console |
| approval concurrency (PostgreSQL) | `pnpm demo:pg-concurrency` | console |
| cache, lock, stale entry (Redis) | `pnpm demo:redis` | console |
| failing inserts (MongoDB) | `pnpm demo:mongo-validation` | console |
| graph queries (Neo4j) | `pnpm demo:graph` | console |
| update across stores | `pnpm demo:cross-store-update` | console |
| records and versions per store | `pnpm report:numbers` | results/summary.md |
