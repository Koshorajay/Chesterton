import {
  bulletList,
  doc,
  link,
  panel,
  paragraph,
  strong,
  text,
  type AdfDoc,
  type AdfNode,
  type Inline,
  type PanelType,
} from './adf';
import type { Evidence, FenceReport, IssueRole, Verdict } from './types';

export const VERDICT_LABEL: Record<Verdict, string> = {
  'load-bearing': 'LOAD-BEARING',
  'ask-first': 'ASK FIRST',
  'probably-safe': 'PROBABLY SAFE',
  unknown: 'UNKNOWN',
};

export const ROLE_LABEL: Record<IssueRole, string> = {
  origin: 'Origin',
  incident: 'Incident',
  decision: 'Decision',
  'removal-attempt': 'Removed before',
  regression: 'Regression',
  workaround: 'Workaround',
  condition: 'Waited for',
  security: 'Security',
};

const VERDICT_ADVICE: Record<Verdict, string> = {
  'load-bearing': 'Keep it. If it really has to change, replace what it protects against first.',
  'ask-first': "Don't remove it yet. Talk to the person below.",
  'probably-safe': 'You can remove it. Mention the evidence in the change.',
  unknown: 'Proceed carefully: ask the last person who touched it, then record what you learn.',
};

/** Markdown for Rovo chat and MCP clients. Reads well as plain text too. */
export function renderMarkdown(report: FenceReport, baseUrl?: string): string {
  const linkable = linkableKeys(report);
  const keyLink = (key: string) => (baseUrl && linkable.has(key) ? `[${key}](${browseUrl(baseUrl, key)})` : key);
  const linkKeys = (s: string) => s.replace(KEY_PATTERN, (k) => keyLink(k));
  const lines: string[] = [];

  lines.push(`**Chesterton verdict: ${VERDICT_LABEL[report.verdict]}** (${report.confidence} confidence)`);
  lines.push(linkKeys(report.headline));
  lines.push(`What to do: ${VERDICT_ADVICE[report.verdict]}`);

  if (report.reasons.length) {
    lines.push('', '**Why**');
    for (const r of report.reasons.slice(0, 6)) lines.push(`- ${linkKeys(r)}`);
  }

  if (report.ask) {
    const gone = report.ask.inactiveAuthor
      ? ` (${report.ask.inactiveAuthor.displayName} is no longer active)`
      : '';
    const teams = report.graph.teams.length ? ` Team: ${report.graph.teams.map((t) => t.name).join(', ')}.` : '';
    lines.push('', `**Ask first:** ${report.ask.person.displayName}, who ${linkKeys(report.ask.reason)}${gone}.${teams}`);
  }

  const graphLines = graphSummary(report).map(linkKeys);
  if (graphLines.length) {
    lines.push('', '**From the Teamwork Graph**');
    for (const g of graphLines) lines.push(`- ${g}`);
  }

  if (report.trail.length > 1) lines.push('', `**Trail:** ${report.trail.map(linkKeys).join(' → ')}`);

  const evidence = report.evidence.filter((e) => e.roles.length).slice(0, 8);
  if (evidence.length) {
    lines.push('', '**Evidence**');
    for (const e of evidence) lines.push(`- ${roleList(e)} ${keyLink(e.issue.key)}: ${e.issue.summary} (${e.issue.status})`);
  }

  if (report.records.length) {
    lines.push('', '**Recorded rationale**');
    for (const r of report.records.slice(0, 3)) {
      const who = r.recordedBy?.displayName ?? 'Someone';
      lines.push(`- ${who}, ${r.recordedAt.slice(0, 10)}: ${r.verdict === 'load-bearing' ? 'keep' : 'can go'}. "${r.rationale}"`);
    }
  }

  if (report.gaps.length) {
    lines.push('', '**Not checked**');
    for (const g of report.gaps.slice(0, 5)) lines.push(`- ${linkKeys(g)}`);
  }
  return lines.join('\n');
}

export interface AdfOptions {
  baseUrl?: string;
  /** Leave out issues with a security level, because a comment is visible to everyone who can see the issue. */
  omitRestricted?: boolean;
}

