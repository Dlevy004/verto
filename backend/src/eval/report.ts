import { DecisionConfig } from '../engine/decide';
import { DecisionReport, DuplicateReport, RetrievalReport, VERDICTS } from './run-eval';

export interface EvalReport {
  name: string;
  generatedAt: string;
  git: { commit: string | null; dirty: boolean | null };
  embeddingModel: string;
  primaryVector: string;
  config: DecisionConfig;
  fixtures: Record<string, string>;
  dataset: Record<string, number>;
  decisions: DecisionReport;
  retrieval: RetrievalReport;
  duplicates: DuplicateReport;
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const num = (n: number | null) => (n === null ? '-' : n.toFixed(2));

export const mdTable = (head: string[], rows: (string | number)[][]) =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n');

export function renderMarkdown(r: EvalReport): string {
  const d = r.decisions;
  const failures = d.cases.filter((c) => !c.verdictOk || !c.reasonOk);
  const atConfigured = r.duplicates.atConfiguredThreshold;
  const best = r.duplicates.bestF1;

  const lines: string[] = [
    `# Evaluation run: ${r.name}`,
    '',
    `- Generated: ${r.generatedAt}`,
    `- Git commit: ${r.git.commit ?? 'unknown'}${r.git.dirty ? ' (the working tree had uncommitted changes)' : ''}`,
    `- Embedding model: ${r.embeddingModel}`,
    `- Primary vector store for the decisions: ${r.primaryVector}`,
    `- Dataset: ${Object.entries(r.dataset)
      .map(([key, value]) => `${key} ${value}`)
      .join(', ')}`,
    '',
    '## Thresholds and parameters',
    '',
    '```json',
    JSON.stringify(r.config, null, 2),
    '```',
    '',
    '## Fixtures (SHA-256)',
    '',
    mdTable(
      ['file', 'sha256'],
      Object.entries(r.fixtures).map(([file, hash]) => [file, `\`${hash}\``]),
    ),
    '',
    '## Decisions',
    '',
    `- Verdict accuracy: ${d.verdictCorrect}/${d.total} (${pct(d.verdictAccuracy)})`,
    `- Reason accuracy: ${d.reasonCorrect}/${d.total} (${pct(d.reasonAccuracy)})`,
    `- pgvector and Qdrant return the same top passage in ${pct(d.vectorStoreAgreement)} of the cases`,
    '',
    '### Accuracy per rule (verdict and reason both correct)',
    '',
    mdTable(
      ['expected reason', 'cases', 'correct'],
      d.byRule.map((x) => [x.reason, x.total, x.correct]),
    ),
    '',
    '### Confusion matrix (rows: expected, columns: actual)',
    '',
    mdTable(
      ['expected \\ actual', ...VERDICTS],
      VERDICTS.map((expected) => [expected, ...VERDICTS.map((actual) => d.confusion[expected][actual])]),
    ),
    '',
    '### Failures',
    '',
    failures.length === 0
      ? 'None.'
      : mdTable(
          [
            'case',
            'expected',
            'actual',
            'scope sim',
            'scope kind',
            'exclude sim',
            'dup sim',
            'blockers',
            'est / left (h)',
          ],
          failures.map((c) => [
            c.id,
            `${c.expected.verdict} / ${c.expected.reason}`,
            `${c.actual.verdict} / ${c.actual.reason}`,
            num(c.signals.scopeSim),
            c.signals.scopeKind ?? '-',
            num(c.signals.excludeSim),
            num(c.signals.dupSim),
            c.signals.blockers,
            `${c.signals.estHours} / ${c.signals.remainingHours}`,
          ]),
        ),
    '',
    '## Passage retrieval',
    '',
    `Recall@${r.retrieval.recallK} and MRR (ranking depth ${r.retrieval.rankingDepth}) over ${r.retrieval.requests.length} labelled requests.`,
    '',
    mdTable(
      ['store', `recall@${r.retrieval.recallK}`, 'MRR'],
      [
        ['pgvector', r.retrieval.pgvector.recallAt5.toFixed(3), r.retrieval.pgvector.mrr.toFixed(3)],
        ['Qdrant', r.retrieval.qdrant.recallAt5.toFixed(3), r.retrieval.qdrant.mrr.toFixed(3)],
      ],
    ),
    '',
    '## Duplicate detection',
    '',
    `At the configured threshold ${r.duplicates.configuredThreshold}: precision ${atConfigured.precision.toFixed(3)}, recall ${atConfigured.recall.toFixed(3)}, F1 ${atConfigured.f1.toFixed(3)} (TP ${atConfigured.tp}, FP ${atConfigured.fp}, FN ${atConfigured.fn}, TN ${atConfigured.tn}).`,
    '',
    `Best F1 in the sweep (informational): threshold ${best.threshold}, F1 ${best.f1.toFixed(3)}.`,
    '',
    mdTable(
      ['threshold', 'precision', 'recall', 'F1', 'TP', 'FP', 'FN', 'TN'],
      r.duplicates.sweep.map((s) => [
        s.threshold.toFixed(2),
        s.precision.toFixed(3),
        s.recall.toFixed(3),
        s.f1.toFixed(3),
        s.tp,
        s.fp,
        s.fn,
        s.tn,
      ]),
    ),
    '',
    '### Misclassified pairs at the configured threshold',
    '',
    r.duplicates.misclassified.length === 0
      ? 'None.'
      : mdTable(
          ['pair', 'similarity', 'is duplicate', 'note'],
          r.duplicates.misclassified.map((p) => [p.id, p.sim.toFixed(4), String(p.duplicate), p.note]),
        ),
    '',
  ];
  return lines.join('\n');
}