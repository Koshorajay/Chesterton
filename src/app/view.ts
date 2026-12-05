import type {
  AskWho,
  Confidence,
  FenceRecord,
  FenceReport,
  GraphEnrichment,
  IssueRole,
  Signal,
  StatusCategory,
  Verdict,
} from '../engine/types';

/** What the issue panel needs: the report without issue bodies and comments. */
export interface EvidenceView {
  key: string;
  url: string;
  summary: string;
  status: string;
  statusCategory: StatusCategory;
  issueType: string;
  roles: IssueRole[];
  via: string;
  depth: number;
  restricted: boolean;
}

export interface ReportView {
  verdict: Verdict;
  confidence: Confidence;
  score: number;
  headline: string;
  signals: Pick<Signal, 'kind' | 'weight' | 'detail' | 'issueKeys'>[];
  evidence: EvidenceView[];
  trail: string[];
  ask?: AskWho;
  graph: GraphEnrichment;
  records: FenceRecord[];
  paths: string[];
  symbols: string[];
  searchTerms: string[];
  gaps: string[];
  generatedAt: string;
}

export function toView(report: FenceReport): ReportView {
  return {
    verdict: report.verdict,
    confidence: report.confidence,
    score: report.score,
    headline: report.headline,
    signals: report.signals.map(({ kind, weight, detail, issueKeys }) => ({ kind, weight, detail, issueKeys })),
    evidence: report.evidence.map((e) => ({
      key: e.issue.key,
      url: e.issue.url,
      summary: e.issue.summary,
      status: e.issue.status,
      statusCategory: e.issue.statusCategory,
      issueType: e.issue.issueType,
      roles: e.roles,
      via: e.via,
      depth: e.depth,
      restricted: e.issue.restricted,
    })),
    trail: report.trail,
    ...(report.ask ? { ask: report.ask } : {}),
    graph: report.graph,
    records: report.records,
    paths: report.subject.paths,
    symbols: report.subject.symbols,
    searchTerms: report.subject.searchTerms,
    gaps: report.gaps,
    generatedAt: report.generatedAt,
  };
}
