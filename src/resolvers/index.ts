import { getAppContext } from '@forge/api';
import Resolver from '@forge/resolver';
import { runFenceCheck } from '../app/run';
import { toView } from '../app/view';
import { deleteRecord, listRecords, nameRecords, saveRecord } from '../data/fences';
import { JiraClient } from '../data/jira';
import { teamsOf, type GraphResult } from '../data/twg';
import { finishDemo, getDemoState, removeDemo, seedDemo } from '../demo/seed';
import { plainDoc } from '../engine/adf';
import { parseIssueKeyList } from '../engine/parse';
import { renderAdf } from '../engine/report';
import type { GraphTeam } from '../engine/types';

/** The admin page and the "Get started" page share the admin UI. */
export const ADMIN_MODULE_KEYS = new Set(['chesterton-admin', 'chesterton-get-started']);

/* eslint-disable @typescript-eslint/no-explicit-any -- resolver requests carry loosely typed context. */

const resolver = new Resolver();

function issueKeyOf(context: any): string | undefined {
  const key = context?.extension?.issue?.key;
  return typeof key === 'string' ? key : undefined;
}

function requireAdmin(context: any): void {
  if (!ADMIN_MODULE_KEYS.has(context?.moduleKey)) throw new Error('This action is only available on the Chesterton admin page.');
}

const errorOf = (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) });

resolver.define('getIssueReport', async ({ context }) => {
  const issueKey = issueKeyOf(context);
  if (!issueKey) return { error: 'Open Chesterton from a Jira work item.' };
  try {
    const { report } = await runFenceCheck(
      { commits: [], issueKeys: [], originIssueKey: issueKey },
      { actor: 'user', cloudId: context.cloudId },
    );
    return { report: toView(report), issueKey };
  } catch (e) {
    console.error('[chesterton] getIssueReport failed', e);
    return errorOf(e);
  }
});

resolver.define('postReport', async ({ context }) => {
  const issueKey = issueKeyOf(context);
  if (!issueKey) return { error: 'Open Chesterton from a Jira work item.' };
  try {
    const { report, baseUrl } = await runFenceCheck(
      { commits: [], issueKeys: [], originIssueKey: issueKey },
      { actor: 'user', cloudId: context.cloudId },
    );
    // Posted as the Chesterton app. Everyone who can see the issue can read it, so restricted history is left out.
    await new JiraClient('app').addComment(issueKey, renderAdf(report, { baseUrl, omitRestricted: true }));
    return { ok: true };
  } catch (e) {
    console.error('[chesterton] postReport failed', e);
    return errorOf(e);
  }
});

resolver.define('recordFence', async ({ payload, context }) => {
  const issueKey = issueKeyOf(context);
  if (!issueKey) return { error: 'Open Chesterton from a Jira work item.' };
  const verdict = payload?.verdict === 'probably-safe' ? 'probably-safe' : 'load-bearing';
  const rationale = typeof payload?.rationale === 'string' ? payload.rationale.trim().slice(0, 2000) : '';
  if (rationale.length < 10) return { error: 'Write at least a sentence, so the next person knows why.' };
  try {
    const jira = new JiraClient('user');
    const extraKeys = parseIssueKeyList(Array.isArray(payload?.issueKeys) ? payload.issueKeys.join(' ') : '').slice(0, 4);
    const candidates = [issueKey, ...extraKeys.filter((k) => k !== issueKey)];
    const visible = (await Promise.all(candidates.map((k) => jira.getIssue(k, { withRemoteLinks: false }).catch(() => null))))
      .filter((i) => i !== null)
      .map((i) => i!.key);
    const filePath = typeof payload?.filePath === 'string' ? payload.filePath.slice(0, 500) : undefined;
    const symbol = typeof payload?.symbol === 'string' ? payload.symbol.slice(0, 200) : undefined;
    const me = await jira.myself();
    const record = await saveRecord({
      verdict,
      rationale,
      issueKeys: visible,
      ...(filePath ? { filePath } : {}),
      ...(symbol ? { symbol } : {}),
      commits: [],
      recordedBy: me,
    });
    await jira.addComment(
      issueKey,
      plainDoc(`Chesterton fence record (${verdict === 'load-bearing' ? 'keep it' : 'it can go'}):\n${rationale}`),
    );
    return { record };
  } catch (e) {
    console.error('[chesterton] recordFence failed', e);
    return errorOf(e);
  }
});

resolver.define('getSetup', async ({ context }) => {
  const app = getAppContext();
  const appId = app.appAri.appId;
  const jira = new JiraClient('user');
  const result: Record<string, unknown> = {
    appId,
    environment: app.environmentType,
    mcpUrl: `https://mcp.atlassian.com/forge/${appId}`,
    commitQueryConfigured: Boolean(process.env.TWG_COMMIT_QUERY_KEY?.trim()),
  };
  try {
    const me = await jira.myself();
    result.me = me;
    result.jira = { ok: true };
    const teams: GraphResult<GraphTeam[]> = await teamsOf(me.accountId).catch((e: unknown) => ({
      errors: [{ message: e instanceof Error ? e.message : String(e) }],
    }));
    result.graph = teams.errors?.length
      ? { ok: false, message: teams.errors[0].message }
      : { ok: true, message: `Connected. You're on ${teams.data?.length ?? 0} team(s) in the graph.` };
  } catch (e) {
    result.jira = { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  result.siteUrl = context?.siteUrl;
  return result;
});

resolver.define('listProjects', async ({ context }) => {
  try {
    requireAdmin(context);
    return { projects: await new JiraClient('user').listProjects() };
  } catch (e) {
    return errorOf(e);
  }
});

resolver.define('getDemo', async ({ context }) => {
  try {
    requireAdmin(context);
    return { demo: (await getDemoState()) ?? null };
  } catch (e) {
    return errorOf(e);
  }
});

resolver.define('seedDemo', async ({ payload, context }) => {
  try {
    requireAdmin(context);
    const projectKey = String(payload?.projectKey ?? '');
    if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(projectKey)) return { error: 'Pick a project first.' };
    if (await getDemoState()) return { error: 'A demo is already loaded. Remove it first.' };
    return { demo: await seedDemo(projectKey) };
  } catch (e) {
    console.error('[chesterton] seedDemo failed', e);
    return errorOf(e);
  }
});

resolver.define('finishDemo', async ({ context }) => {
  try {
    requireAdmin(context);
    const demo = await finishDemo();
    return demo ? { demo } : { error: 'No demo is loaded.' };
  } catch (e) {
    console.error('[chesterton] finishDemo failed', e);
    return errorOf(e);
  }
});

resolver.define('removeDemo', async ({ context }) => {
  try {
    requireAdmin(context);
    return await removeDemo();
  } catch (e) {
    return errorOf(e);
  }
});

resolver.define('listFences', async ({ context }) => {
  try {
    requireAdmin(context);
    const jira = new JiraClient('user');
    return { records: await nameRecords(await listRecords(), (id) => jira.getUser(id)) };
  } catch (e) {
    return errorOf(e);
  }
});

resolver.define('deleteFence', async ({ payload, context }) => {
  try {
    requireAdmin(context);
    return { deleted: await deleteRecord(String(payload?.id ?? '')) };
  } catch (e) {
    return errorOf(e);
  }
});

export const handler = resolver.getDefinitions();
