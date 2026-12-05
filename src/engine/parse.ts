import type { CommitRef } from './types';

const HEX_SHA = /^[0-9a-f]{7,40}$/;
const ALL_ZERO = /^0+$/;

/**
 * Returns a lowercase SHA, or undefined when the token isn't one.
 * Accepts git blame's boundary marker (a leading "^"). Rejects the all-zero
 * SHA git uses for lines that aren't committed yet.
 */
export function normalizeSha(token: string): string | undefined {
  const t = token.trim().replace(/^\^/, '').toLowerCase();
  if (!HEX_SHA.test(t) || ALL_ZERO.test(t)) return undefined;
  return t;
}

const PORCELAIN_HEADER = /^\^?([0-9a-f]{40}) \d+ \d+(?: \d+)?$/i;
const PORCELAIN_META =
  /^(author|author-mail|author-time|author-tz|committer|committer-mail|committer-time|committer-tz|previous|filename|boundary)(\s|$)/;
const LEADING_SHA = /^\s*\^?([0-9a-f]{7,40})(?![0-9a-z])(.*)$/i;
/** The "(Author 2025-08-12 10:00:00 +0000 12)" part of a plain `git blame` line. */
const DEFAULT_BLAME_REST =
  /^\s*(?:\S+\s+)?\([^()]*\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?(?:\s*(?:[+-]\d{4}|Z))?\s+\d+\)/;

/**
 * Parses commits from whatever a person or a coding agent pastes:
 *
 * - `git blame --porcelain` (header lines, then `summary <subject>`)
 * - plain `git blame` lines: `4f2a9c1d (Priya 2025-08-12 10:00:00 +0000 12) code`
 * - `git log --format='%H %s'` and `git log --oneline` (with or without decorations)
 * - `sha|subject`, `sha: subject`, comma or space separated SHAs
 * - a JSON array of strings or of objects with sha/hash/commit and subject/summary/message
 *
 * Never throws. Returns each SHA once, keeping the longest form and any subject.
 */
export function parseCommits(input: unknown): CommitRef[] {
  if (input === undefined || input === null) return [];
  const text = typeof input === 'string' ? input : safeStringify(input);
  if (!text.trim()) return [];
  const fromJson = parseJsonCommits(text);
  return dedupeCommits(fromJson ?? parseCommitLines(text));
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
}

function parseCommitLines(text: string): CommitRef[] {
  const out: CommitRef[] = [];
  let porcelainSha: string | undefined;

  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    // Porcelain content lines start with a tab and carry source code, not commits.
    if (raw.startsWith('\t')) continue;
    const line = raw.trimEnd();

    const header = PORCELAIN_HEADER.exec(line);
    if (header) {
      porcelainSha = normalizeSha(header[1]);
      if (porcelainSha) out.push({ sha: porcelainSha });
      continue;
    }
    if (porcelainSha && line.startsWith('summary ')) {
      setSubject(out, porcelainSha, line.slice('summary '.length));
      continue;
    }
    if (porcelainSha && PORCELAIN_META.test(line)) continue;

    const lead = LEADING_SHA.exec(line);
    if (lead) {
      const sha = normalizeSha(lead[1]);
      if (!sha) continue;
      const rest = lead[2];
      if (DEFAULT_BLAME_REST.test(rest)) {
        out.push({ sha });
        continue;
      }
      const subject = cleanSubject(rest);
      if (subject && looksLikeShaList(subject)) {
        out.push({ sha });
        for (const token of splitTokens(subject)) out.push({ sha: normalizeSha(token)! });
        continue;
      }
      out.push(subject ? { sha, subject } : { sha });
      continue;
    }

    if (looksLikeShaList(line)) {
      for (const token of splitTokens(line)) out.push({ sha: normalizeSha(token)! });
    }
  }
  return out;
}

function splitTokens(text: string): string[] {
  return text.split(/[\s,;]+/).filter(Boolean);
}

