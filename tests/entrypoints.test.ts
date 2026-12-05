import { describe, expect, it, vi } from 'vitest';

// The entry points import Forge runtime modules; stub them so the pure helpers can be tested.
vi.mock('@forge/api', () => ({ default: {}, route: () => '', getAppContext: () => ({}) }));
vi.mock('@forge/kvs', () => ({ kvs: {}, WhereConditions: {} }));
vi.mock('@forge/resolver', () => ({ default: class {} }));

const { labelWasAdded } = await import('../src/triggers/fenceCheck');
const { normalizeVerdict, whyExists, USAGE } = await import('../src/actions');
const { pickIssueType, pickLinkType } = await import('../src/demo/seed');
const { jqlPhrase, toIssueFacts } = await import('../src/data/jira');
const { chooseFields, issueIdFromAri, userAri, workItemAri } = await import('../src/data/twg');
const { normalizePath } = await import('../src/data/fences');

describe('fence-check trigger', () => {
  it('fires when the label is added, in Forge event style', () => {
    expect(labelWasAdded({ items: [{ field: 'labels', from: 'tech-debt', to: 'tech-debt fence-check' }] }, 'fence-check')).toBe(true);
  });

  it('fires in webhook style, where labels arrive as display strings', () => {
    expect(
      labelWasAdded({ items: [{ field: 'labels', fromString: '', toString: 'fence-check', from: null, to: null }] }, 'fence-check'),
    ).toBe(true);
  });

  it('ignores other fields, removals and unrelated label changes', () => {
    expect(labelWasAdded({ items: [{ field: 'summary', from: 'a', to: 'fence-check' }] }, 'fence-check')).toBe(false);
    expect(labelWasAdded({ items: [{ field: 'labels', from: 'fence-check', to: '' }] }, 'fence-check')).toBe(false);
    expect(labelWasAdded({ items: [{ field: 'labels', from: 'fence-check', to: 'fence-check other' }] }, 'fence-check')).toBe(false);
    expect(labelWasAdded({ items: [{ field: 'labels', from: '', to: 'fence-checked' }] }, 'fence-check')).toBe(false);
    expect(labelWasAdded(undefined, 'fence-check')).toBe(false);
  });

  it("doesn't mistake Object.prototype.toString for a label value", () => {
    expect(labelWasAdded({ items: [{ field: 'labels', from: '', to: 'fence-check' }] }, 'fence-check')).toBe(true);
  });
});

describe('actions', () => {
  it('reads the verdicts people and agents actually type', () => {
    expect(normalizeVerdict('load-bearing')).toBe('load-bearing');
    expect(normalizeVerdict('Keep it')).toBe('load-bearing');
    expect(normalizeVerdict('probably-safe')).toBe('probably-safe');
    expect(normalizeVerdict('it can go')).toBe('probably-safe');
    expect(normalizeVerdict('maybe')).toBeUndefined();
    expect(normalizeVerdict(undefined)).toBeUndefined();
  });

  it('explains what it needs when given nothing to look up', async () => {
    expect(await whyExists({ context: { cloudId: 'c' } })).toBe(USAGE);
  });
});

