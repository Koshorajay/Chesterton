import { describe, expect, it } from 'vitest';
import {
  buildSearchTerms,
  dedupeCommits,
  extractCodeRefs,
  extractIssueKeys,
  isDistinctiveName,
  normalizeSha,
  parseCommits,
  parseIssueKeyList,
  pathStem,
} from '../src/engine/parse';

const FULL_A = '4f2a9c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39';
const FULL_B = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d';

describe('parseCommits', () => {
  it('reads git blame --porcelain, taking the subject from the summary line', () => {
    const porcelain = [
      `${FULL_A} 15 15 2`,
      'author Priya Natarajan',
      'author-mail <priya@example.com>',
      'author-time 1755000000',
      'author-tz +0000',
      'committer Priya Natarajan',
      'committer-mail <priya@example.com>',
      'committer-time 1755000000',
      'committer-tz +0000',
      'summary PAY-5 Revert PAY-4: restore the idempotency guard from PAY-2',
      'previous 1111111111111111111111111111111111111111 src/webhooks/handlePaymentEvent.ts',
      'filename src/webhooks/handlePaymentEvent.ts',
      '\t  if (await seenEvents.has(event.id)) return;',
      `${FULL_A} 16 16`,
      '\t  await seenEvents.add(event.id);',
    ].join('\n');
    expect(parseCommits(porcelain)).toEqual([
      { sha: FULL_A, subject: 'PAY-5 Revert PAY-4: restore the idempotency guard from PAY-2' },
    ]);
  });

  it('reads plain git blame lines without inventing a subject from the code', () => {
    const blame = [
      '4f2a9c1d (Priya Natarajan 2025-08-12 11:20:00 +0000 15)   if (await seenEvents.has(event.id)) return;',
      '^9e8d7c6 src/old.ts (Sam Okafor 2025-01-08 10:12:00 +0000 16)   await charge(id);',
      '00000000 (Not Committed Yet 2026-12-05 10:00:00 +0000 17) // new line',
    ].join('\n');
    expect(parseCommits(blame)).toEqual([{ sha: '4f2a9c1d' }, { sha: '9e8d7c6' }]);
  });

  it('reads git log lines, with and without decorations', () => {
    const log = [
      `${FULL_A} PAY-12 Add idempotency guard`,
      '9e8d7c6 (HEAD -> main, origin/main) PAY-13 Tidy up',
      'abcdef1 (PAY-14) Keep parenthesised keys',
    ].join('\n');
    expect(parseCommits(log)).toEqual([
      { sha: FULL_A, subject: 'PAY-12 Add idempotency guard' },
      { sha: '9e8d7c6', subject: 'PAY-13 Tidy up' },
      { sha: 'abcdef1', subject: '(PAY-14) Keep parenthesised keys' },
    ]);
  });

  it('keeps a subject that merely contains a date in parentheses', () => {
    expect(parseCommits('abcdef12 Fix (urgent) before 2025-08-12 release')).toEqual([
      { sha: 'abcdef12', subject: 'Fix (urgent) before 2025-08-12 release' },
    ]);
  });

  it('reads separated lists and sha|subject pairs', () => {
    expect(parseCommits('4f2a9c1, 9e8d7c6;abcdef1')).toEqual([
      { sha: '4f2a9c1' },
      { sha: '9e8d7c6' },
      { sha: 'abcdef1' },
    ]);
    expect(parseCommits('4f2a9c1|PAY-1 First\n9e8d7c6: PAY-2 Second')).toEqual([
      { sha: '4f2a9c1', subject: 'PAY-1 First' },
      { sha: '9e8d7c6', subject: 'PAY-2 Second' },
    ]);
  });

  it('reads JSON from agents', () => {
    const json = JSON.stringify([
      { sha: FULL_A, message: 'PAY-12 Add guard\n\nLonger body' },
      { hash: '9E8D7C6', subject: 'PAY-13 Uppercase sha' },
      `${FULL_B} PAY-14 From a string`,
      { nope: true },
    ]);
    expect(parseCommits(json)).toEqual([
      { sha: FULL_A, subject: 'PAY-12 Add guard' },
      { sha: '9e8d7c6', subject: 'PAY-13 Uppercase sha' },
      { sha: FULL_B, subject: 'PAY-14 From a string' },
    ]);
  });

  it('merges short and full forms of the same commit', () => {
    expect(dedupeCommits([{ sha: '4f2a9c1' }, { sha: FULL_A, subject: 'PAY-1 x' }])).toEqual([
      { sha: FULL_A, subject: 'PAY-1 x' },
    ]);
  });

  it('returns nothing for empty or non-commit input', () => {
    expect(parseCommits(undefined)).toEqual([]);
    expect(parseCommits('')).toEqual([]);
    expect(parseCommits('please explain this function')).toEqual([]);
    expect(parseCommits('{ not json')).toEqual([]);
  });
});

