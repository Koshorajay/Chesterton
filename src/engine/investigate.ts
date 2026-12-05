import { classifyIssue, workaroundConditions } from './classify';
import { buildSearchTerms, extractCodeRefs, extractIssueKeys, type CodeRefs } from './parse';
import {
  EMPTY_GRAPH,
  type AskWho,
  type Evidence,
  type FenceQuery,
  type FenceRecord,
  type FenceReport,
  type GraphEnrichment,
  type IssueFacts,
  type IssueRole,
  type PersonRef,
} from './types';
import { collectSignals, decideVerdict, headlineFor, scoreOf } from './verdict';

/** Where Chesterton reads history from. Jira, the Teamwork Graph and app storage in production; fakes in tests. */
export interface DataSource {
  listProjectKeys(): Promise<string[]>;
  getIssue(key: string, options: { withRemoteLinks: boolean }): Promise<IssueFacts | null>;
  /** Issues whose text mentions any of the terms, most relevant first. */
  searchIssues(terms: string[], options: { limit: number; excludeKeys: string[] }): Promise<IssueFacts[]>;
  getRecords(query: { issueKeys: string[]; filePaths: string[]; symbols: string[] }): Promise<FenceRecord[]>;
  /** Commit SHA → issue keys, from the Teamwork Graph. Optional. */
  lookupCommits?(shas: string[]): Promise<{ map: Record<string, string[]>; note?: string }>;
  /** Teams, pull requests, deployments and goals from the Teamwork Graph. Optional. */
  enrich?(input: { originIssues: IssueFacts[]; person?: PersonRef }): Promise<GraphEnrichment>;
}

export interface InvestigateOptions {
  maxDepth?: number;
  maxIssues?: number;
  concurrency?: number;
  now?: () => Date;
}

interface Frontier {
  key: string;
  via: string;
  parentKey?: string;
  role?: IssueRole;
}

