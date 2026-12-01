import {
  ScoredPair,
  confusionMatrix,
  evaluateThreshold,
  recallAtK,
  reciprocalRank,
  sweepThresholds,
} from './metrics';

describe('recallAtK', () => {
  it('counts the share of relevant items in the top k', () => {
    expect(recallAtK(['a', 'b'], ['x', 'a', 'y', 'b'], 3)).toBe(0.5);
    expect(recallAtK(['a', 'b'], ['x', 'a', 'y', 'b'], 4)).toBe(1);
  });

  it('is 0 without relevant items', () => {
    expect(recallAtK([], ['a'], 5)).toBe(0);
  });
});

describe('reciprocalRank', () => {
  it('is 1 / rank of the first relevant item', () => {
    expect(reciprocalRank(['b', 'z'], ['a', 'b', 'c'])).toBe(0.5);
    expect(reciprocalRank(['a'], ['a', 'b'])).toBe(1);
  });

  it('is 0 when no relevant item is ranked', () => {
    expect(reciprocalRank(['z'], ['a', 'b'])).toBe(0);
  });
});

describe('evaluateThreshold', () => {
  const pairs: ScoredPair[] = [
    { id: '1', sim: 0.9, duplicate: true },
    { id: '2', sim: 0.8, duplicate: true },
    { id: '3', sim: 0.7, duplicate: false },
    { id: '4', sim: 0.4, duplicate: true },
    { id: '5', sim: 0.3, duplicate: false },
  ];

  it('computes precision, recall and F1', () => {
    const r = evaluateThreshold(pairs, 0.75);
    expect([r.tp, r.fp, r.fn, r.tn]).toEqual([2, 0, 1, 2]);
    expect(r.precision).toBe(1);
    expect(r.recall).toBeCloseTo(2 / 3);
    expect(r.f1).toBeCloseTo(0.8);
  });

  it('treats a similarity equal to the threshold as a duplicate', () => {
    expect(evaluateThreshold(pairs, 0.8).tp).toBe(2);
  });

  it('uses 0 when nothing is predicted', () => {
    const r = evaluateThreshold(pairs, 0.99);
    expect([r.precision, r.recall, r.f1]).toEqual([0, 0, 0]);
  });
});

describe('sweepThresholds', () => {
  it('covers 0.50 to 0.95 in steps of 0.05', () => {
    const sweep = sweepThresholds([]);
    expect(sweep).toHaveLength(10);
    expect(sweep[0].threshold).toBe(0.5);
    expect(sweep[9].threshold).toBe(0.95);
  });
});

describe('confusionMatrix', () => {
  it('counts expected versus actual labels', () => {
    const m = confusionMatrix(['A', 'B'] as const, [
      { expected: 'A', actual: 'A' },
      { expected: 'A', actual: 'B' },
      { expected: 'B', actual: 'B' },
    ]);
    expect(m).toEqual({ A: { A: 1, B: 1 }, B: { A: 0, B: 1 } });
  });
});