import api, { route, type Route } from '@forge/api';
import { adfToText, type AdfDoc } from '../engine/adf';
import type { IssueFacts, LinkedIssueRef, PersonRef, RemoteLinkRef, StatusCategory } from '../engine/types';

/** Whose permissions a call runs with. "user" for anything a person asked for; "app" only for background work. */
export type Actor = 'user' | 'app';

export class JiraError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'JiraError';
  }
}

const ISSUE_FIELDS = [
  'summary', 'issuetype', 'status', 'labels', 'created', 'resolutiondate', 'assignee', 'reporter',
  'issuelinks', 'description', 'comment', 'security',
].join(',');

/* eslint-disable @typescript-eslint/no-explicit-any -- Jira REST responses are read defensively below. */

/** A thin Jira Cloud REST client. One instance per invocation, so nothing is cached across sites. */
export class JiraClient {
  private baseUrlPromise?: Promise<string>;
  private projectKeysPromise?: Promise<string[]>;

  constructor(readonly actor: Actor) {}

  private async request<T>(path: Route, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const requester = this.actor === 'user' ? api.asUser() : api.asApp();
    const method = init.method ?? 'GET';
    // Reads are safe to repeat, so a busy or briefly failing Jira gets a couple more tries.
    const attempts = method === 'GET' ? 3 : 1;
    for (let attempt = 1; ; attempt++) {
      const res = await requester.requestJira(path, {
        method,
        headers: {
          Accept: 'application/json',
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
      if (res.status === 204) return undefined as T;
      if (res.ok) {
        const text = await res.text();
        return (text ? JSON.parse(text) : undefined) as T;
      }
      const detail = await res.text().catch(() => '');
      if (attempt < attempts && isTransient(res.status)) {
        await sleep(RETRY_DELAY_MS * attempt);
        continue;
      }
      throw new JiraError(`Jira returned ${res.status}${detail ? `: ${summarizeError(detail)}` : ''}`, res.status);
    }
  }

  baseUrl(): Promise<string> {
    this.baseUrlPromise ??= this.request<any>(route`/rest/api/3/serverInfo`).then((info) =>
      String(info?.baseUrl ?? '').replace(/\/+$/, ''),
    );
    return this.baseUrlPromise;
  }

  listProjectKeys(): Promise<string[]> {
    this.projectKeysPromise ??= (async () => {
      const keys: string[] = [];
      for (let startAt = 0, page = 0; page < 10; page++) {
        const res = await this.request<any>(route`/rest/api/3/project/search?startAt=${startAt}&maxResults=${50}`);
        for (const p of res?.values ?? []) if (p?.key) keys.push(String(p.key));
        if (res?.isLast !== false || !res?.values?.length) break;
        startAt += res.values.length;
      }
      return keys;
    })();
    return this.projectKeysPromise;
  }

  async listProjects(): Promise<{ key: string; name: string }[]> {
    const res = await this.request<any>(route`/rest/api/3/project/search?maxResults=${100}&orderBy=${'name'}`);
    return (res?.values ?? []).map((p: any) => ({ key: String(p.key), name: String(p.name ?? p.key) }));
  }

  /** Null when the issue doesn't exist or this actor can't see it. */
  async getIssue(key: string, options: { withRemoteLinks: boolean }): Promise<IssueFacts | null> {
    let raw: any;
    try {
      raw = await this.request<any>(route`/rest/api/3/issue/${key}?fields=${ISSUE_FIELDS}`);
    } catch (e) {
      if (e instanceof JiraError && (e.status === 404 || e.status === 403 || e.status === 401)) return null;
      throw e;
    }
    const [baseUrl, remoteLinks] = await Promise.all([
      this.baseUrl().catch(() => ''),
      options.withRemoteLinks ? this.getRemoteLinks(key).catch(() => []) : Promise.resolve([]),
    ]);
    return toIssueFacts(raw, baseUrl, remoteLinks);
  }

  async getRemoteLinks(key: string): Promise<RemoteLinkRef[]> {
    const links = await this.request<any[]>(route`/rest/api/3/issue/${key}/remotelink`);
    return (links ?? [])
      .map((l) => ({
        title: String(l?.object?.title ?? l?.object?.url ?? ''),
        url: String(l?.object?.url ?? ''),
        ...(l?.relationship ? { relationship: String(l.relationship) } : {}),
      }))
      .filter((l) => l.url);
  }

  /** Issues whose text contains any of the terms as a phrase. */
  async searchIssues(terms: string[], options: { limit: number; excludeKeys: string[] }): Promise<IssueFacts[]> {
    const phrases = terms.map(jqlPhrase).filter(Boolean);
    if (!phrases.length) return [];
    let jql = `(${phrases.map((p) => `text ~ "${p}"`).join(' OR ')})`;
    if (options.excludeKeys.length) jql += ` AND key not in (${options.excludeKeys.join(', ')})`;
    jql += ' ORDER BY updated DESC';
    const res = await this.request<any>(route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: { jql, maxResults: options.limit, fields: ['summary', 'description', 'issuetype', 'status', 'labels', 'security'] },
    });
    const baseUrl = await this.baseUrl().catch(() => '');
    return (res?.issues ?? []).map((raw: any) => toIssueFacts(raw, baseUrl, []));
  }

  async addComment(key: string, body: AdfDoc): Promise<void> {
    await this.request(route`/rest/api/3/issue/${key}/comment`, { method: 'POST', body: { body } });
  }

  async updateLabels(key: string, add: string[], remove: string[]): Promise<void> {
    const labels = [...remove.map((l) => ({ remove: l })), ...add.map((l) => ({ add: l }))];
    if (!labels.length) return;
    await this.request(route`/rest/api/3/issue/${key}`, { method: 'PUT', body: { update: { labels } } });
  }

  async getLabels(key: string): Promise<string[]> {
    const raw = await this.request<any>(route`/rest/api/3/issue/${key}?fields=${'labels'}`);
    return (raw?.fields?.labels ?? []).map(String);
  }

  async myself(): Promise<PersonRef> {
    const me = await this.request<any>(route`/rest/api/3/myself`);
    return { accountId: String(me.accountId), displayName: String(me.displayName ?? 'You'), active: me.active !== false };
  }

  /** A person's current name and status, or null when the account can't be read. */
  async getUser(accountId: string): Promise<PersonRef | null> {
    try {
      const u = await this.request<any>(route`/rest/api/3/user?accountId=${accountId}`);
      return toPerson(u);
    } catch (e) {
      if (e instanceof JiraError && (e.status === 404 || e.status === 403)) return null;
      throw e;
    }
  }

  async getProject(key: string): Promise<{ key: string; issueTypes: { id: string; name: string; subtask: boolean; hierarchyLevel?: number }[] }> {
    const p = await this.request<any>(route`/rest/api/3/project/${key}`);
    return {
      key: String(p.key),
      issueTypes: (p.issueTypes ?? []).map((t: any) => ({
        id: String(t.id),
        name: String(t.name),
        subtask: Boolean(t.subtask),
        ...(typeof t.hierarchyLevel === 'number' ? { hierarchyLevel: t.hierarchyLevel } : {}),
      })),
    };
  }

  async getLinkTypes(): Promise<{ name: string; inward: string; outward: string }[]> {
    const res = await this.request<any>(route`/rest/api/3/issueLinkType`);
    return (res?.issueLinkTypes ?? []).map((t: any) => ({
      name: String(t.name),
      inward: String(t.inward ?? ''),
      outward: String(t.outward ?? ''),
    }));
  }

  async createIssue(fields: Record<string, unknown>): Promise<{ id: string; key: string }> {
    const res = await this.request<any>(route`/rest/api/3/issue`, { method: 'POST', body: { fields } });
    return { id: String(res.id), key: String(res.key) };
  }

  /** Reads as: `from` <outward phrase> `to`, e.g. "PAY-6 blocks PAY-7". */
  async linkIssues(typeName: string, fromKey: string, toKey: string): Promise<void> {
    await this.request(route`/rest/api/3/issueLink`, {
      method: 'POST',
      body: { type: { name: typeName }, inwardIssue: { key: fromKey }, outwardIssue: { key: toKey } },
    });
  }

  async getStatusCategory(key: string): Promise<StatusCategory> {
    const raw = await this.request<any>(route`/rest/api/3/issue/${key}?fields=${'status'}`);
    return toStatusCategory(raw?.fields?.status?.statusCategory?.key);
  }

  /**
   * Moves the issue to the first status in the "done" category. Returns false
   * when the workflow has no such status. A transition isn't safe to repeat
   * blindly, so after a transient failure it checks whether the move already
   * happened before trying again.
   */
  async transitionToDone(key: string, maxAttempts = 4): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      try {
        if ((await this.getStatusCategory(key)) === 'done') return true;
        const res = await this.request<any>(route`/rest/api/3/issue/${key}/transitions`);
        const transitions: any[] = res?.transitions ?? [];
        const done =
          transitions.find((t) => t?.to?.statusCategory?.key === 'done' && /done|resolve|close|complete/i.test(String(t?.name))) ??
          transitions.find((t) => t?.to?.statusCategory?.key === 'done');
        if (!done) return false;
        try {
          await this.request(route`/rest/api/3/issue/${key}/transitions`, { method: 'POST', body: { transition: { id: done.id } } });
        } catch (e) {
          if (!(e instanceof JiraError) || e.status !== 400) throw e;
          // Some workflows ask for a resolution on the way to done.
          await this.request(route`/rest/api/3/issue/${key}/transitions`, {
            method: 'POST',
            body: { transition: { id: done.id }, fields: { resolution: { name: 'Done' } } },
          });
        }
        return true;
      } catch (e) {
        if (attempt >= maxAttempts || !(e instanceof JiraError) || !isTransient(e.status)) throw e;
        await sleep(RETRY_DELAY_MS * attempt);
      }
    }
  }

