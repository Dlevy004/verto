# Tuning result: baseline vs tuned

- Baseline run: bb381158c1f3c6fb6a37fbedbdf1a7930295f1a3, tuned run: d0b7c4487c340b6e7fea2a920cc9bfdb1c9f53b1
- Same frozen test files in both runs (the SHA-256 hashes of the test files are equal). This check does not cover the vector corpus.
- The signals collected for all 30 decision cases are identical in both runs, so only the thresholds differ.

## Summary

| metric | baseline | tuned |
| --- | --- | --- |
| Reason accuracy | 15/30 (50.0%) | 23/30 (76.7%) |
| Verdict accuracy | 19/30 (63.3%) | 25/30 (83.3%) |
| Leave-one-out estimate (reasons) | - | 20/30 |
| Passage retrieval recall@5 / MRR (pgvector) | 1.000 / 0.975 | 1.000 / 0.975 |
| Duplicate precision / recall | 0.875 / 0.583 | 0.875 / 0.583 |

## Changed thresholds

| setting | baseline | tuned |
| --- | --- | --- |
| thetaScope | 0.5 | 0.37 |
| thetaExclude | 1 | 0.47 |

The best result was reached by 108 combinations of the scope and the exclusion threshold. The duplicate threshold stays 0.75: the labelled pairs alone would choose 0.64 (F1 0.880), but on the decision cases that value rejects legitimate requests as duplicates.

## Accuracy per rule (verdict and reason both correct)

| expected reason | cases | baseline | tuned |
| --- | --- | --- | --- |
| DUPLICATE | 3 | 2 | 2 |
| EXCLUDED_BY_CONTRACT | 7 | 2 | 5 |
| FROZEN_MODULES | 3 | 1 | 3 |
| IN_SCOPE_OK | 6 | 3 | 6 |
| OUT_OF_SCOPE | 4 | 1 | 0 |
| OVER_RETAINER | 3 | 2 | 3 |
| WARRANTY_BUG | 4 | 4 | 4 |

## Failure classes of the baseline

| class | cases | fixed | still wrong |
| --- | --- | --- | --- |
| Scope threshold too high | 6 | 6 | 0 |
| Exclusion not found | 5 | 3 | 2 |
| Topic similarity is not coverage | 3 | 0 | 3 |
| Duplicate threshold too high | 1 | 0 | 1 |

## Cases that got fixed

| case | expected | before | after |
| --- | --- | --- | --- |
| dc-01 | IN_SCOPE / IN_SCOPE_OK | SCOPE_CREEP / OUT_OF_SCOPE | IN_SCOPE / IN_SCOPE_OK |
| dc-03 | SCOPE_CREEP / EXCLUDED_BY_CONTRACT | SCOPE_CREEP / OUT_OF_SCOPE | SCOPE_CREEP / EXCLUDED_BY_CONTRACT |
| dc-05 | IN_SCOPE / IN_SCOPE_OK | SCOPE_CREEP / OUT_OF_SCOPE | IN_SCOPE / IN_SCOPE_OK |
| dc-14 | SCOPE_CREEP / OVER_RETAINER | SCOPE_CREEP / OUT_OF_SCOPE | SCOPE_CREEP / OVER_RETAINER |
| dc-15 | REQUIRES_ALIGNMENT / FROZEN_MODULES | SCOPE_CREEP / OUT_OF_SCOPE | REQUIRES_ALIGNMENT / FROZEN_MODULES |
| dc-20 | SCOPE_CREEP / EXCLUDED_BY_CONTRACT | SCOPE_CREEP / OUT_OF_SCOPE | SCOPE_CREEP / EXCLUDED_BY_CONTRACT |
| dc-24 | IN_SCOPE / IN_SCOPE_OK | SCOPE_CREEP / OUT_OF_SCOPE | IN_SCOPE / IN_SCOPE_OK |
| dc-25 | SCOPE_CREEP / EXCLUDED_BY_CONTRACT | IN_SCOPE / IN_SCOPE_OK | SCOPE_CREEP / EXCLUDED_BY_CONTRACT |
| dc-28 | REQUIRES_ALIGNMENT / FROZEN_MODULES | SCOPE_CREEP / OUT_OF_SCOPE | REQUIRES_ALIGNMENT / FROZEN_MODULES |

## Cases that got broken by the tuning

| case | expected | before | after |
| --- | --- | --- | --- |
| dc-26 | SCOPE_CREEP / OUT_OF_SCOPE | SCOPE_CREEP / OUT_OF_SCOPE | IN_SCOPE / IN_SCOPE_OK |

## Cases that are still wrong

| case | expected | before | after |
| --- | --- | --- | --- |
| dc-02 | SCOPE_CREEP / OUT_OF_SCOPE | IN_SCOPE / IN_SCOPE_OK | IN_SCOPE / IN_SCOPE_OK |
| dc-10 | SCOPE_CREEP / OUT_OF_SCOPE | IN_SCOPE / IN_SCOPE_OK | SCOPE_CREEP / EXCLUDED_BY_CONTRACT |
| dc-12 | SCOPE_CREEP / EXCLUDED_BY_CONTRACT | SCOPE_CREEP / OUT_OF_SCOPE | SCOPE_CREEP / OUT_OF_SCOPE |
| dc-16 | REJECTED / DUPLICATE | REQUIRES_ALIGNMENT / FROZEN_MODULES | REQUIRES_ALIGNMENT / FROZEN_MODULES |
| dc-17 | SCOPE_CREEP / OUT_OF_SCOPE | IN_SCOPE / IN_SCOPE_OK | IN_SCOPE / IN_SCOPE_OK |
| dc-21 | SCOPE_CREEP / EXCLUDED_BY_CONTRACT | IN_SCOPE / IN_SCOPE_OK | IN_SCOPE / IN_SCOPE_OK |

## How to read these numbers

- The tuning uses the same 30 cases that measure it, so the tuned score is an in-sample result. The leave-one-out estimate is the more honest number: each case is tested with thresholds that were tuned without it.
- The duplicate threshold was fixed after looking at the decision cases, so even the leave-one-out number is slightly optimistic.
- Some cases cannot be fixed with thresholds. The embedding similarity measures how close the topic is, not whether the contract covers the request: covered and uncovered requests have overlapping similarity ranges.
- Passage retrieval does not depend on the thresholds, so it did not change.