function looksLikeShaList(text: string): boolean {
  const tokens = splitTokens(text);
  return tokens.length > 0 && tokens.every((t) => normalizeSha(t) !== undefined);
}

function cleanSubject(rest: string): string {
  return rest
    .replace(/^\s*[|:,;\-–—]\s*/, ' ')
    // `git log --oneline --decorate`: "(HEAD -> main, origin/main) subject"
    .replace(/^\s*\((?=[^)]*(?:HEAD|tag:|->|origin\/))[^)]*\)\s*/, ' ')
    .trim();
}

function setSubject(list: CommitRef[], sha: string, subject: string): void {
  const s = subject.trim();
  if (!s) return;
  for (const c of list) if (c.sha === sha && !c.subject) c.subject = s;
}

function parseJsonCommits(text: string): CommitRef[] | undefined {
  const t = text.trim();
  if (!t.startsWith('[') && !t.startsWith('{')) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(t);
  } catch {
    return undefined;
  }
  const items = Array.isArray(value) ? value : [value];
  const out: CommitRef[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      out.push(...parseCommitLines(item));
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawSha = firstString(rec.sha, rec.hash, rec.commit, rec.id);
    const sha = rawSha ? normalizeSha(rawSha) : undefined;
    if (!sha) continue;
    const message = firstString(rec.subject, rec.summary, rec.message, rec.title);
    const subject = message?.split(/\r?\n/)[0]?.trim();
    out.push(subject ? { sha, subject } : { sha });
  }
  return out;
}

function firstString(...values: unknown[]): string | undefined {
  for (const v of values) if (typeof v === 'string' && v.trim()) return v;
  return undefined;
}

/** One entry per commit. A short SHA merges into the full one that starts with it. */
export function dedupeCommits(commits: CommitRef[]): CommitRef[] {
  const out: CommitRef[] = [];
  for (const c of commits) {
    const existing = out.find((o) => o.sha.startsWith(c.sha) || c.sha.startsWith(o.sha));
    if (!existing) {
      out.push({ ...c });
      continue;
    }
    if (c.sha.length > existing.sha.length) existing.sha = c.sha;
    if (!existing.subject && c.subject) existing.subject = c.subject;
  }
  return out;
}

/**
 * Tokens that look like issue keys but are standards, hashes or IDs.
 * Only used when the site's real project keys aren't known.
 */
const NOT_PROJECTS = new Set([
  'AES', 'ADR', 'CVE', 'CWE', 'ECMA', 'ES', 'GHSA', 'GMT', 'HTTP', 'HTTPS', 'IEC', 'IEEE', 'IPV',
  'ISO', 'JSR', 'MD', 'MR', 'PEP', 'PR', 'RFC', 'RSA', 'SEV', 'SHA', 'SSL', 'TLS', 'UTC', 'UTF',
  'WCAG', 'COVID', 'NIST', 'SOC', 'PCI', 'OWASP', 'ARM', 'X',
]);

const ISSUE_KEY = /(?<![A-Za-z0-9])([A-Z][A-Z0-9_]{1,19})-([1-9][0-9]{0,8})(?![A-Za-z0-9]|-\d)/g;

/**
 * Finds Jira issue keys in free text, in order of first appearance.
 * With `knownProjects`, only keys from those projects count. Without it,
 * look-alikes such as UTF-8, SHA-256 or CVE-2024-1234 are skipped.
 */
export function extractIssueKeys(text: string | undefined | null, knownProjects?: ReadonlySet<string>): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const m of text.matchAll(ISSUE_KEY)) {
    const project = m[1];
    const allowed = knownProjects && knownProjects.size > 0 ? knownProjects.has(project) : !NOT_PROJECTS.has(project);
    if (allowed) found.add(`${project}-${m[2]}`);
  }
  return [...found];
}

/** Reads a list of keys typed by a person or an agent: "PAY-12, pay-13 PAY-14". */
export function parseIssueKeyList(input: unknown): string[] {
  if (typeof input !== 'string' || !input.trim()) return [];
  return extractIssueKeys(input.toUpperCase());
}