  async deleteIssue(key: string): Promise<'deleted' | 'missing'> {
    try {
      await this.request(route`/rest/api/3/issue/${key}`, { method: 'DELETE' });
      return 'deleted';
    } catch (e) {
      if (e instanceof JiraError && e.status === 404) return 'missing';
      throw e;
    }
  }
}

// ------------------------------------------------------------ mapping

export function toIssueFacts(raw: any, baseUrl: string, remoteLinks: RemoteLinkRef[]): IssueFacts {
  const f = raw?.fields ?? {};
  const key = String(raw?.key ?? '');
  const comments: any[] = f.comment?.comments ?? [];
  return {
    id: String(raw?.id ?? ''),
    key,
    url: baseUrl ? `${baseUrl}/browse/${key}` : '',
    summary: String(f.summary ?? ''),
    issueType: String(f.issuetype?.name ?? ''),
    status: String(f.status?.name ?? ''),
    statusCategory: toStatusCategory(f.status?.statusCategory?.key),
    labels: Array.isArray(f.labels) ? f.labels.map(String) : [],
    ...(f.created ? { created: String(f.created) } : {}),
    ...(f.resolutiondate ? { resolved: String(f.resolutiondate) } : {}),
    description: adfToText(f.description),
    comments: comments.slice(-20).map((c) => ({
      ...(c?.author ? { author: toPerson(c.author) } : {}),
      ...(c?.created ? { created: String(c.created) } : {}),
      body: adfToText(c?.body),
    })),
    ...(f.assignee ? { assignee: toPerson(f.assignee) } : {}),
    ...(f.reporter ? { reporter: toPerson(f.reporter) } : {}),
    links: toLinks(f.issuelinks),
    remoteLinks,
    restricted: Boolean(f.security),
  };
}