describe('normalizeSha', () => {
  it('accepts 7 to 40 hex characters and rejects the rest', () => {
    expect(normalizeSha('^ABCDEF1')).toBe('abcdef1');
    expect(normalizeSha('abcdef')).toBeUndefined();
    expect(normalizeSha('0000000')).toBeUndefined();
    expect(normalizeSha('xyz1234')).toBeUndefined();
    expect(normalizeSha('a'.repeat(41))).toBeUndefined();
  });
});

describe('extractIssueKeys', () => {
  it('finds keys in order, once each', () => {
    expect(extractIssueKeys('PAY-5 Revert PAY-4: restore guard from PAY-2 (see PAY-4)')).toEqual(['PAY-5', 'PAY-4', 'PAY-2']);
  });

  it('skips look-alikes when project keys are unknown', () => {
    expect(extractIssueKeys('UTF-8, SHA-256, ISO-8601, CVE-2024-12345 and RFC-7231')).toEqual([]);
  });

  it('uses the real project list when it has one', () => {
    const known = new Set(['PAY', 'UTF']);
    expect(extractIssueKeys('UTF-8 PAY-1 OPS-2', known)).toEqual(['UTF-8', 'PAY-1']);
  });

  it('reads keys in branch names and next to punctuation', () => {
    expect(extractIssueKeys('feature/PAY-12-add-guard, revert-PAY-13 and PAY-14_fix.')).toEqual(['PAY-12', 'PAY-13', 'PAY-14']);
  });

  it('ignores lowercase, leading zeros and partial words', () => {
    expect(extractIssueKeys('pay-12 PAY-012 XPAY12 aPAY-3')).toEqual([]);
  });

  it('parses a typed list case-insensitively', () => {
    expect(parseIssueKeyList('pay-12, PAY-13 pay-12')).toEqual(['PAY-12', 'PAY-13']);
    expect(parseIssueKeyList(undefined)).toEqual([]);
  });
});

describe('code references and search terms', () => {
  it('finds paths and identifiers in a work item', () => {
    const refs = extractCodeRefs(
      'src/webhooks/handlePaymentEvent.ts has a seenEvents check, see `EventLedger.has()` and retry_with_backoff(). JavaScript is fine.',
    );
    expect(refs.paths).toEqual(['src/webhooks/handlePaymentEvent.ts']);
    expect(refs.symbols).toEqual(
      expect.arrayContaining(['EventLedger.has', 'handlePaymentEvent', 'seenEvents', 'retry_with_backoff']),
    );
    expect(refs.symbols).not.toContain('JavaScript');
  });

  it('prefers distinctive names and falls back to the full path for generic ones', () => {
    expect(pathStem('src/webhooks/handlePaymentEvent.ts')).toBe('handlePaymentEvent');
    expect(isDistinctiveName('region')).toBe(false);
    expect(isDistinctiveName('handlePaymentEvent')).toBe(true);
    expect(
      buildSearchTerms({ refs: extractCodeRefs('src/invoices/region.ts hardcodes eu-west-1 in resolveInvoiceRegion.') }),
    ).toEqual(['src/invoices/region.ts', 'resolveInvoiceRegion']);
    expect(buildSearchTerms({ symbol: 'seenEvents', filePath: 'src/webhooks/handlePaymentEvent.ts' })).toEqual([
      'seenEvents',
      'handlePaymentEvent',
    ]);
  });
});
