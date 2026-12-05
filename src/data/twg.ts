import api from '@forge/api';
import type {
  GraphDeployment,
  GraphEnrichment,
  GraphGoal,
  GraphPullRequest,
  GraphTeam,
  IssueFacts,
  PersonRef,
} from '../engine/types';

/*
 * Teamwork Graph queries. The graph adds what Jira's own history can't: which
 * team the person to ask is on now, the pull requests and deployments behind
 * a change, and the goal it served.
 *
 * Calls always run as the signed-in user (the graph filters results by their
 * permissions), so background work never calls this module.
 */

interface GraphError {
  message: string;
  extensions?: { code?: string };
}

export interface GraphResult<T> {
  data?: T;
  errors?: GraphError[];
}

export const userAri = (accountId: string) => `ari:cloud:identity::user/${accountId}`;
export const workItemAri = (cloudId: string, issueId: string) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;

/** Numeric issue id from a work item ARI, e.g. "ari:cloud:jira:abc:issue/10042" → "10042". */
export function issueIdFromAri(ari: string): string | undefined {
  return /:issue\/(\d+)$/.exec(ari)?.[1];
}

export async function graphQuery<T>(query: string, variables: Record<string, unknown>): Promise<GraphResult<T>> {
  const res = await api.asUser().requestTeamworkGraph(query, variables);
  const body = await res.text();
  let json: GraphResult<T>;
  try {
    json = body ? (JSON.parse(body) as GraphResult<T>) : {};
  } catch {
    return { errors: [{ message: `Teamwork Graph returned HTTP ${res.status}` }] };
  }
  if (!res.ok && !json.errors?.length) json.errors = [{ message: `Teamwork Graph returned HTTP ${res.status}` }];
  return json;
}

// ------------------------------------------------------------ schema-aware field selection

interface TypeRef {
  kind: string;
  ofType?: TypeRef | null;
}

const fieldCache = new Map<string, Promise<Set<string> | undefined>>();

/**
 * Scalar fields a graph type exposes, read by introspection. The graph is in
 * Preview and its object types grow; asking for a field that doesn't exist
 * fails the whole query, so Chesterton only selects fields the schema has.
 */
export function scalarFields(typeName: string): Promise<Set<string> | undefined> {
  let cached = fieldCache.get(typeName);
  if (!cached) {
    cached = graphQuery<{ __type?: { fields?: { name: string; type: TypeRef }[] } | null }>(
      'query chesterton_typeFields($name: String!) { __type(name: $name) { fields { name type { kind ofType { kind ofType { kind } } } } } }',
      { name: typeName },
    )
      .then((res) => {
        const fields = res.data?.__type?.fields;
        if (res.errors?.length || !fields) return undefined;
        return new Set(fields.filter((f) => isScalar(f.type)).map((f) => f.name));
      })
      .catch(() => undefined);
    fieldCache.set(typeName, cached);
  }
  return cached;
}

function isScalar(t: TypeRef | null | undefined): boolean {
  let current = t;
  while (current && (current.kind === 'NON_NULL' || current.kind === 'LIST')) {
    if (current.kind === 'LIST') return false;
    current = current.ofType;
  }
  return current?.kind === 'SCALAR' || current?.kind === 'ENUM';
}

/** The preferred fields the type has, or the fallback (which is known to exist). */
export function chooseFields(available: Set<string> | undefined, preferred: string[], fallback: string[]): string[] {
  if (!available) return fallback;
  const chosen = preferred.filter((f) => available.has(f));
  return chosen.length ? chosen : fallback;
}

// ------------------------------------------------------------ curated queries

type Edges<T> = { edges?: { node?: (T & { __typename?: string }) | null }[] | null } | null;

function nodes<T>(connection: Edges<T> | undefined): T[] {
  return (connection?.edges ?? []).map((e) => e?.node).filter((n): n is T & { __typename?: string } => Boolean(n));
}

