import { percentile, sharedIds, summarizeLatency } from './stats';

describe('percentile', () => {
  it('returns the middle value for the 50th percentile', () => {
    expect(percentile([4, 1, 3, 2], 50)).toBe(2.5);
    expect(percentile([1, 2, 3], 50)).toBe(2);
  });

  it('interpolates between the two nearest values', () => {
    expect(percentile([1, 2, 3, 4], 95)).toBeCloseTo(3.85);
  });

  it('handles the edges and an empty list', () => {
    expect(percentile([5, 9], 0)).toBe(5);
    expect(percentile([5, 9], 100)).toBe(9);
    expect(percentile([], 50)).toBe(0);
  });
});

describe('sharedIds', () => {
  it('counts the ids that are in both lists', () => {
    expect(sharedIds(['a', 'b', 'c'], ['c', 'a', 'x'])).toBe(2);
    expect(sharedIds(['a'], [])).toBe(0);
  });

  it('counts a repeated id only once', () => {
    expect(sharedIds(['a', 'a'], ['a', 'a'])).toBe(1);
  });
});

describe('summarizeLatency', () => {
  it('gives p50, p95, mean and the number of samples', () => {
    const summary = summarizeLatency([1, 2, 3, 4]);
    expect(summary.p50).toBe(2.5);
    expect(summary.mean).toBe(2.5);
    expect(summary.samples).toBe(4);
  });
});