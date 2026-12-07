# Vector benchmark: pgvector vs Qdrant

- Generated: 2026-12-07T12:18:11.887Z
- Git commit: 00796179875a36cd4df15002cc1dd6b4aba5aa38
- Embedding model: Xenova/all-MiniLM-L6-v2 (normalized vectors, cosine distance)
- Queries: ann-queries.jsonl, SHA-256 `dd7d75c37a62297bc429282af64790159d7d486e2950aac9869aa89cfff45b14`
- Corpus: 560 vectors in pgvector and in Qdrant. Checked before the timing: same ids, same project of every id, same embeddings (largest difference of a vector value: 0.00e+0)
- Corpus fingerprint (SHA-256 of the ids, projects and rounded embeddings of the pgvector table): `059be9b4ef0b738a8815e7deb6e4eda3444f9d59840dfcc5cb08dd6de0426f2c`
- Filter: one project, 28 to 28 rows = 5.0% of the corpus
- Every search asks for the top 10; latency: 5 timed rounds of the 20 queries after one warm-up round

## Settings

|  | pgvector | Qdrant |
| --- | --- | --- |
| version | 0.8.0 | 1.12.1 |
| HNSW build | m=16, ef_construction=64 | m=16, ef_construct=64 |
| search setting | hnsw.ef_search (tested: 10, 40, 100) | hnsw_ef (tested: 10, 40, 100) |
| server defaults | ef_search=40, iterative_scan=off, max_scan_tuples=20000 | - |
| filter support | WHERE clause, applied after the index scan; hnsw.iterative_scan tested: off, relaxed_order, strict_order | payload indexes: category, doc_type, project_id |
| index state | HNSW index on a temporary table (the only index of the table) | collection bench_doc_embedding: 560 of 560 vectors indexed; indexing_threshold=10 KB, default_segment_number=1, full_scan_threshold=10 KB |

## Search without a filter

| store | settings | results (mean / min) | ANN recall@10 (mean / min) | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- |
| qdrant | hnsw_ef=10 | 10.00 / 10 | 0.995 / 0.900 | 54.54 | 60.64 |
| qdrant | hnsw_ef=40 | 10.00 / 10 | 1.000 / 1.000 | 55.92 | 58.54 |
| qdrant | hnsw_ef=100 | 10.00 / 10 | 1.000 / 1.000 | 54.20 | 57.51 |
| pgvector | ef_search=10, iterative_scan=off | 10.00 / 10 | 0.990 / 0.900 | 2.39 | 3.77 |
| pgvector | ef_search=40, iterative_scan=off | 10.00 / 10 | 1.000 / 1.000 | 2.52 | 3.90 |
| pgvector | ef_search=100, iterative_scan=off | 10.00 / 10 | 1.000 / 1.000 | 1.83 | 3.57 |

## Search with a filter that keeps about 5% of the rows

| store | settings | results (mean / min) | ANN recall@10 (mean / min) | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- |
| qdrant | hnsw_ef=10 | 10.00 / 10 | 0.990 / 0.800 | 56.04 | 59.45 |
| qdrant | hnsw_ef=40 | 10.00 / 10 | 1.000 / 1.000 | 53.10 | 59.83 |
| qdrant | hnsw_ef=100 | 10.00 / 10 | 1.000 / 1.000 | 55.40 | 58.52 |
| pgvector | ef_search=10, iterative_scan=off | 1.95 / 0 | 0.195 / 0.000 | 1.32 | 2.85 |
| pgvector | ef_search=40, iterative_scan=off | 5.20 / 1 | 0.520 / 0.100 | 1.38 | 2.97 |
| pgvector | ef_search=100, iterative_scan=off | 8.30 / 3 | 0.830 / 0.300 | 1.64 | 3.49 |
| pgvector | ef_search=40, iterative_scan=relaxed_order | 10.00 / 10 | 1.000 / 1.000 | 3.27 | 4.98 |
| pgvector | ef_search=40, iterative_scan=strict_order | 10.00 / 10 | 1.000 / 1.000 | 3.33 | 4.88 |

## Shared ids in the top-10 lists of the two stores

Exact search (the same exact top-10 is expected in both stores):

| filter | shared ids (mean / min) |
| --- | --- |
| none | 10.00 / 10 |
| project | 10.00 / 10 |

Approximate search (pgvector setting against Qdrant with the same ef):

| filter | ef | pgvector iterative scan | shared ids (mean / min) |
| --- | --- | --- | --- |
| none | 10 | off | 9.85 / 9 |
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
- The Qdrant runs use a benchmark copy of the collection with the same HNSW parameters and a low `indexing_threshold` and `full_scan_threshold`. The application collection holds only about 840 KB of vectors, which is below the default indexing threshold of Qdrant: it would answer from a plain scan, and `hnsw_ef` would have no effect. The index state above shows that the graph was built for the benchmark collection.
- The payload indexes of the benchmark collection were created before the vectors were uploaded, so the graph can use them for filtered searches. Qdrant does not report which search path a query used.
- Recall is the share of the exact top-10 of the same store that the approximate search found.
- Latency is measured in the Node.js process: it includes the network round trip and the parsing of the answer, not only the search.
