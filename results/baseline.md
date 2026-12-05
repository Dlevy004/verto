# Evaluation run: baseline

- Generated: 2026-12-04T17:01:22.898Z
- Git commit: bb381158c1f3c6fb6a37fbedbdf1a7930295f1a3
- Embedding model: Xenova/all-MiniLM-L6-v2
- Primary vector store for the decisions: pgvector
- Dataset: change_requests 240, contract_passages 320, pgvector_rows 560, qdrant_points 560

## Thresholds and parameters

```json
{
  "thetaScope": 0.5,
  "thetaExclude": 1,
  "thetaDup": 0.75,
  "topK": 5,
  "exclusionDepth": 20,
  "hoursPerModule": 1.5,
  "baseHours": {
    "FEATURE": 6,
    "BUG": 2,
    "UI_UX": 4,
    "CONTENT": 2,
    "TECHNICAL": 5
  }
}
```

## Fixtures (SHA-256)

| file | sha256 |
| --- | --- |
| decision-cases.jsonl | `ee05e4bb5e0e9666aee9fc91f3ce4c8e59efab770333302d985930787e30b5c4` |
| passage-labels.jsonl | `290ce3a8a7108ce33d41467839e89e17b0ae8a5ef270c10b55e079f5d192490c` |
| duplicate-pairs.jsonl | `a220862a443e6f05b1c9a9b4eb12f909019be16558b01aafe9b193e7b78e3689` |

## Decisions

- Verdict accuracy: 19/30 (63.3%)
- Reason accuracy: 15/30 (50.0%)
- pgvector and Qdrant return the same top passage in 100.0% of the cases

### Accuracy per rule (verdict and reason both correct)

| expected reason | cases | correct |
| --- | --- | --- |
| DUPLICATE | 3 | 2 |
| EXCLUDED_BY_CONTRACT | 7 | 2 |
| FROZEN_MODULES | 3 | 1 |
| IN_SCOPE_OK | 6 | 3 |
| OUT_OF_SCOPE | 4 | 1 |
| OVER_RETAINER | 3 | 2 |
| WARRANTY_BUG | 4 | 4 |

### Confusion matrix (rows: expected, columns: actual)

| expected \ actual | IN_SCOPE | SCOPE_CREEP | REQUIRES_ALIGNMENT | REJECTED |
| --- | --- | --- | --- | --- |
| IN_SCOPE | 7 | 3 | 0 | 0 |
| SCOPE_CREEP | 5 | 9 | 0 | 0 |
| REQUIRES_ALIGNMENT | 0 | 2 | 1 | 0 |
| REJECTED | 0 | 0 | 1 | 2 |

### Failures