export async function teamsOf(accountId: string): Promise<GraphResult<GraphTeam[]>> {
  const res = await graphQuery<{ atlassianUserInTeams?: Edges<{ id?: string; displayName?: string; profileUrl?: string }> }>(
    `query chesterton_userTeams($userId: ID!) {
      atlassianUserInTeams(userId: $userId, first: 5) {
        edges { node { __typename ... on AtlassianTeam { id displayName profileUrl } } }
      }
    }`,
    { userId: userAri(accountId) },
  );
  return {
    errors: res.errors,
    data: nodes(res.data?.atlassianUserInTeams)
      .filter((t) => t.displayName)
      .map((t) => ({ name: String(t.displayName), ...(t.profileUrl ? { url: String(t.profileUrl) } : {}) })),
  };
}

export async function pullRequestsOf(cloudId: string, issue: IssueFacts): Promise<GraphResult<GraphPullRequest[]>> {
  const res = await graphQuery<{ jiraWorkItemLinkedExternalPullRequests?: Edges<{ title?: string; status?: string; url?: string }> }>(
    `query chesterton_workItemPullRequests($id: ID!) {
      jiraWorkItemLinkedExternalPullRequests(id: $id, first: 5) {
        edges { node { __typename ... on ExternalPullRequest { id title status url } } }
      }
    }`,
    { id: workItemAri(cloudId, issue.id) },
  );
  return {
    errors: res.errors,
    data: nodes(res.data?.jiraWorkItemLinkedExternalPullRequests).map((pr) => ({
      issueKey: issue.key,
      title: String(pr.title ?? 'Untitled pull request'),
      ...(pr.status ? { status: String(pr.status) } : {}),
      ...(pr.url ? { url: String(pr.url) } : {}),
    })),
  };
}

export async function deploymentsOf(cloudId: string, issue: IssueFacts): Promise<GraphResult<GraphDeployment[]>> {
  const fields = chooseFields(await scalarFields('ExternalDeployment'), ['displayName', 'name', 'environmentType', 'url'], ['id']);
  const res = await graphQuery<{ jiraWorkItemLinkedExternalDeployments?: Edges<Record<string, unknown>> }>(
    `query chesterton_workItemDeployments($id: ID!) {
      jiraWorkItemLinkedExternalDeployments(id: $id, first: 3) {
        edges { node { __typename ... on ExternalDeployment { ${unique(['id', ...fields]).join(' ')} } } }
      }
    }`,
    { id: workItemAri(cloudId, issue.id) },
  );
  return {
    errors: res.errors,
    data: nodes(res.data?.jiraWorkItemLinkedExternalDeployments).map((d) => ({
      issueKey: issue.key,
      name: String(d.displayName ?? d.name ?? d.environmentType ?? 'deployment'),
      ...(typeof d.url === 'string' ? { url: d.url } : {}),
    })),
  };
}

export async function goalsOf(cloudId: string, issue: IssueFacts): Promise<GraphResult<GraphGoal[]>> {
  const fields = chooseFields(await scalarFields('AtlassianGoal'), ['name', 'displayName', 'url', 'state', 'status'], ['id']);
  const res = await graphQuery<{ jiraWorkItemGoals?: Edges<Record<string, unknown>> }>(
    `query chesterton_workItemGoals($id: ID!) {
      jiraWorkItemGoals(id: $id, first: 3) {
        edges { node { __typename ... on AtlassianGoal { ${unique(['id', ...fields]).join(' ')} } } }
      }
    }`,
    { id: workItemAri(cloudId, issue.id) },
  );
  return {
    errors: res.errors,
    data: nodes(res.data?.jiraWorkItemGoals).map((g) => {
      const status = g.state ?? g.status;
      return {
        issueKey: issue.key,
        name: String(g.name ?? g.displayName ?? 'Goal'),
        ...(typeof g.url === 'string' ? { url: g.url } : {}),
        ...(typeof status === 'string' ? { status } : {}),
      };
    }),
  };
}

