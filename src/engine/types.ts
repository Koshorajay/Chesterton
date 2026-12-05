/**
 * Domain types for Chesterton's fence check.
 *
 * "Don't take a fence down until you know why it was put up." Everything here
 * describes a question ("why does this exist?"), the history found for it, and
 * the verdict drawn from that history.
 */

export type StatusCategory = 'new' | 'indeterminate' | 'done' | 'unknown';

export interface PersonRef {
  accountId: string;
  displayName: string;
  /** False when the account is deactivated, for example after someone left. */
  active?: boolean;
}

export interface LinkedIssueRef {
  key: string;
  summary: string;
  issueType: string;
  statusCategory: StatusCategory;
  /** The link as read from the issue that holds it, e.g. "is blocked by" or "relates to". */
  phrase: string;
  /** Link type name, e.g. "Relates", "Blocks", "Problem/Incident". */
  type: string;
  direction: 'inward' | 'outward';
}

export interface RemoteLinkRef {
  title: string;
  url: string;
  relationship?: string;
}

export interface CommentFacts {
  author?: PersonRef;
  created?: string;
  body: string;
}

export interface IssueFacts {
  id: string;
  key: string;
  url: string;
  summary: string;
  issueType: string;
  status: string;
  statusCategory: StatusCategory;
  labels: string[];
  created?: string;
  resolved?: string;
  /** Plain text, converted from Atlassian Document Format. */
  description: string;
  comments: CommentFacts[];
  assignee?: PersonRef;
  reporter?: PersonRef;
  links: LinkedIssueRef[];
  remoteLinks: RemoteLinkRef[];
  /**
   * True when the issue has a security level. Its details are shown to the
   * person who asked (they could read it), but never copied into a comment
   * that other people can read.
   */
  restricted: boolean;
}

export interface CommitRef {
  /** Lowercase hex, 7 to 40 characters. */
  sha: string;
  /** First line of the commit message, when known. */
  subject?: string;
}

export interface FenceQuery {
  commits: CommitRef[];
  issueKeys: string[];
  filePath?: string;
  symbol?: string;
  snippet?: string;
  question?: string;
  /** The work item that proposes the change. It is the question, not evidence. */
  originIssueKey?: string;
}

export type IssueRole =
  /** The change that introduced or last restored the code. */
  | 'origin'
  /** An outage or customer-facing failure. */
  | 'incident'
  /** An architecture decision record or accepted decision. */
  | 'decision'
  /** A past attempt to remove or clean up the code. */
  | 'removal-attempt'
  /** A revert, rollback or failure that came back. */
  | 'regression'
  /** Code that was explicitly meant to be temporary. */
  | 'workaround'
  /** The work a temporary workaround was waiting for. */
  | 'condition'
  /** A security or compliance requirement. */
  | 'security';

export type Verdict = 'load-bearing' | 'ask-first' | 'probably-safe' | 'unknown';
export type Confidence = 'high' | 'medium' | 'low';

export type SignalKind =
  | 'recorded-load-bearing'
  | 'recorded-safe'
  | 'removed-then-broke'
  | 'regression'
  | 'incident'
  | 'security'
  | 'decision'
  | 'do-not-remove'
  | 'guard-language'
  | 'temporary-condition-met'
  | 'temporary-condition-open'
  | 'temporary-no-condition';

export interface Signal {
  kind: SignalKind;
  /** Positive weights argue for keeping the code, negative ones for removing it. */
  weight: number;
  issueKeys: string[];
  /** A full sentence for lists, e.g. "Incident PAY-11: Customers double-charged". */
  detail: string;
  /** A short clause for the headline, e.g. "it was added after incident PAY-11". */
  phrase: string;
}

export interface Evidence {
  issue: IssueFacts;
  roles: IssueRole[];
  /** How Chesterton reached this issue, e.g. "commit 4f2a9c1" or "linked from PAY-12". */
  via: string;
  depth: number;
  /** The issue this one was reached from. Undefined for a starting point. */
  parentKey?: string;
}

export interface FenceRecord {
  id: string;
  verdict: 'load-bearing' | 'probably-safe';
  rationale: string;
  issueKeys: string[];
  filePath?: string;
  symbol?: string;
  commits: string[];
  recordedBy?: PersonRef;
  recordedAt: string;
}

export interface GraphTeam {
  name: string;
  url?: string;
}

export interface GraphPullRequest {
  issueKey: string;
  title: string;
  status?: string;
  url?: string;
}

export interface GraphDeployment {
  issueKey: string;
  name: string;
  url?: string;
}

export interface GraphGoal {
  issueKey: string;
  name: string;
  url?: string;
  status?: string;
}

/** What the Teamwork Graph adds on top of Jira's own history. */
export interface GraphEnrichment {
  /** False when the graph could not be queried at all. */
  available: boolean;
  note?: string;
  /** Teams of the person Chesterton suggests asking. */
  teams: GraphTeam[];
  pullRequests: GraphPullRequest[];
  deployments: GraphDeployment[];
  goals: GraphGoal[];
}

export interface AskWho {
  person: PersonRef;
  reason: string;
  /** Set when the person who did the work is no longer active. */
  inactiveAuthor?: PersonRef;
}

export interface FenceReport {
  verdict: Verdict;
  confidence: Confidence;
  score: number;
  headline: string;
  /** Signal details, strongest first. */
  reasons: string[];
  signals: Signal[];
  evidence: Evidence[];
  /** The path from the starting point to the strongest evidence, e.g. ["commit 4f2a9c1", "PAY-16", "PAY-11"]. */
  trail: string[];
  ask?: AskWho;
  graph: GraphEnrichment;
  records: FenceRecord[];
  subject: {
    commits: CommitRef[];
    issueKeys: string[];
    filePath?: string;
    symbol?: string;
    originIssueKey?: string;
    /** File paths and identifiers named in the question or the work item. */
    paths: string[];
    symbols: string[];
    searchTerms: string[];
  };
  /** What Chesterton could not check. Shown so nobody mistakes silence for safety. */
  gaps: string[];
  generatedAt: string;
}

export const EMPTY_GRAPH: GraphEnrichment = {
  available: false,
  teams: [],
  pullRequests: [],
  deployments: [],
  goals: [],
};
