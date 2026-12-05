import { DEMO_ISSUES, DEMO_LINKS, fillPlaceholders, type DemoId } from '../../src/demo/scenario';
import type { DataSource } from '../../src/engine/investigate';
import type { FenceRecord, IssueFacts, LinkedIssueRef, PersonRef } from '../../src/engine/types';

export const BASE_URL = 'https://acme.atlassian.net';

export const PRIYA: PersonRef = { accountId: 'acc-priya', displayName: 'Priya Natarajan', active: true };
export const SAM: PersonRef = { accountId: 'acc-sam', displayName: 'Sam Okafor', active: false };

/** Demo issues as a site would have them after "Load demo scenario": PAY-1 … PAY-9 in story order. */
export function demoKeys(project = 'PAY'): Record<DemoId, string> {
  const keys = {} as Record<DemoId, string>;
  DEMO_ISSUES.forEach((spec, i) => {
    keys[spec.id] = `${project}-${i + 1}`;
  });
  return keys;
}

const LINK_TYPES = {
  relates: { type: 'Relates', outward: 'relates to', inward: 'relates to' },
  causes: { type: 'Problem/Incident', outward: 'causes', inward: 'is caused by' },
  blocks: { type: 'Blocks', outward: 'blocks', inward: 'is blocked by' },
} as const;

export function buildDemoIssues(project = 'PAY'): Map<string, IssueFacts> {
  const keys = demoKeys(project);
  const issues = new Map<string, IssueFacts>();
  DEMO_ISSUES.forEach((spec, i) => {
    const key = keys[spec.id];
    issues.set(key, {
      id: String(10000 + i),
      key,
      url: `${BASE_URL}/browse/${key}`,
      summary: fillPlaceholders(spec.summary, keys),
      issueType: spec.issueType,
      status: spec.done ? 'Done' : 'To Do',
      statusCategory: spec.done ? 'done' : 'new',
      labels: ['chesterton-demo', ...spec.labels],
      description: fillPlaceholders(spec.description, keys),
      comments: [],
      assignee: spec.assignToMe ? PRIYA : spec.id === 'cleanup' ? SAM : undefined,
      reporter: PRIYA,
      links: [],
      remoteLinks: [],
      restricted: false,
    });
  });
  for (const link of DEMO_LINKS) {
    const from = issues.get(keys[link.from])!;
    const to = issues.get(keys[link.to])!;
    const t = LINK_TYPES[link.kind];
    from.links.push(linkRef(to, t.type, t.outward, 'outward'));
    to.links.push(linkRef(from, t.type, t.inward, 'inward'));
  }
  return issues;
}

function linkRef(target: IssueFacts, type: string, phrase: string, direction: 'inward' | 'outward'): LinkedIssueRef {
  return {
    key: target.key,
    summary: target.summary,
    issueType: target.issueType,
    statusCategory: target.statusCategory,
    phrase,
    type,
    direction,
  };
}

export interface FakeSourceOptions {
  issues?: Map<string, IssueFacts>;
  records?: FenceRecord[];
  projects?: string[];
  failGetIssue?: Set<string>;
}

/** An in-memory DataSource that behaves like Jira for the demo story. */
export function fakeSource(options: FakeSourceOptions = {}): DataSource & { calls: string[] } {
  const issues = options.issues ?? buildDemoIssues();
  const records = options.records ?? [];
  const calls: string[] = [];
  return {
    calls,
    async listProjectKeys() {
      calls.push('listProjectKeys');
      return options.projects ?? ['PAY'];
    },
    async getIssue(key) {
      calls.push(`getIssue:${key}`);
      if (options.failGetIssue?.has(key)) throw new Error('boom');
      const issue = issues.get(key);
      return issue ? structuredClone(issue) : null;
    },
    async searchIssues(terms, { limit, excludeKeys }) {
      calls.push(`search:${terms.join('|')}`);
      const wanted = terms.map((t) => t.toLowerCase());
      return [...issues.values()]
        .filter((i) => !excludeKeys.includes(i.key))
        .filter((i) => {
          const hay = `${i.summary}\n${i.description}`.toLowerCase();
          return wanted.some((t) => hay.includes(t));
        })
        .slice(0, limit)
        .map((i) => structuredClone(i));
    },
    async getRecords({ issueKeys, filePaths, symbols }) {
      calls.push('getRecords');
      return records.filter(
        (r) =>
          r.issueKeys.some((k) => issueKeys.includes(k)) ||
          (r.filePath !== undefined && filePaths.includes(r.filePath)) ||
          (r.symbol !== undefined && symbols.includes(r.symbol)),
      );
    },
  };
}