/** Everything the graph knows about the change and the person to ask. Never throws. */
export async function enrichFromGraph(input: {
  originIssues: IssueFacts[];
  person?: PersonRef;
  cloudId?: string;
}): Promise<GraphEnrichment> {
  const errors: string[] = [];
  let answered = 0;
  const settle = async <T>(call: () => Promise<GraphResult<T[]>>): Promise<T[]> => {
    try {
      const res = await call();
      if (res.errors?.length) {
        errors.push(res.errors[0].message);
        return [];
      }
      answered++;
      return res.data ?? [];
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
      return [];
    }
  };

  const issues = input.cloudId ? input.originIssues.filter((i) => i.id).slice(0, 3) : [];
  const [teams, perIssue] = await Promise.all([
    input.person ? settle(() => teamsOf(input.person!.accountId)) : Promise.resolve([] as GraphTeam[]),
    Promise.all(
      issues.map(async (issue) => {
        const [pullRequests, deployments, goals] = await Promise.all([
          settle(() => pullRequestsOf(input.cloudId!, issue)),
          settle(() => deploymentsOf(input.cloudId!, issue)),
          settle(() => goalsOf(input.cloudId!, issue)),
        ]);
        return { pullRequests, deployments, goals };
      }),
    ),
  ]);

  const attempted = (input.person ? 1 : 0) + issues.length * 3;
  return {
    available: attempted === 0 || answered > 0,
    ...(attempted > 0 && answered === 0 ? { note: `Teamwork Graph unavailable: ${errors[0] ?? 'no response'}` } : {}),
    teams,
    pullRequests: perIssue.flatMap((p) => p.pullRequests),
    deployments: perIssue.flatMap((p) => p.deployments),
    goals: perIssue.flatMap((p) => p.goals),
  };
}

// ------------------------------------------------------------ commit lookup (optional)

/**
 * Commit SHA → Jira issue ids through a persisted Cypher query, when one is
 * registered (see scripts/register-twg-commit-query.sh). Full SHAs only.
 */
export async function lookupCommitIssueIds(shas: string[], queryKey: string): Promise<{ map: Record<string, string[]>; note?: string }> {
  const map: Record<string, string[]> = {};
  const full = shas.filter((s) => s.length === 40).slice(0, 10);
  let failure: string | undefined;
  await Promise.all(
    full.map(async (hash) => {
      const res = await graphQuery<{
        customQuery?: { edges?: { node?: { columns?: { key: string; value?: { id?: string; nodes?: { id?: string }[] } }[] } }[] } | null;
      }>(
        `query chesterton_commitWorkItems($queryKey: String!, $queryParams: CypherRequestParams) {
          customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 10) {
            edges { node { columns { key value {
              __typename
              ... on CypherQueryResultNode { id }
              ... on CypherQueryResultListNode { nodes { id } }
            } } } }
          }
        }`,
        { queryKey, queryParams: { hash } },
      ).catch((e: unknown) => ({ errors: [{ message: e instanceof Error ? e.message : String(e) }] }) as GraphResult<never>);
      if (res.errors?.length) {
        failure ??= res.errors[0].message;
        return;
      }
      const ids = new Set<string>();
      for (const edge of res.data?.customQuery?.edges ?? []) {
        for (const column of edge.node?.columns ?? []) {
          const values = [column.value?.id, ...(column.value?.nodes ?? []).map((n) => n.id)];
          for (const v of values) {
            const id = v ? issueIdFromAri(v) : undefined;
            if (id) ids.add(id);
          }
        }
      }
      if (ids.size) map[hash] = [...ids];
    }),
  );
  return { map, ...(failure ? { note: `Teamwork Graph commit lookup failed: ${failure}` } : {}) };
}

function unique(items: string[]): string[] {
  return [...new Set(items)];
}