function toLinks(issuelinks: any[] | undefined): LinkedIssueRef[] {
  const out: LinkedIssueRef[] = [];
  for (const l of issuelinks ?? []) {
    const other = l?.outwardIssue ?? l?.inwardIssue;
    if (!other?.key) continue;
    const outward = Boolean(l.outwardIssue);
    out.push({
      key: String(other.key),
      summary: String(other.fields?.summary ?? ''),
      issueType: String(other.fields?.issuetype?.name ?? ''),
      statusCategory: toStatusCategory(other.fields?.status?.statusCategory?.key),
      phrase: String((outward ? l.type?.outward : l.type?.inward) ?? 'relates to'),
      type: String(l.type?.name ?? ''),
      direction: outward ? 'outward' : 'inward',
    });
  }
  return out;
}

function toPerson(u: any): PersonRef {
  return {
    accountId: String(u?.accountId ?? ''),
    displayName: String(u?.displayName ?? 'Someone'),
    ...(typeof u?.active === 'boolean' ? { active: u.active } : {}),
  };
}

function toStatusCategory(key: unknown): StatusCategory {
  return key === 'new' || key === 'indeterminate' || key === 'done' ? key : 'unknown';
}

/**
 * A JQL exact-phrase value: `\"words\"` inside a JQL string. Punctuation is
 * replaced by spaces; Jira's text index splits on it anyway, and it would
 * otherwise need Lucene escaping.
 */
export function jqlPhrase(term: string): string {
  const words = term.replace(/[^\p{L}\p{N}_]+/gu, ' ').trim();
  return words ? `\\"${words}\\"` : '';
}

/** Rate limits and server-side failures that usually pass on their own. */
export function isTransient(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

export const RETRY_DELAY_MS = 400;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function summarizeError(body: string): string {
  try {
    const json = JSON.parse(body);
    const messages = [...(json.errorMessages ?? []), ...Object.values(json.errors ?? {})].map(String);
    if (messages.length) return messages.join('; ').slice(0, 300);
  } catch {
    // Not JSON: fall through.
  }
  return body.slice(0, 300);
}