/** A Jira comment. */
export function renderAdf(report: FenceReport, options: AdfOptions = {}): AdfDoc {
  const restricted = new Set(
    options.omitRestricted ? report.evidence.filter((e) => e.issue.restricted).map((e) => e.issue.key) : [],
  );
  const mentionsRestricted = (s: string) => keysIn(s).some((k) => restricted.has(k));
  const linkable = linkableKeys(report);
  const keyInline = (key: string): Inline =>
    options.baseUrl && linkable.has(key) ? link(key, browseUrl(options.baseUrl, key)) : text(key);
  const withKeys = (s: string): Inline[] => {
    const parts: Inline[] = [];
    let last = 0;
    for (const m of s.matchAll(KEY_PATTERN)) {
      if (m.index! > last) parts.push(text(s.slice(last, m.index)));
      parts.push(keyInline(m[1]));
      last = m.index! + m[1].length;
    }
    if (last < s.length) parts.push(text(s.slice(last)));
    return parts;
  };

  const content: AdfNode[] = [];
  const headline = mentionsRestricted(report.headline)
    ? `${VERDICT_LABEL[report.verdict]}. Some of the history is restricted; open the Chesterton panel to see it.`
    : report.headline;
  content.push(
    panel(
      PANEL[report.verdict],
      paragraph(strong(`Chesterton: ${VERDICT_LABEL[report.verdict]}`), text(` (${report.confidence} confidence)`)),
      paragraph(...withKeys(headline)),
      paragraph(text(VERDICT_ADVICE[report.verdict])),
    ),
  );

  const reasons = report.reasons.filter((r) => !mentionsRestricted(r)).slice(0, 6);
  if (reasons.length) {
    content.push(paragraph(strong('Why')));
    content.push(bulletList(reasons.map(withKeys)));
  }

  if (report.ask) {
    const gone = report.ask.inactiveAuthor ? ` (${report.ask.inactiveAuthor.displayName} is no longer active)` : '';
    const teams = report.graph.teams.length ? ` Team: ${report.graph.teams.map((t) => t.name).join(', ')}.` : '';
    content.push(
      paragraph(strong('Ask first: '), text(`${report.ask.person.displayName}, who `), ...withKeys(report.ask.reason), text(`${gone}.${teams}`)),
    );
  }

  const graphLines = graphSummary(report).filter((g) => !mentionsRestricted(g));
  if (graphLines.length) {
    content.push(paragraph(strong('From the Teamwork Graph')));
    content.push(bulletList(graphLines.map(withKeys)));
  }

  const trail = report.trail.filter((t) => !restricted.has(t));
  if (trail.length > 1) {
    const inlines: Inline[] = [strong('Trail: ')];
    trail.forEach((t, i) => {
      if (i > 0) inlines.push(text(' → '));
      inlines.push(...withKeys(t));
    });
    content.push(paragraph(...inlines));
  }

  const footer: Inline[] = [
    text('Checked by Chesterton from Jira history and the Teamwork Graph. Record a rationale in the Chesterton panel so the next person knows.'),
  ];
  if (restricted.size) footer.unshift(text(`${restricted.size} restricted issue(s) left out. `));
  content.push(paragraph(...footer));
  return doc(...content);
}

const PANEL: Record<Verdict, PanelType> = {
  'load-bearing': 'error',
  'ask-first': 'warning',
  'probably-safe': 'success',
  unknown: 'info',
};

function graphSummary(report: FenceReport): string[] {
  const g = report.graph;
  const out: string[] = [];
  for (const pr of g.pullRequests.slice(0, 3)) {
    out.push(`Pull request "${pr.title}"${pr.status ? ` (${pr.status.toLowerCase()})` : ''} is linked to ${pr.issueKey}`);
  }
  for (const d of g.deployments.slice(0, 2)) out.push(`Deployment ${d.name} is linked to ${d.issueKey}`);
  for (const goal of g.goals.slice(0, 2)) {
    out.push(`${goal.issueKey} contributes to the goal "${goal.name}"${goal.status ? ` (${goal.status.toLowerCase()})` : ''}`);
  }
  return out;
}

function roleList(e: Evidence): string {
  return e.roles.map((r) => `[${ROLE_LABEL[r]}]`).join('');
}

const KEY_PATTERN = /\b([A-Z][A-Z0-9_]{1,19}-[1-9][0-9]*)\b/g;

function keysIn(s: string): string[] {
  return [...s.matchAll(KEY_PATTERN)].map((m) => m[1]);
}

/**
 * Keys that are real work items: the ones Chesterton read. Text such as
 * "ADR-9" or "SEV-1" in a summary looks like a key but isn't one, and a link
 * to it would be a 404.
 */
export function linkableKeys(report: FenceReport): Set<string> {
  return new Set([
    ...report.evidence.map((e) => e.issue.key),
    ...(report.subject.originIssueKey ? [report.subject.originIssueKey] : []),
    ...report.records.flatMap((r) => r.issueKeys),
  ]);
}

export function browseUrl(baseUrl: string, key: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/browse/${key}`;
}