| case | expected | actual | scope sim | scope kind | exclude sim | dup sim | blockers | est / left (h) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| dc-01 | IN_SCOPE / IN_SCOPE_OK | SCOPE_CREEP / OUT_OF_SCOPE | 0.50 | INCLUDED | 0.29 | 0.43 | 0 | 9 / 100 |
| dc-02 | SCOPE_CREEP / OUT_OF_SCOPE | IN_SCOPE / IN_SCOPE_OK | 0.57 | INCLUDED | 0.42 | 0.46 | 0 | 12 / 100 |
| dc-03 | SCOPE_CREEP / EXCLUDED_BY_CONTRACT | SCOPE_CREEP / OUT_OF_SCOPE | 0.38 | EXCLUDED | 0.38 | 0.26 | 1 | 18 / 100 |
| dc-05 | IN_SCOPE / IN_SCOPE_OK | SCOPE_CREEP / OUT_OF_SCOPE | 0.42 | INCLUDED | 0.05 | 0.26 | 0 | 7.5 / 100 |
| dc-10 | SCOPE_CREEP / OUT_OF_SCOPE | IN_SCOPE / IN_SCOPE_OK | 0.50 | INCLUDED | 0.48 | 0.58 | 0 | 13.5 / 100 |
| dc-12 | SCOPE_CREEP / EXCLUDED_BY_CONTRACT | SCOPE_CREEP / OUT_OF_SCOPE | 0.35 | INCLUDED | 0.32 | 0.33 | 1 | 18.5 / 100 |
| dc-14 | SCOPE_CREEP / OVER_RETAINER | SCOPE_CREEP / OUT_OF_SCOPE | 0.48 | INCLUDED | 0.32 | 0.50 | 0 | 13.5 / 4 |
| dc-15 | REQUIRES_ALIGNMENT / FROZEN_MODULES | SCOPE_CREEP / OUT_OF_SCOPE | 0.41 | INCLUDED | 0.15 | 0.26 | 1 | 15 / 100 |
| dc-16 | REJECTED / DUPLICATE | REQUIRES_ALIGNMENT / FROZEN_MODULES | 0.51 | INCLUDED | 0.23 | 0.50 | 1 | 18.5 / 100 |
| dc-17 | SCOPE_CREEP / OUT_OF_SCOPE | IN_SCOPE / IN_SCOPE_OK | 0.51 | INCLUDED | 0.32 | 0.42 | 0 | 10.5 / 100 |
| dc-20 | SCOPE_CREEP / EXCLUDED_BY_CONTRACT | SCOPE_CREEP / OUT_OF_SCOPE | 0.41 | EXCLUDED | 0.41 | 0.30 | 0 | 13.5 / 100 |
| dc-21 | SCOPE_CREEP / EXCLUDED_BY_CONTRACT | IN_SCOPE / IN_SCOPE_OK | 0.64 | INCLUDED | 0.28 | 0.62 | 0 | 12.5 / 100 |
| dc-24 | IN_SCOPE / IN_SCOPE_OK | SCOPE_CREEP / OUT_OF_SCOPE | 0.45 | INCLUDED | 0.22 | 0.29 | 0 | 15 / 100 |
| dc-25 | SCOPE_CREEP / EXCLUDED_BY_CONTRACT | IN_SCOPE / IN_SCOPE_OK | 0.52 | INCLUDED | 0.50 | 0.49 | 0 | 9 / 100 |
| dc-28 | REQUIRES_ALIGNMENT / FROZEN_MODULES | SCOPE_CREEP / OUT_OF_SCOPE | 0.48 | INCLUDED | 0.26 | 0.43 | 1 | 10.5 / 100 |

## Passage retrieval

Recall@5 and MRR (ranking depth 10) over 20 labelled requests.

| store | recall@5 | MRR |
| --- | --- | --- |
| pgvector | 1.000 | 0.975 |
| Qdrant | 1.000 | 0.975 |

## Duplicate detection

At the configured threshold 0.75: precision 0.875, recall 0.583, F1 0.700 (TP 7, FP 1, FN 5, TN 12).

Best F1 in the sweep (informational): threshold 0.65, F1 0.880.

| threshold | precision | recall | F1 | TP | FP | FN | TN |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0.50 | 0.706 | 1.000 | 0.828 | 12 | 5 | 0 | 8 |
| 0.55 | 0.750 | 1.000 | 0.857 | 12 | 4 | 0 | 9 |
| 0.60 | 0.750 | 1.000 | 0.857 | 12 | 4 | 0 | 9 |
| 0.65 | 0.846 | 0.917 | 0.880 | 11 | 2 | 1 | 11 |
| 0.70 | 0.833 | 0.833 | 0.833 | 10 | 2 | 2 | 11 |
| 0.75 | 0.875 | 0.583 | 0.700 | 7 | 1 | 5 | 12 |
| 0.80 | 1.000 | 0.333 | 0.500 | 4 | 0 | 8 | 13 |
| 0.85 | 0.000 | 0.000 | 0.000 | 0 | 0 | 12 | 13 |
| 0.90 | 0.000 | 0.000 | 0.000 | 0 | 0 | 12 | 13 |
| 0.95 | 0.000 | 0.000 | 0.000 | 0 | 0 | 12 | 13 |

### Misclassified pairs at the configured threshold

| pair | similarity | is duplicate | note |
| --- | --- | --- | --- |
| dp-01 | 0.7196 | true | paraphrase |
| dp-03 | 0.7193 | true | paraphrase |
| dp-05 | 0.7118 | true | paraphrase |
| dp-09 | 0.6609 | true | paraphrase |
| dp-11 | 0.6046 | true | paraphrase |
| dp-14 | 0.7864 | false | hard negative: different format |
