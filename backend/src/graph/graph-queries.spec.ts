import { OPEN_WORK_SQL, summarizeImpact } from './graph-queries';

describe('summarizeImpact', () => {
  it('finds the frozen modules among the affected ones', () => {
    const impact = summarizeImpact([
      { id: '1', name: 'CheckoutFlow', frozen: false },
      { id: '2', name: 'InventoryService', frozen: true },
    ]);
    expect(impact.modules).toHaveLength(2);
    expect(impact.blockers.map((m) => m.name)).toEqual(['InventoryService']);
  });

  it('treats a missing frozen flag as not frozen', () => {
    const impact = summarizeImpact([{ id: '1', name: 'CartPage', frozen: null }]);
    expect(impact.blockers).toEqual([]);
    expect(impact.modules[0].frozen).toBe(false);
  });

  it('returns an empty impact for no rows', () => {
    expect(summarizeImpact([])).toEqual({ modules: [], blockers: [] });
  });
});

describe('OPEN_WORK_SQL', () => {
  it('lists only requests of the current sprint, not approved (backlog) ones', () => {
    expect(OPEN_WORK_SQL).toContain("cr.status = 'IN_SPRINT'");
    expect(OPEN_WORK_SQL).not.toContain('APPROVED');
  });

  it('can leave out one request', () => {
    expect(OPEN_WORK_SQL).toContain('cr.id <> $2::uuid');
  });
});