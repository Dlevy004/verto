import Redis from 'ioredis';
import { Pool } from 'pg';
import { warmDecisionCache } from './decision-cache';

/** A stored decision row, as PostgreSQL returns it. */
const storedDecision = {
  id: 'd1',
  request_id: 'r1',
  revision: 1,
  verdict: 'IN_SCOPE',
  reason_codes: ['IN_SCOPE_OK'],
  signals: {},
  decided_by: 'ENGINE',
  is_override: false,
  created_at: new Date('2026-12-01T10:00:00Z'),
};

/** Builds a fake pool: the first query lists the request ids, every other query returns one decision. */
function fakePool(requestIds: string[]): Pool {
  return {
    query: jest.fn(async (sql: string) =>
      sql.includes('SELECT DISTINCT d.request_id')
        ? { rows: requestIds.map((request_id) => ({ request_id })) }
        : { rows: [{ ...storedDecision }] },
    ),
  } as unknown as Pool;
}

/** Builds a fake Redis: nothing is cached yet, and the fenced fills return the given results in order. */
function fakeRedis(fillResults: number[]): Redis {
  const evalMock = jest.fn();
  for (const result of fillResults) evalMock.mockResolvedValueOnce(result);
  return { get: jest.fn(async () => null), eval: evalMock } as unknown as Redis;
}

describe('warmDecisionCache', () => {
  it('counts the decisions that reached the cache', async () => {
    const count = await warmDecisionCache(fakeRedis([1, 1]), fakePool(['r1', 'r2']), ['p1']);
    expect(count).toBe(2);
  });

  it('does not count a decision whose fill was rejected', async () => {
    const count = await warmDecisionCache(fakeRedis([1, 0]), fakePool(['r1', 'r2']), ['p1']);
    expect(count).toBe(1);
  });

  it('returns 0 when there are no decisions', async () => {
    expect(await warmDecisionCache(fakeRedis([]), fakePool([]), ['p1'])).toBe(0);
  });
});