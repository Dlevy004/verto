import { EXPORT_TABLES, exportSql } from './export-tables';

describe('EXPORT_TABLES', () => {
  it('restricts every table to demo records', () => {
    for (const entry of EXPORT_TABLES) {
      expect({ table: entry.table, demoOnly: entry.where.includes('is_demo') }).toEqual({
        table: entry.table,
        demoOnly: true,
      });
    }
  });

  it('exports the 11 tables of the application data', () => {
    expect(EXPORT_TABLES).toHaveLength(11);
  });

  it('keeps a request only when its project and its submitter are demo records', () => {
    const request = EXPORT_TABLES.find((e) => e.table === 'change_request');
    expect(request?.where).toContain('project_id');
    expect(request?.where).toContain('submitter_id');
  });
});

describe('exportSql', () => {
  it('builds a query with the condition and a stable order', () => {
    expect(exportSql({ table: 'project', where: 'is_demo' })).toBe(
      'SELECT row_to_json(t)::text AS row FROM project t WHERE is_demo ORDER BY t::text',
    );
  });
});