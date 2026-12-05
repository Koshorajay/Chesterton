import { describe, expect, it } from 'vitest';
import { investigate } from '../src/engine/investigate';
import type { FenceRecord, GraphEnrichment } from '../src/engine/types';
import { buildDemoIssues, demoKeys, fakeSource, PRIYA } from './fixtures/scenarioSource';

const keys = demoKeys();
const fixedNow = () => new Date('2026-12-05T12:00:00Z');
const blameOfGuard = `4f2a9c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39 15 15 2
author Priya Natarajan
summary ${keys.regression} Revert ${keys.cleanup}: restore the idempotency guard from ${keys.origin}
filename src/webhooks/handlePaymentEvent.ts
\t  if (await seenEvents.has(event.id)) return;`;

describe('investigate: the demo story', () => {
  it('stops the cleanup of the payments guard (work item, text search)', async () => {
    const report = await investigate({ commits: [], issueKeys: [], originIssueKey: keys.proposalKeep }, fakeSource(), { now: fixedNow });

    expect(report.verdict).toBe('load-bearing');
    expect(report.confidence).toBe('high');
    expect(report.signals.map((s) => s.kind)).toEqual(
      expect.arrayContaining(['removed-then-broke', 'incident', 'decision', 'do-not-remove']),
    );
    expect(report.headline).toBe(
      `Load-bearing: removing it before caused ${keys.regression}, and it's tied to incident ${keys.incident}.`,
    );
    // The proposal is the question, never its own evidence.
    expect(report.evidence.map((e) => e.issue.key)).not.toContain(keys.proposalKeep);
    expect(report.subject.searchTerms).toEqual(['handlePaymentEvent', 'seenEvents']);
    expect(report.trail).toEqual(['search "handlePaymentEvent"', keys.origin, keys.regression]);
    expect(report.ask).toEqual({ person: PRIYA, reason: `worked on ${keys.origin}, where it came from` });
    expect(report.gaps.join(' ')).toContain('Pass git blame output for exact results');
    expect(report.generatedAt).toBe('2026-12-05T12:00:00.000Z');
  });

  it('clears the cleanup of the finished stopgap', async () => {
    const report = await investigate({ commits: [], issueKeys: [], originIssueKey: keys.proposalRemove }, fakeSource());

    expect(report.verdict).toBe('probably-safe');
    expect(report.confidence).toBe('medium');
    expect(report.signals.map((s) => s.kind)).toEqual(['temporary-condition-met']);
    expect(report.headline).toBe(
      `Probably safe to remove: it was a temporary workaround (${keys.workaround}) and the work it waited for (${keys.regionService}) is done.`,
    );
    const condition = report.evidence.find((e) => e.issue.key === keys.regionService);
    expect(condition?.roles).toContain('condition');
    expect(report.ask?.reason).toBe(`added the workaround in ${keys.workaround}`);
  });

  it('follows git blame from a coding agent to the same verdict', async () => {
    const source = fakeSource();
    const report = await investigate(
      { commits: [{ sha: '4f2a9c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39', subject: `${keys.regression} Revert ${keys.cleanup}: restore the idempotency guard from ${keys.origin}` }], issueKeys: [], filePath: 'src/webhooks/handlePaymentEvent.ts' },
      source,
    );
    expect(report.verdict).toBe('load-bearing');
    expect(report.trail[0]).toBe('commit 4f2a9c1');
    expect(report.evidence.find((e) => e.issue.key === keys.regression)?.via).toBe('commit 4f2a9c1');
    expect(report.evidence.find((e) => e.issue.key === keys.origin)?.via).toBe('mentioned in commit 4f2a9c1');
    // Commits named the history, so no text search was needed.
    expect(source.calls.some((c) => c.startsWith('search:'))).toBe(false);
    expect(blameOfGuard).toContain(keys.regression);
  });

  it('still searches when the work item only links to an unrelated umbrella issue', async () => {
    const issues = buildDemoIssues();
    issues.set('PAY-50', {
      ...issues.get(keys.regionService)!,
      id: '10050',
      key: 'PAY-50',
      summary: 'Q4 tech debt',
      description: 'Umbrella for cleanup work.',
      links: [],
    });
    issues.get(keys.proposalKeep)!.links.push({
      key: 'PAY-50', summary: 'Q4 tech debt', issueType: 'Task', statusCategory: 'done', phrase: 'relates to', type: 'Relates', direction: 'outward',
    });
    const report = await investigate({ commits: [], issueKeys: [], originIssueKey: keys.proposalKeep }, fakeSource({ issues }));
    expect(report.verdict).toBe('load-bearing');
    expect(report.subject.searchTerms).toEqual(['handlePaymentEvent', 'seenEvents']);
  });

  it('says unknown, not safe, when there is no history at all', async () => {
    const report = await investigate({ commits: [{ sha: 'abcdef1', subject: 'Tidy imports' }], issueKeys: [] }, fakeSource());
    expect(report.verdict).toBe('unknown');
    expect(report.headline).toBe("No recorded reason found. That isn't the same as no reason.");
    expect(report.gaps.join(' ')).toContain("None of the 1 commit(s) mention a Jira key");
  });

  it('asks for input when there is nothing to look up', async () => {
    const report = await investigate({ commits: [], issueKeys: [] }, fakeSource());
    expect(report.verdict).toBe('unknown');
    expect(report.gaps.join(' ')).toContain('There was nothing to look up');
  });
});

