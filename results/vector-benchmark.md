# Vector benchmark: pgvector vs Qdrant

- Generated: 2026-12-07T11:21:06.936Z
- Git commit: 2ab5140112db07cc07caf4e9f92a3cd3fd06fe1d (the working tree had uncommitted changes)
- Embedding model: Xenova/all-MiniLM-L6-v2 (normalized vectors, cosine distance)
- Queries: ann-queries.jsonl, SHA-256 `dd7d75c37a62297bc429282af64790159d7d486e2950aac9869aa89cfff45b14`
- Corpus: 560 rows in pgvector, 560 points in Qdrant, same text ids in both
- Filter: one project, 28 to 28 rows = 5.0% of the corpus
- Every search asks for the top 10; latency: 5 timed rounds of the 20 queries after one warm-up round

## Settings

|  | pgvector | Qdrant |
| --- | --- | --- |
| version | 0.8.0 | 1.12.1 |
| HNSW build | m=16, ef_construction=64 | m=16, ef_construct=64 |
| search setting | hnsw.ef_search (tested: 10, 40, 100) | hnsw_ef (tested: 10, 40, 100) |
| server defaults | ef_search=40, iterative_scan=off, max_scan_tuples=20000 | - |
| filter support | WHERE clause, applied after the index scan; hnsw.iterative_scan tested: off, relaxed_order, strict_order | payload indexes: category, doc_type, is_demo, project_id |

## Search without a filter

| store | settings | results (mean / min) | ANN recall@10 (mean / min) | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- |
| qdrant | hnsw_ef=10 | 10.00 / 10 | 1.000 / 1.000 | 53.67 | 61.26 |
| qdrant | hnsw_ef=40 | 10.00 / 10 | 1.000 / 1.000 | 56.84 | 60.68 |
| qdrant | hnsw_ef=100 | 10.00 / 10 | 1.000 / 1.000 | 53.29 | 59.90 |
| pgvector | ef_search=10, iterative_scan=off | 10.00 / 10 | 0.995 / 0.900 | 2.55 | 5.49 |
| pgvector | ef_search=40, iterative_scan=off | 10.00 / 10 | 1.000 / 1.000 | 2.39 | 5.53 |
| pgvector | ef_search=100, iterative_scan=off | 10.00 / 10 | 1.000 / 1.000 | 3.81 | 7.68 |

## Search with a filter that keeps about 5% of the rows

| store | settings | results (mean / min) | ANN recall@10 (mean / min) | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- |
| qdrant | hnsw_ef=10 | 10.00 / 10 | 1.000 / 1.000 | 53.59 | 59.13 |
| qdrant | hnsw_ef=40 | 10.00 / 10 | 1.000 / 1.000 | 56.97 | 63.58 |
| qdrant | hnsw_ef=100 | 10.00 / 10 | 1.000 / 1.000 | 53.19 | 60.30 |
| pgvector | ef_search=10, iterative_scan=off | 1.95 / 0 | 0.195 / 0.000 | 3.09 | 6.10 |
| pgvector | ef_search=40, iterative_scan=off | 5.20 / 1 | 0.520 / 0.100 | 1.99 | 5.95 |
| pgvector | ef_search=100, iterative_scan=off | 8.30 / 3 | 0.830 / 0.300 | 1.40 | 3.33 |
| pgvector | ef_search=40, iterative_scan=relaxed_order | 10.00 / 10 | 1.000 / 1.000 | 2.20 | 5.39 |
| pgvector | ef_search=40, iterative_scan=strict_order | 10.00 / 10 | 1.000 / 1.000 | 3.34 | 5.47 |

## Shared ids in the top-10 lists of the two stores

Exact search (the same exact top-10 is expected in both stores):

| filter | shared ids (mean / min) |
| --- | --- |
| none | 10.00 / 10 |
| project | 10.00 / 10 |

Approximate search (pgvector setting against Qdrant with the same ef):

| filter | ef | pgvector iterative scan | shared ids (mean / min) |
| --- | --- | --- | --- |
| none | 10 | off | 9.95 / 9 |
| none | 40 | off | 10.00 / 10 |
| none | 100 | off | 10.00 / 10 |
| project | 10 | off | 1.95 / 0 |
| project | 40 | off | 5.20 / 1 |
| project | 100 | off | 8.30 / 3 |
| project | 40 | relaxed_order | 10.00 / 10 |
| project | 40 | strict_order | 10.00 / 10 |

## pgvector plan of the filtered approximate search

```
Limit
  ->  Index Scan using bench_embedding_hnsw on bench_embedding
        Order By: (embedding <=> '[...]'::vector)
        Filter: (project_id = '72f3e5e0-0919-5506-b85d-0768c3524c91'::uuid)
```

## Notes

- The pgvector runs use a temporary copy of the vectors with only the HNSW index, so the planner cannot choose the B-tree index on project_id and return exact results.
- Recall is the share of the exact top-10 of the same store that the approximate search found.
- Latency is measured in the Node.js process: it includes the network round trip and the parsing of the answer, not only the search.
