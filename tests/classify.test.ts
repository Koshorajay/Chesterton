import { describe, expect, it } from 'vitest';
import { classifyIssue, doNotRemoveSentence, isSupersededDecision, workaroundConditions } from '../src/engine/classify';
import type { IssueFacts } from '../src/engine/types';
import { buildDemoIssues, demoKeys } from './fixtures/scenarioSource';

const issues = buildDemoIssues();
const keys = demoKeys();
const get = (id: keyof typeof keys) => issues.get(keys[id])!;

function issue(partial: Partial<IssueFacts>): IssueFacts {
  return {
    id: '1', key: 'X-1', url: '', summary: '', issueType: 'Task', status: 'Done', statusCategory: 'done',
    labels: [], description: '', comments: [], links: [], remoteLinks: [], restricted: false, ...partial,
  };
}

describe('classifyIssue on the demo story', () => {
  it.each([
    ['incident', ['incident']],
    ['origin', []],
    ['decision', ['decision']],
    ['cleanup', ['removal-attempt']],
    ['regression', ['incident', 'regression']],
    ['regionService', []],
    ['workaround', ['workaround']],
  ] as const)('%s → %j', (id, roles) => {
    expect(classifyIssue(get(id)).sort()).toEqual([...roles].sort());
  });
});

describe('classifyIssue rules', () => {
  it('treats JSM incident types and severity labels as incidents', () => {
    expect(classifyIssue(issue({ issueType: '[System] Incident', summary: 'Checkout down' }))).toContain('incident');
    expect(classifyIssue(issue({ labels: ['SEV2'], summary: 'Slow pages' }))).toContain('incident');
  });

  it('spots security and compliance requirements', () => {
    expect(classifyIssue(issue({ summary: 'Mask card numbers in logs (PCI-DSS 3.4)' }))).toContain('security');
    expect(classifyIssue(issue({ labels: ['gdpr'], summary: 'Delete exports after 30 days' }))).toContain('security');
  });

  it('a revert is a regression, not a removal attempt', () => {
    expect(classifyIssue(issue({ summary: 'Revert: remove the cache warmer' }))).toEqual(['regression']);
  });

  it('only calls body text temporary when it also names a condition', () => {
    expect(classifyIssue(issue({ description: 'This is a temporary fix.' }))).toEqual([]);
    expect(classifyIssue(issue({ description: 'Temporary fix until the API ships.' }))).toEqual(['workaround']);
  });
});

describe('helpers', () => {
  it('finds what a workaround waits for, from text and from blocking links', () => {
    expect(workaroundConditions(get('workaround'))).toEqual([keys.regionService]);
    const linked = issue({
      key: 'INV-3',
      summary: 'Temporary hack',
      links: [{ key: 'PLAT-9', summary: '', issueType: 'Task', statusCategory: 'new', phrase: 'is blocked by', type: 'Blocks', direction: 'inward' }],
    });
    expect(workaroundConditions(linked)).toEqual(['PLAT-9']);
  });

  it('quotes the sentence that says not to remove something', () => {
    expect(doNotRemoveSentence(get('origin'))).toMatch(/^Do not remove this guard/);
    expect(doNotRemoveSentence(get('cleanup'))).toBeUndefined();
  });

  it('recognises superseded decisions', () => {
    expect(isSupersededDecision(get('decision'))).toBe(false);
    expect(isSupersededDecision(issue({ summary: 'ADR-3: Use Redis', description: 'Status: Superseded by ADR-7.' }))).toBe(true);
  });
});