describe('demo seeding helpers', () => {
  const types = [
    { id: '1', name: 'Epic', subtask: false, hierarchyLevel: 1 },
    { id: '2', name: 'Task', subtask: false, hierarchyLevel: 0 },
    { id: '3', name: 'Sub-task', subtask: true, hierarchyLevel: -1 },
  ];

  it('falls back to Task when a project has no Bug type, and never picks epics or subtasks', () => {
    expect(pickIssueType(types, 'Bug')?.name).toBe('Task');
    expect(pickIssueType([...types, { id: '4', name: 'Bug', subtask: false, hierarchyLevel: 0 }], 'Bug')?.name).toBe('Bug');
    expect(pickIssueType([types[0], types[2]], 'Task')).toBeUndefined();
  });

  it('uses the closest link type the site has', () => {
    const linkTypes = [
      { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
      { name: 'Relates', inward: 'relates to', outward: 'relates to' },
    ];
    expect(pickLinkType('blocks', linkTypes)).toBe('Blocks');
    expect(pickLinkType('causes', linkTypes)).toBe('Relates');
    expect(pickLinkType('causes', [...linkTypes, { name: 'Problem/Incident', inward: 'is caused by', outward: 'causes' }])).toBe('Problem/Incident');
    expect(pickLinkType('relates', [])).toBeUndefined();
  });
});

describe('Jira mapping', () => {
  it('builds JQL phrases without characters that break JQL', () => {
    expect(jqlPhrase('src/invoices/region.ts')).toBe('\\"src invoices region ts\\"');
    expect(jqlPhrase('handle"Payment\\Event')).toBe('\\"handle Payment Event\\"');
    expect(jqlPhrase('***')).toBe('');
  });

  it('maps a REST issue, including links in both directions and security levels', () => {
    const facts = toIssueFacts(
      {
        id: '10001',
        key: 'PAY-7',
        fields: {
          summary: 'Temporary: hardcode region',
          issuetype: { name: 'Task' },
          status: { name: 'Done', statusCategory: { key: 'done' } },
          labels: ['invoices'],
          description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Until PAY-6 ships.' }] }] },
          comment: { comments: [{ author: { accountId: 'a', displayName: 'Lena', active: true }, body: 'ok', created: '2025-09-02' }] },
          assignee: { accountId: 'a', displayName: 'Lena', active: false },
          issuelinks: [
            { type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key: 'PAY-6', fields: { summary: 'Region service', status: { statusCategory: { key: 'done' } }, issuetype: { name: 'Task' } } } },
            { type: { name: 'Relates', inward: 'relates to', outward: 'relates to' }, outwardIssue: { key: 'PAY-8', fields: { summary: 'Cleanup' } } },
          ],
          security: { id: '1', name: 'Internal' },
        },
      },
      'https://acme.atlassian.net',
      [],
    );
    expect(facts).toMatchObject({
      key: 'PAY-7',
      url: 'https://acme.atlassian.net/browse/PAY-7',
      statusCategory: 'done',
      description: 'Until PAY-6 ships.',
      assignee: { displayName: 'Lena', active: false },
      restricted: true,
    });
    expect(facts.links).toEqual([
      { key: 'PAY-6', summary: 'Region service', issueType: 'Task', statusCategory: 'done', phrase: 'is blocked by', type: 'Blocks', direction: 'inward' },
      { key: 'PAY-8', summary: 'Cleanup', issueType: '', statusCategory: 'unknown', phrase: 'relates to', type: 'Relates', direction: 'outward' },
    ]);
    expect(facts.comments[0]).toEqual({ author: { accountId: 'a', displayName: 'Lena', active: true }, created: '2025-09-02', body: 'ok' });
  });
});

describe('Teamwork Graph helpers', () => {
  it('builds and reads ARIs', () => {
    expect(userAri('712020:abc')).toBe('ari:cloud:identity::user/712020:abc');
    expect(workItemAri('cloud-1', '10042')).toBe('ari:cloud:jira:cloud-1:issue/10042');
    expect(issueIdFromAri('ari:cloud:jira:cloud-1:issue/10042')).toBe('10042');
    expect(issueIdFromAri('ari:cloud:identity::user/1')).toBeUndefined();
  });

  it('only selects fields the schema has', () => {
    expect(chooseFields(new Set(['id', 'displayName', 'url']), ['name', 'displayName', 'url'], ['id'])).toEqual(['displayName', 'url']);
    expect(chooseFields(new Set(['id']), ['name'], ['id'])).toEqual(['id']);
    expect(chooseFields(undefined, ['name'], ['id'])).toEqual(['id']);
  });
});

describe('fence records', () => {
  it('normalizes paths so the same file always matches', () => {
    expect(normalizePath('./src\\Webhooks/handle.ts')).toBe('src/webhooks/handle.ts');
    expect(normalizePath('/src/a.ts')).toBe('src/a.ts');
  });
});

describe('recorded rationale stores no names', () => {
  it('fills names in at read time from the account ID', async () => {
    const { nameRecords } = await import('../src/data/fences');
    const base = { id: '1', verdict: 'load-bearing' as const, rationale: 'x', issueKeys: [], commits: [], recordedAt: '2026-12-05' };
    const named = await nameRecords(
      [
        { ...base, recordedBy: { accountId: 'acc-1', displayName: '' } },
        { ...base, id: '2', recordedBy: { accountId: 'gone', displayName: '' } },
        { ...base, id: '3' },
      ],
      async (id) => (id === 'acc-1' ? { accountId: 'acc-1', displayName: 'Priya', active: true } : null),
    );
    expect(named.map((r) => r.recordedBy?.displayName)).toEqual(['Priya', 'A teammate', undefined]);
  });
});
