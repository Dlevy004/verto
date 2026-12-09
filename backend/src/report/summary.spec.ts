import { fixturesAgree, renderSummary } from './summary';
import { asNumber, parseRedisVersion } from './store-info';
import type { StoreCounts, StoreVersions } from './store-info';

const counts: StoreCounts = {
  postgres: { project: 20, module: 275 },
  postgresTotal: 295,
  mongoPayloads: 240,
  redisKeys: 208,
  redisCachedDecisions: 208,
  neo4jNodes: 515,
  neo4jRelationships: 845,
  pgvectorRows: 560,
  qdrantPoints: 560,
};

const versions: StoreVersions = {
  postgres: '16.4',
  pgvector: '0.8.0',
  mongo: '7.0.14',
  redis: '7.4.1',
  neo4j: '5.26.0',
  qdrant: '1.12.1',
};

describe('asNumber', () => {
  it('keeps numbers and converts driver integers', () => {
    expect(asNumber(5)).toBe(5);
    expect(asNumber({ toString: () => '515' })).toBe(515);
  });
});

describe('parseRedisVersion', () => {
  it('reads the version from the INFO text', () => {
    expect(parseRedisVersion('# Server\r\nredis_version:7.4.1\r\nredis_mode:standalone')).toBe('7.4.1');
    expect(parseRedisVersion('nothing here')).toBe('unknown');
  });
});

describe('fixturesAgree', () => {
  it('is true for equal hashes and false for a changed or missing file', () => {
    expect(fixturesAgree({ 'a.jsonl': 'x' }, { 'a.jsonl': 'x' })).toBe(true);
    expect(fixturesAgree({ 'a.jsonl': 'x' }, { 'a.jsonl': 'y' })).toBe(false);
    expect(fixturesAgree({ 'a.jsonl': 'x' }, {})).toBe(false);
  });
});

describe('renderSummary', () => {
  const base = {
    generatedAt: '2026-12-09T10:00:00.000Z',
    git: { commit: 'abc123', dirty: false },
    counts,
    versions,
    baseline: null,
    tuned: null,
    tuning: null,
    vectorBench: null,
  };

  it('shows the records and versions of every store', () => {
    const text = renderSummary(base);
    expect(text).toContain('| Neo4j |');
    expect(text).toContain('515 / 845');
    expect(text).toContain('0.8.0');
  });

  it('names the command to run when a result file is missing', () => {
    const text = renderSummary(base);
    expect(text).toContain('pnpm evaluate baseline');
    expect(text).toContain('pnpm bench:vector');
  });
});