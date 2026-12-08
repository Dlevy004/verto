import { changedAfterRefresh, cosineSimilarity, decisionPredatesSource, sameNames } from './copy-status';

describe('cosineSimilarity', () => {
  it('is 1 for vectors with the same direction, whatever their length', () => {
    expect(cosineSimilarity([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
  });

  it('is 0 for orthogonal vectors', () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
  });

  it('rejects vectors of different sizes', () => {
    expect(() => cosineSimilarity([1], [1, 2])).toThrow(/different sizes/);
  });
});

describe('changedAfterRefresh', () => {
  const early = new Date('2026-12-01T10:00:00Z');
  const late = new Date('2026-12-02T10:00:00Z');

  it('is true when the source changed after the refresh', () => {
    expect(changedAfterRefresh(late, early)).toBe(true);
  });

  it('is false when the refresh is newer than the source change', () => {
    expect(changedAfterRefresh(early, late)).toBe(false);
  });

  it('is true when the copy has no refresh time', () => {
    expect(changedAfterRefresh(early, null)).toBe(true);
  });
});

describe('sameNames', () => {
  it('ignores the order and repeated names', () => {
    expect(sameNames(['b', 'a'], ['a', 'b', 'a'])).toBe(true);
  });

  it('detects a difference', () => {
    expect(sameNames(['a'], ['a', 'b'])).toBe(false);
    expect(sameNames([], [])).toBe(true);
  });
});

describe('decisionPredatesSource', () => {
  const early = new Date('2026-12-01T10:00:00Z');
  const late = new Date('2026-12-02T10:00:00Z');

  it('is true when the decision is older than the source change', () => {
    expect(decisionPredatesSource(early, late)).toBe(true);
  });

  it('is false when the decision is newer than the source change', () => {
    expect(decisionPredatesSource(late, early)).toBe(false);
  });

  it('is false when both happened at the same time', () => {
    expect(decisionPredatesSource(early, early)).toBe(false);
  });
});