describe('investigate: records, people and failures', () => {
  const record = (verdict: FenceRecord['verdict'], at: string, issueKeys = [keys.workaround]): FenceRecord => ({
    id: at, verdict, rationale: 'EU invoices still need the hardcode for the tax office export.', issueKeys, commits: [],
    recordedBy: { accountId: 'acc-lena', displayName: 'Lena Fischer', active: true }, recordedAt: at,
  });

  it('a human record that disagrees with the heuristics turns the verdict into ask-first', async () => {
    const report = await investigate(
      { commits: [], issueKeys: [], originIssueKey: keys.proposalRemove },
      fakeSource({ records: [record('load-bearing', '2026-11-01T00:00:00Z')] }),
    );
    expect(report.verdict).toBe('ask-first');
    expect(report.confidence).toBe('high');
    expect(report.ask).toMatchObject({ person: { displayName: 'Lena Fischer' }, reason: 'recorded why it exists' });
    expect(report.headline).toMatch(/^Ask first: the history points both ways\. Lena Fischer recorded that it has to stay, but/);
  });

  it('only the newest record counts', async () => {
    const report = await investigate(
      { commits: [], issueKeys: [], originIssueKey: keys.proposalRemove },
      fakeSource({ records: [record('load-bearing', '2026-01-01T00:00:00Z'), record('probably-safe', '2026-11-01T00:00:00Z')] }),
    );
    expect(report.signals.filter((s) => s.kind.startsWith('recorded'))).toHaveLength(1);
    expect(report.signals[0].kind).toBe('recorded-safe');
    expect(report.verdict).toBe('probably-safe');
  });

  it('hides records tied to issues the asker cannot see', async () => {
    const report = await investigate(
      { commits: [], issueKeys: [], originIssueKey: keys.proposalRemove },
      fakeSource({ records: [{ ...record('load-bearing', '2026-11-01T00:00:00Z', ['SECRET-1']), symbol: 'resolveInvoiceRegion' }] }),
    );
    expect(report.records).toEqual([]);
    expect(report.verdict).toBe('probably-safe');
  });

  it('skips people who left and says so', async () => {
    const issues = buildDemoIssues();
    issues.get(keys.origin)!.assignee = { accountId: 'gone', displayName: 'Former Engineer', active: false };
    issues.get(keys.origin)!.reporter = { accountId: 'gone', displayName: 'Former Engineer', active: false };
    const report = await investigate({ commits: [], issueKeys: [], originIssueKey: keys.proposalKeep }, fakeSource({ issues }));
    expect(report.ask?.inactiveAuthor?.displayName).toBe('Former Engineer');
    expect(report.ask?.person.displayName).toBe('Priya Natarajan');
    expect(report.ask?.reason).toBe(`handled incident ${keys.incident}`);
  });

  it('keeps going when an issue cannot be read, and reports it', async () => {
    const report = await investigate(
      { commits: [], issueKeys: [], originIssueKey: keys.proposalKeep },
      fakeSource({ failGetIssue: new Set([keys.decision]) }),
    );
    expect(report.verdict).toBe('load-bearing');
    expect(report.gaps.join(' ')).toContain(`Couldn't read ${keys.decision}`);
  });

  it('adds Teamwork Graph details and uses commit links from the graph', async () => {
    const graph: GraphEnrichment = {
      available: true,
      teams: [{ name: 'Payments Platform' }],
      pullRequests: [{ issueKey: keys.origin, title: 'Add idempotency guard', status: 'MERGED' }],
      deployments: [],
      goals: [{ issueKey: keys.origin, name: 'Zero double charges' }],
    };
    const source = {
      ...fakeSource(),
      lookupCommits: async () => ({ map: { abcdef1234567: [keys.origin] } }),
      enrich: async () => graph,
    };
    const report = await investigate({ commits: [{ sha: 'abcdef1234567' }], issueKeys: [] }, source);
    expect(report.evidence.find((e) => e.issue.key === keys.origin)?.via).toBe('commit abcdef1 (Teamwork Graph)');
    expect(report.graph).toEqual(graph);
    expect(report.verdict).toBe('load-bearing');
  });

  it('notes when the graph cannot be reached instead of failing', async () => {
    const source = { ...fakeSource(), enrich: async () => { throw new Error('403'); } };
    const report = await investigate({ commits: [], issueKeys: [keys.origin] }, source);
    expect(report.graph.available).toBe(false);
    expect(report.gaps).toContain("Couldn't reach the Teamwork Graph.");
  });

  it('stops at the issue budget and says there may be more', async () => {
    const report = await investigate({ commits: [], issueKeys: [keys.origin] }, fakeSource(), { maxIssues: 2 });
    expect(report.evidence.length).toBeLessThanOrEqual(2);
    expect(report.gaps.join(' ')).toContain('Stopped after 2 issues');
  });
});

