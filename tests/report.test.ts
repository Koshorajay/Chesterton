import { describe, expect, it } from 'vitest';
import { adfToText, plainDoc, type AdfNode } from '../src/engine/adf';
import { investigate } from '../src/engine/investigate';
import { renderAdf, renderMarkdown } from '../src/engine/report';
import { BASE_URL, buildDemoIssues, demoKeys, fakeSource } from './fixtures/scenarioSource';

const keys = demoKeys();

async function keepReport(issues = buildDemoIssues()) {
  return investigate({ commits: [], issueKeys: [], originIssueKey: keys.proposalKeep }, fakeSource({ issues }));
}

function allText(node: AdfNode): string {
  return (node.text ?? '') + (node.content ?? []).map(allText).join(' ');
}

describe('renderMarkdown', () => {
  it('leads with the verdict and links every issue key', async () => {
    const md = renderMarkdown(await keepReport(), BASE_URL);
    expect(md.split('\n')[0]).toBe('**Chesterton verdict: LOAD-BEARING** (high confidence)');
    expect(md).toContain(`[${keys.incident}](${BASE_URL}/browse/${keys.incident})`);
    expect(md).toContain('**Ask first:** Priya Natarajan');
    expect(md).toContain('**Not checked**');
    expect(md).not.toMatch(/\]\(\S+\]\(/); // no double-linked keys
  });

  it('works without a base URL', async () => {
    const md = renderMarkdown(await keepReport());
    expect(md).toContain(keys.incident);
    expect(md).not.toContain('](');
  });
});

describe('renderAdf', () => {
  it('produces a valid comment document with a red panel for load-bearing code', async () => {
    const adf = renderAdf(await keepReport(), { baseUrl: BASE_URL });
    expect(adf.type).toBe('doc');
    expect(adf.version).toBe(1);
    expect(adf.content[0]).toMatchObject({ type: 'panel', attrs: { panelType: 'error' } });
    expect(adfToText(adf)).toContain('Chesterton: LOAD-BEARING');
    const linkMarks = JSON.stringify(adf).match(/"type":"link"/g) ?? [];
    expect(linkMarks.length).toBeGreaterThan(3);
  });

  it('leaves restricted issues out of comments that others can read', async () => {
    const issues = buildDemoIssues();
    issues.get(keys.incident)!.restricted = true;
    const report = await keepReport(issues);
    const adf = renderAdf(report, { baseUrl: BASE_URL, omitRestricted: true });
    const text = adf.content.map(allText).join(' ');
    expect(text).not.toContain(keys.incident);
    expect(text).toContain('1 restricted issue(s) left out.');
    // The person who asked still sees everything in the panel and in chat.
    expect(renderMarkdown(report)).toContain(keys.incident);
  });
});

describe('adf helpers', () => {
  it('reads nested ADF as text', () => {
    const adf = {
      type: 'doc',
      version: 1,
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Do not remove' }, { type: 'hardBreak' }, { type: 'mention', attrs: { text: '@Priya' } }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'see PAY-1' }] }] }] },
      ],
    };
    expect(adfToText(adf)).toBe('Do not remove\n@Priya\n- see PAY-1');
    expect(adfToText(null)).toBe('');
    expect(adfToText('plain')).toBe('plain');
  });

  it('turns plain text into paragraphs', () => {
    const adf = plainDoc('First line\nsecond line\n\nNext paragraph');
    expect(adf.content).toHaveLength(2);
    expect(adfToText(adf)).toBe('First line\nsecond line\nNext paragraph');
  });
});

describe('links', () => {
  it('links only work items Chesterton read, not key-shaped text like ADR-9', async () => {
    const report = await keepReport();
    const md = renderMarkdown(report, BASE_URL);
    expect(md).toContain('ADR-9');
    expect(md).not.toContain(`${BASE_URL}/browse/ADR-9`);
    expect(md).toContain(`[${keys.decision}](${BASE_URL}/browse/${keys.decision})`);
    const adf = JSON.stringify(renderAdf(report, { baseUrl: BASE_URL }));
    expect(adf).not.toContain('/browse/ADR-9');
    expect(adf).toContain(`/browse/${keys.decision}`);
  });

  it('a restricted PAY-1 does not hide lines that only mention PAY-10', async () => {
    const issues = buildDemoIssues();
    issues.get(keys.incident)!.restricted = true;
    const report = await keepReport(issues);
    report.reasons.push('Unrelated note about PAY-10');
    const adf = renderAdf(report, { baseUrl: BASE_URL, omitRestricted: true });
    expect(adfToText(adf)).toContain('PAY-10');
  });
});