export async function investigate(
  query: FenceQuery,
  ds: DataSource,
  options: InvestigateOptions = {},
): Promise<FenceReport> {
  const maxDepth = options.maxDepth ?? 2;
  const maxIssues = options.maxIssues ?? 25;
  const concurrency = options.concurrency ?? 6;
  const now = options.now ?? (() => new Date());
  const gaps: string[] = [];

  const projectKeys = await attempt(() => ds.listProjectKeys(), [] as string[], gaps,
    "Couldn't list Jira projects, so issue keys were matched by their shape only.");
  const known = projectKeys.length ? new Set(projectKeys) : undefined;

  // ------------------------------------------------------------ starting points
  const seeds = new Map<string, Frontier>();
  // Seeds from commits, named keys or mentions point at the history. A work item's
  // own links might only point at an umbrella issue, so they don't stop the text search.
  let pointedSeeds = 0;
  const addSeed = (key: string, via: string, role?: IssueRole, pointed = true) => {
    if (key === query.originIssueKey) return;
    if (pointed) pointedSeeds++;
    const existing = seeds.get(key);
    if (!existing) seeds.set(key, { key, via, role });
    else if (role && !existing.role) existing.role = role;
  };

  let commitSeeds = 0;
  for (const c of query.commits) {
    // By convention a commit's own work item comes first; later keys are references.
    const keys = extractIssueKeys(c.subject, known);
    keys.forEach((key, i) => {
      commitSeeds++;
      addSeed(key, i === 0 ? `commit ${c.sha.slice(0, 7)}` : `mentioned in commit ${c.sha.slice(0, 7)}`, i === 0 ? 'origin' : undefined);
    });
  }

  if (query.commits.length && ds.lookupCommits) {
    const result = await attempt(() => ds.lookupCommits!(query.commits.map((c) => c.sha)), { map: {} }, gaps,
      "Couldn't look up commits in the Teamwork Graph.");
    for (const [sha, keys] of Object.entries(result.map)) {
      for (const key of keys) {
        commitSeeds++;
        addSeed(key, `commit ${sha.slice(0, 7)} (Teamwork Graph)`, 'origin');
      }
    }
    if (result.note) gaps.push(result.note);
  }

  for (const key of query.issueKeys) addSeed(key, 'named in the question');
  const questionText = [query.snippet, query.question].filter(Boolean).join('\n');
  for (const key of extractIssueKeys(questionText, known)) addSeed(key, 'mentioned in the question');

  let origin: IssueFacts | null = null;
  let refs: CodeRefs = extractCodeRefs(questionText);
  if (query.originIssueKey) {
    origin = withoutOwnComments(
      await attempt(() => ds.getIssue(query.originIssueKey!, { withRemoteLinks: false }), null, gaps,
        `Couldn't read ${query.originIssueKey}.`),
    );
    if (origin) {
      const originText = textOf(origin);
      for (const key of extractIssueKeys(originText, known)) addSeed(key, `mentioned in ${origin.key}`);
      for (const l of origin.links) addSeed(l.key, `linked from ${origin.key} (${l.phrase})`, undefined, false);
      refs = mergeRefs(extractCodeRefs(originText), refs);
    } else if (!gaps.some((g) => g.includes(query.originIssueKey!))) {
      gaps.push(`Couldn't read ${query.originIssueKey} (it doesn't exist, or you can't see it).`);
    }
  }

  const searchTerms = buildSearchTerms({ symbol: query.symbol, filePath: query.filePath, refs });
  let usedTextSearch = false;
  if (pointedSeeds === 0 && searchTerms.length) {
    usedTextSearch = true;
    const hits = await attempt(
      () => ds.searchIssues(searchTerms, { limit: 8, excludeKeys: origin ? [origin.key] : [] }),
      [] as IssueFacts[], gaps, 'Jira text search failed.');
    for (const hit of hits) {
      const term = searchTerms.find((t) => mentions(hit, t)) ?? searchTerms[0];
      addSeed(hit.key, `mentions "${term}"`);
    }
  }

  // ------------------------------------------------------------ walk the history
  const evidence = new Map<string, Evidence>();
  const unreadable: string[] = [];
  const seen = new Set<string>(origin ? [origin.key] : []);
  let frontier = [...seeds.values()].slice(0, maxIssues);
  for (const f of frontier) seen.add(f.key);
  let truncated = seeds.size > maxIssues;

  for (let depth = 0; depth <= maxDepth && frontier.length; depth++) {
    const fetched = await mapLimit(frontier, concurrency, async (f) => ({
      f,
      issue: withoutOwnComments(await ds.getIssue(f.key, { withRemoteLinks: depth <= 1 }).catch(() => null)),
    }));
    const next: Frontier[] = [];
    for (const { f, issue } of fetched) {
      if (!issue) {
        unreadable.push(f.key);
        continue;
      }
      const roles = new Set<IssueRole>(classifyIssue(issue));
      if (f.role) roles.add(f.role);
      // Found by searching for the code: a finished issue with no other role is most likely where the code came from.
      if (depth === 0 && f.via.startsWith('mentions "') && roles.size === 0 && issue.statusCategory === 'done') roles.add('origin');
      evidence.set(issue.key, { issue, roles: [...roles], via: f.via, depth, parentKey: f.parentKey });

      if (depth >= maxDepth || (depth > 0 && roles.size === 0)) continue;
      const neighbours: Frontier[] = [
        ...issue.links.slice(0, 10).map((l) => ({ key: l.key, via: `linked from ${issue.key} (${l.phrase})` })),
        ...extractIssueKeys(textOf(issue), known)
          .filter((k) => k !== issue.key)
          .slice(0, 10)
          .map((k) => ({ key: k, via: `mentioned in ${issue.key}` })),
      ];
      for (const n of neighbours) {
        if (seen.has(n.key)) continue;
        if (seen.size >= maxIssues + (origin ? 1 : 0)) {
          truncated = true;
          break;
        }
        seen.add(n.key);
        next.push({ ...n, parentKey: issue.key });
      }
    }
    frontier = next;
  }

  // The work a temporary workaround waited for.
  for (const e of evidence.values()) {
    if (!e.roles.includes('workaround')) continue;
    for (const key of workaroundConditions(e.issue, known)) {
      const c = evidence.get(key);
      if (c && !c.roles.includes('condition')) c.roles.push('condition');
    }
  }

  const evidenceList = [...evidence.values()].sort((a, b) => a.depth - b.depth);

  // ------------------------------------------------------------ recorded rationale
  const visibleKeys = new Set([...(origin ? [origin.key] : []), ...evidence.keys()]);
  const allRecords = await attempt(
    () => ds.getRecords({
      issueKeys: [...visibleKeys],
      filePaths: unique([query.filePath, ...refs.paths]),
      symbols: unique([query.symbol, ...refs.symbols]),
    }),
    [] as FenceRecord[], gaps, "Couldn't read recorded rationale.");
  // A record tied to issues the asker can't see stays hidden from them.
  const records = allRecords.filter((r) => r.issueKeys.length === 0 || r.issueKeys.some((k) => visibleKeys.has(k)));

  // ------------------------------------------------------------ verdict
  const { signals, notes } = collectSignals(evidenceList, records, known);
  const score = scoreOf(signals);
  const { verdict, confidence } = decideVerdict(score, evidenceList.length > 0, records.length > 0);
  const headline = headlineFor(verdict, signals, evidenceList);
  const ask = chooseWhoToAsk(evidenceList, records);

  let graph: GraphEnrichment = { ...EMPTY_GRAPH, note: 'Teamwork Graph not queried.' };
  if (ds.enrich) {
    const originIssues = evidenceList.filter((e) => e.roles.includes('origin')).map((e) => e.issue);
    const graphInput = originIssues.length ? originIssues : evidenceList.filter((e) => e.depth === 0).map((e) => e.issue);
    graph = await attempt(() => ds.enrich!({ originIssues: graphInput.slice(0, 3), person: ask?.person }),
      { ...EMPTY_GRAPH, note: "Couldn't reach the Teamwork Graph." }, gaps, "Couldn't reach the Teamwork Graph.");
  }

  // ------------------------------------------------------------ what wasn't checked
  if (usedTextSearch) {
    gaps.push(`No commits or issue keys were given, so Chesterton searched Jira for ${searchTerms
      .map((t) => `"${t}"`).join(', ')}. Pass git blame output for exact results.`);
  }
  if (query.commits.length && commitSeeds === 0) {
    gaps.push(`None of the ${query.commits.length} commit(s) mention a Jira key${ds.lookupCommits ? ' or are linked to one in the Teamwork Graph' : ''}.`);
  }
  if (!query.commits.length && !query.issueKeys.length && !searchTerms.length && seeds.size === 0) {
    gaps.push('There was nothing to look up: give commits (git blame output), issue keys, a file path or a symbol.');
  }
  if (unreadable.length) {
    gaps.push(`Couldn't read ${unreadable.join(', ')} (missing, or you can't see it).`);
  }
  if (truncated) gaps.push(`Stopped after ${maxIssues} issues, so there may be more history.`);
  gaps.push(...notes);
  if (graph.note && !gaps.includes(graph.note)) gaps.push(graph.note);

  return {
    verdict,
    confidence,
    score,
    headline,
    reasons: signals.map((s) => s.detail),
    signals,
    evidence: evidenceList,
    trail: trailFor(signals[0]?.issueKeys ?? [], evidence, origin),
    ask,
    graph,
    records,
    subject: {
      commits: query.commits,
      issueKeys: query.issueKeys,
      filePath: query.filePath,
      symbol: query.symbol,
      originIssueKey: query.originIssueKey,
      paths: unique([query.filePath, ...refs.paths]),
      symbols: unique([query.symbol, ...refs.symbols]),
      searchTerms: usedTextSearch ? searchTerms : [],
    },
    gaps: unique(gaps),
    generatedAt: now().toISOString(),
  };
}