const CODE_EXT =
  'tsx?|jsx?|mjs|cjs|py|go|java|kts?|rb|cs|php|rs|swift|scala|c|cc|cpp|h|hpp|m|mm|sql|ya?ml|json|tf|sh|vue|svelte|exs?|dart|lua|proto|graphql';
const PATH = new RegExp(
  `(?:^|[\\s\`'"(\\[])((?:[\\w.@-]+/)*[\\w@-][\\w.@-]*\\.(?:${CODE_EXT}))(?=$|[\\s\`'"),.:;!?\\]])`,
  'g',
);
const BACKTICKED = /`([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(?:\(\))?`/g;
const CALLED = /\b([A-Za-z_$][\w$]{3,})\(\)/g;
const CAMEL = /\b((?:[a-z]+[A-Z]|[A-Z][a-z0-9]+[A-Z])[A-Za-z0-9]*)\b/g;
const SNAKE = /\b([a-z][a-z0-9]*(?:_[a-z0-9]+){1,})\b/g;
const NOT_SYMBOLS = new Set([
  'JavaScript', 'TypeScript', 'GitHub', 'GitLab', 'PostgreSQL', 'MySQL', 'MongoDB', 'iPhone', 'iPad',
  'iOS', 'macOS', 'OAuth', 'GraphQL', 'DevOps', 'PagerDuty', 'LaunchDarkly', 'YouTube', 'LinkedIn',
  'WordPress', 'PowerPoint', 'OpenAPI', 'DynamoDB', 'BigQuery', 'CloudFront', 'NodeJS', 'McDonald',
]);

export interface CodeRefs {
  paths: string[];
  symbols: string[];
}

/** Finds file paths and code identifiers mentioned in a work item or a question. */
export function extractCodeRefs(text: string | undefined | null): CodeRefs {
  if (!text) return { paths: [], symbols: [] };
  const paths = new Set<string>();
  const symbols = new Set<string>();
  for (const m of text.matchAll(PATH)) paths.add(m[1]);
  for (const m of text.matchAll(BACKTICKED)) symbols.add(m[1]);
  for (const m of text.matchAll(CALLED)) symbols.add(m[1]);
  for (const m of text.matchAll(CAMEL)) if (m[1].length >= 6) symbols.add(m[1]);
  for (const m of text.matchAll(SNAKE)) if (m[1].length >= 8) symbols.add(m[1]);
  for (const s of [...symbols]) if (NOT_SYMBOLS.has(s)) symbols.delete(s);
  return { paths: [...paths], symbols: [...symbols] };
}

/** "src/webhooks/handlePaymentEvent.ts" → "handlePaymentEvent". */
export function pathStem(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(/\.[^.]+$/, '');
}

/** True when a file name is specific enough to search for on its own. */
export function isDistinctiveName(name: string): boolean {
  return /[a-z][A-Z]|[_-]/.test(name) || name.length >= 12;
}

/**
 * Builds up to `max` text-search terms, most specific first: an explicit
 * symbol, then a distinctive file name, multi-segment paths, then
 * identifiers found in the text.
 */
export function buildSearchTerms(
  input: { symbol?: string; filePath?: string; refs?: CodeRefs },
  max = 3,
): string[] {
  const terms: string[] = [];
  const add = (t: string | undefined) => {
    const v = t?.trim();
    if (v && v.length >= 3 && !terms.some((x) => x.toLowerCase() === v.toLowerCase())) terms.push(v);
  };
  add(input.symbol);
  for (const path of [input.filePath, ...(input.refs?.paths ?? [])]) {
    if (!path) continue;
    const stem = pathStem(path);
    if (isDistinctiveName(stem)) add(stem);
    else if (path.includes('/')) add(path);
  }
  for (const s of input.refs?.symbols ?? []) add(s);
  return terms.slice(0, max);
}