describe('investigate: origin detection', () => {
  it('only treats text-search hits as the origin, not unrelated linked issues', async () => {
    const issues = buildDemoIssues();
    issues.set('PAY-50', {
      ...issues.get(keys.regionService)!,
      id: '10050', key: 'PAY-50', summary: 'Q4 tech debt', description: 'Umbrella for cleanup work.', links: [],
      reporter: { accountId: 'acc-pm', displayName: 'Program Manager', active: true },
    });
    issues.get(keys.proposalKeep)!.links.push({
      key: 'PAY-50', summary: 'Q4 tech debt', issueType: 'Task', statusCategory: 'done', phrase: 'relates to', type: 'Relates', direction: 'outward',
    });
    const report = await investigate({ commits: [], issueKeys: [], originIssueKey: keys.proposalKeep }, fakeSource({ issues }));
    expect(report.evidence.find((e) => e.issue.key === 'PAY-50')?.roles).toEqual([]);
    expect(report.ask?.reason).toBe(`worked on ${keys.origin}, where it came from`);
  });
});

describe('investigate: Chesterton ignores its own comments', () => {
  it("doesn't let an earlier report steer the next check", async () => {
    const issues = buildDemoIssues();
    issues.get(keys.proposalRemove)!.comments.push(
      { body: `Chesterton: PROBABLY SAFE (medium confidence)\nIt was a temporary workaround (${keys.workaround}) and ${keys.regionService} is done.` },
      { body: `Chesterton fence record (it can go):\nThe region service (${keys.regionService}) replaced it.` },
    );
    const report = await investigate({ commits: [], issueKeys: [], originIssueKey: keys.proposalRemove }, fakeSource({ issues }));
    expect(report.subject.searchTerms).toEqual(['src/invoices/region.ts', 'resolveInvoiceRegion']);
    expect(report.trail[0]).toBe('search "src/invoices/region.ts"');
    expect(report.verdict).toBe('probably-safe');
  });

  it('still reads what people write in comments', async () => {
    const issues = buildDemoIssues();
    issues.get(keys.proposalRemove)!.comments.push({ body: `Careful, see ${keys.decision} before touching this.` });
    const report = await investigate({ commits: [], issueKeys: [], originIssueKey: keys.proposalRemove }, fakeSource({ issues }));
    expect(report.evidence.find((e) => e.issue.key === keys.decision)?.via).toBe(`mentioned in ${keys.proposalRemove}`);
  });
});