// ------------------------------------------------------------ helpers

/** Comments Chesterton itself posted: its reports and the rationale records it echoes. */
const OWN_COMMENT = /^Chesterton(:| fence record\b)/;

export function isOwnComment(body: string): boolean {
  return OWN_COMMENT.test(body.trimStart());
}

/**
 * Chesterton's own comments repeat the keys of the evidence it found, so
 * reading them back would make each check lean on the last one. They're
 * ignored; recorded rationale is read from storage instead.
 */
export function withoutOwnComments<T extends IssueFacts | null>(issue: T): T {
  if (!issue) return issue;
  return { ...issue, comments: issue.comments.filter((c) => !isOwnComment(c.body)) };
}

export function textOf(issue: IssueFacts): string {
  return [issue.summary, issue.description, ...issue.comments.map((c) => c.body)].join('\n');
}

function mentions(issue: IssueFacts, term: string): boolean {
  const hay = `${issue.summary}\n${issue.description}`.toLowerCase();
  return hay.includes(term.toLowerCase());
}

function mergeRefs(a: CodeRefs, b: CodeRefs): CodeRefs {
  return { paths: unique([...a.paths, ...b.paths]), symbols: unique([...a.symbols, ...b.symbols]) };
}

function unique<T>(items: (T | undefined | null)[]): T[] {
  const out: T[] = [];
  for (const item of items) if (item !== undefined && item !== null && item !== '' && !out.includes(item)) out.push(item);
  return out;
}

