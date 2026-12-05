import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { extractIssueKeys, normalizeSha, parseCommits } from '../src/engine/parse';
import { decideVerdict, verdictRank } from '../src/engine/verdict';

const hex = fc.constantFrom(...'0123456789abcdef'.split(''));
const sha = fc
  .array(hex, { minLength: 40, maxLength: 40 })
  .map((chars) => chars.join(''))
  .filter((s) => !/^0+$/.test(s));
const projectKey = fc
  .tuple(
    fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')),
    fc.array(fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('')), { minLength: 1, maxLength: 9 }),
  )
  .map(([first, rest]) => first + rest.join(''));
const issueNumber = fc.integer({ min: 1, max: 999_999 });
const separator = fc.constantFrom(' ', ', ', ': ', ' (', ') ', '\n', '/', ' — ');
const subjectWords = fc.array(fc.constantFrom('fix', 'guard', 'restore', 'retry', 'remove', 'webhook', 'region'), {
  minLength: 1,
  maxLength: 6,
});

describe('parser properties', () => {
  it('finds every issue key embedded in text, in order, when its project is known', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(projectKey, issueNumber, separator), { minLength: 1, maxLength: 6 }), (parts) => {
        const keys = parts.map(([p, n]) => `${p}-${n}`);
        const text = parts.map(([p, n, sep]) => `${sep}${p}-${n}${sep}`).join('word');
        const known = new Set(parts.map(([p]) => p));
        expect(extractIssueKeys(text, known)).toEqual([...new Set(keys)]);
      }),
    );
  });

  it('round-trips git log --format="%H %s" output', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.tuple(sha, projectKey, issueNumber, subjectWords), { minLength: 1, maxLength: 8, selector: ([s]) => s }), (rows) => {
        const log = rows.map(([s, p, n, words]) => `${s} ${p}-${n} ${words.join(' ')}`).join('\n');
        const parsed = parseCommits(log);
        expect(parsed.map((c) => c.sha)).toEqual(rows.map(([s]) => s));
        expect(parsed.map((c) => c.subject)).toEqual(rows.map(([, p, n, words]) => `${p}-${n} ${words.join(' ')}`));
      }),
    );
  });

  it('never throws, and only returns valid, distinct SHAs', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json(), fc.array(sha).map((a) => a.join('\n'))), (input) => {
        const parsed = parseCommits(input);
        for (const c of parsed) expect(normalizeSha(c.sha)).toBe(c.sha);
        for (let i = 0; i < parsed.length; i++) {
          for (let j = i + 1; j < parsed.length; j++) {
            expect(parsed[i].sha.startsWith(parsed[j].sha) || parsed[j].sha.startsWith(parsed[i].sha)).toBe(false);
          }
        }
      }),
    );
  });
});

describe('verdict properties', () => {
  it('more evidence for keeping the code never makes removal look safer', () => {
    fc.assert(
      fc.property(fc.integer({ min: -300, max: 300 }), fc.integer({ min: 0, max: 300 }), fc.boolean(), (score, extra, recorded) => {
        const before = decideVerdict(score, true, recorded).verdict;
        const after = decideVerdict(score + extra, true, recorded).verdict;
        expect(verdictRank(after)).toBeGreaterThanOrEqual(verdictRank(before));
      }),
    );
  });

  it('with no history and no record the verdict is always unknown', () => {
    fc.assert(
      fc.property(fc.integer({ min: -300, max: 300 }), (score) => {
        expect(decideVerdict(score, false, false)).toEqual({ verdict: 'unknown', confidence: 'low' });
      }),
    );
  });
});
