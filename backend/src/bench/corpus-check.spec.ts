import {
  CorpusRow,
  assertExactCandidates,
  compareCorpora,
  corpusDigest,
} from './corpus-check';

/** Builds a small corpus of three rows in two projects. */
function makeCorpus(): CorpusRow[] {
  return [
    { id: 'dcp-0001', projectId: 'p1', vector: [1, 0, 0] },
    { id: 'dcp-0002', projectId: 'p1', vector: [0, 1, 0] },
    { id: 'drq-0001', projectId: 'p2', vector: [0, 0, 1] },
  ];
}

describe('compareCorpora', () => {
  it('accepts identical corpora', () => {
    const result = compareCorpora(makeCorpus(), makeCorpus());
    expect(result.rows).toBe(3);
    expect(result.maxDifference).toBe(0);
  });

  it('accepts a tiny difference that comes from normalization', () => {
    const qdrant = makeCorpus();
    qdrant[0].vector = [1 + 1e-7, 1e-8, 0];
    expect(() => compareCorpora(makeCorpus(), qdrant)).not.toThrow();
  });

  it('rejects a stale embedding even when the counts and ids are equal', () => {
    const qdrant = makeCorpus();
    qdrant[1].vector = [0.6, 0.8, 0]; // the old embedding of an edited passage
    expect(() => compareCorpora(makeCorpus(), qdrant)).toThrow(/embedding of dcp-0002 is different/);
  });

  it('rejects a different number of vectors', () => {
    expect(() => compareCorpora(makeCorpus(), makeCorpus().slice(1))).toThrow(
      /different number of vectors/,
    );
  });

  it('rejects an id that Qdrant does not have, even with equal counts', () => {
    const qdrant = makeCorpus();
    qdrant[2].id = 'drq-9999';
    expect(() => compareCorpora(makeCorpus(), qdrant)).toThrow(/no point for 1 ids.*drq-0001/);
  });

  it('rejects an id with a different project', () => {
    const qdrant = makeCorpus();
    qdrant[0].projectId = 'p2';
    expect(() => compareCorpora(makeCorpus(), qdrant)).toThrow(/dcp-0001 belongs to a different project/);
  });

  it('rejects vectors of different sizes', () => {
    const qdrant = makeCorpus();
    qdrant[0].vector = [1, 0];
    expect(() => compareCorpora(makeCorpus(), qdrant)).toThrow(/different sizes/);
  });
});

describe('corpusDigest', () => {
  it('does not depend on the order of the rows', () => {
    expect(corpusDigest(makeCorpus())).toBe(corpusDigest(makeCorpus().reverse()));
  });

  it('changes when an embedding, an id or a project changes', () => {
    const base = corpusDigest(makeCorpus());

    const vector = makeCorpus();
    vector[0].vector = [0.9, 0.1, 0];
    expect(corpusDigest(vector)).not.toBe(base);

    const id = makeCorpus();
    id[0].id = 'dcp-0099';
    expect(corpusDigest(id)).not.toBe(base);

    const project = makeCorpus();
    project[0].projectId = 'p9';
    expect(corpusDigest(project)).not.toBe(base);
  });
});

describe('assertExactCandidates', () => {
  it('accepts enough results for every query', () => {
    const exact = new Map([['q1', ['a', 'b', 'c']]]);
    expect(() => assertExactCandidates('pgvector', ['q1'], exact, 3)).not.toThrow();
  });

  it('rejects a query with too few exact results and names the store', () => {
    const exact = new Map([
      ['q1', ['a', 'b', 'c']],
      ['q2', ['a']],
    ]);
    expect(() => assertExactCandidates('Qdrant', ['q1', 'q2'], exact, 3)).toThrow(
      /Qdrant returned 1 results for query q2/,
    );
  });

  it('rejects a query without any exact result', () => {
    expect(() => assertExactCandidates('pgvector', ['q1'], new Map(), 10)).toThrow(/returned 0 results/);
  });
});