async function attempt<T>(fn: () => Promise<T>, fallback: T, gaps: string[], message: string): Promise<T> {
  try {
    return await fn();
  } catch {
    gaps.push(message);
    return fallback;
  }
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

/** The path from where the search started to the strongest evidence. */
function trailFor(keys: string[], evidence: Map<string, Evidence>, origin: IssueFacts | null): string[] {
  const target = keys.map((k) => evidence.get(k)).find(Boolean);
  if (!target) return [];
  const path: string[] = [];
  let current: Evidence | undefined = target;
  const guard = new Set<string>();
  while (current && !guard.has(current.issue.key)) {
    guard.add(current.issue.key);
    path.unshift(current.issue.key);
    const root: Evidence = current;
    current = current.parentKey ? evidence.get(current.parentKey) : undefined;
    if (!current) {
      const start = startLabel(root.via, origin);
      if (start) path.unshift(start);
    }
  }
  return path;
}

function startLabel(via: string, origin: IssueFacts | null): string | undefined {
  const commit = /commit ([0-9a-f]{7})/.exec(via);
  if (commit) return `commit ${commit[1]}`;
  const term = /^mentions "(.+)"$/.exec(via);
  if (term) return `search "${term[1]}"`;
  if (origin && via.includes(origin.key)) return origin.key;
  return undefined;
}

/** Who to ask before removing it: the person closest to why it exists, and still around. */
export function chooseWhoToAsk(evidence: Evidence[], records: FenceRecord[]): AskWho | undefined {
  const candidates: { person?: PersonRef; reason: string }[] = [];
  const latest = [...records].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0];
  if (latest?.recordedBy) candidates.push({ person: latest.recordedBy, reason: 'recorded why it exists' });

  const byRole = (role: IssueRole, reason: (key: string) => string) => {
    for (const e of evidence.filter((x) => x.roles.includes(role))) {
      candidates.push({ person: e.issue.assignee, reason: reason(e.issue.key) });
      candidates.push({ person: e.issue.reporter, reason: reason(e.issue.key) });
    }
  };
  byRole('origin', (k) => `worked on ${k}, where it came from`);
  byRole('incident', (k) => `handled incident ${k}`);
  byRole('decision', (k) => `owns decision ${k}`);
  byRole('regression', (k) => `handled ${k}`);
  byRole('workaround', (k) => `added the workaround in ${k}`);
  for (const e of evidence) candidates.push({ person: e.issue.assignee, reason: `worked on ${e.issue.key}` });

  let inactiveAuthor: PersonRef | undefined;
  for (const c of candidates) {
    if (!c.person) continue;
    if (c.person.active === false) {
      inactiveAuthor ??= c.person;
      continue;
    }
    return { person: c.person, reason: c.reason, ...(inactiveAuthor ? { inactiveAuthor } : {}) };
  }
  return undefined;
}
