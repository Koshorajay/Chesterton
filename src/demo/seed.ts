import { kvs } from '@forge/kvs';
import { JiraClient } from '../data/jira';
import { plainDoc } from '../engine/adf';
import { buildDemoRepoScript } from './repoScript';
import { DEMO_ISSUES, DEMO_LABEL, DEMO_LINKS, fillPlaceholders, type DemoId, type DemoLinkKind } from './scenario';

const STATE_KEY = 'demo:state';

export interface DemoIssueState {
  id: DemoId;
  key: string;
  role: string;
  summary: string;
}

export interface DemoState {
  projectKey: string;
  issues: DemoIssueState[];
  keys: Record<DemoId, string>;
  script: string;
  warnings: string[];
  createdAt: string;
  createdBy: string;
}

type IssueType = { id: string; name: string; subtask: boolean; hierarchyLevel?: number };

export function pickIssueType(types: IssueType[], wanted: 'Bug' | 'Task'): IssueType | undefined {
  const standard = types.filter((t) => !t.subtask && (t.hierarchyLevel === undefined || t.hierarchyLevel === 0));
  const byName = (name: string) => standard.find((t) => t.name.toLowerCase() === name.toLowerCase());
  return byName(wanted) ?? byName('Task') ?? byName('Story') ?? standard[0];
}

export function pickLinkType(kind: DemoLinkKind, types: { name: string; inward: string; outward: string }[]): string | undefined {
  const relates = types.find((t) => /^relates$/i.test(t.name) || /^relates to$/i.test(t.outward))?.name ?? types[0]?.name;
  if (kind === 'causes') return types.find((t) => /^causes$/i.test(t.outward))?.name ?? relates;
  if (kind === 'blocks') return types.find((t) => /^blocks$/i.test(t.outward))?.name ?? relates;
  return relates;
}

/**
 * Creates the demo story in a project, as the person who clicked the button.
 * Issues are created in order so each description can name earlier ones.
 */
export async function seedDemo(projectKey: string): Promise<DemoState> {
  const jira = new JiraClient('user');
  const [project, linkTypes, me] = await Promise.all([jira.getProject(projectKey), jira.getLinkTypes(), jira.myself()]);
  const warnings: string[] = [];
  const keys = {} as Record<DemoId, string>;
  const issues: DemoIssueState[] = [];

  for (const spec of DEMO_ISSUES) {
    const type = pickIssueType(project.issueTypes, spec.issueType);
    if (!type) throw new Error(`Project ${projectKey} has no issue type Chesterton can use.`);
    const summary = fillPlaceholders(spec.summary, keys);
    const fields: Record<string, unknown> = {
      project: { key: project.key },
      issuetype: { id: type.id },
      summary,
      description: plainDoc(fillPlaceholders(spec.description, keys)),
      labels: [DEMO_LABEL, ...spec.labels],
    };
    let created: { key: string };
    try {
      created = await jira.createIssue(spec.assignToMe ? { ...fields, assignee: { accountId: me.accountId } } : fields);
    } catch (error) {
      if (!spec.assignToMe) throw error;
      created = await jira.createIssue(fields);
      warnings.push(`Couldn't assign ${spec.id} to you, so "who to ask" may be empty for it.`);
    }
    keys[spec.id] = created.key;
    issues.push({ id: spec.id, key: created.key, role: spec.role, summary });
  }

  await Promise.all(
    DEMO_LINKS.map(async (link) => {
      const typeName = pickLinkType(link.kind, linkTypes);
      if (!typeName) {
        warnings.push('This site has no issue link types, so the demo issues are not linked.');
        return;
      }
      try {
        await jira.linkIssues(typeName, keys[link.from], keys[link.to]);
      } catch (error) {
        warnings.push(`Couldn't link ${keys[link.from]} to ${keys[link.to]}: ${(error as Error).message}`);
      }
    }),
  );

  warnings.push(...(await moveDemoIssuesToDone(jira, keys)));

  const state: DemoState = {
    projectKey: project.key,
    issues,
    keys,
    script: buildDemoRepoScript(keys),
    warnings: [...new Set(warnings)],
    createdAt: new Date().toISOString(),
    createdBy: me.accountId,
  };
  await kvs.set(STATE_KEY, state);
  return state;
}

/**
 * Moves the finished parts of the story to done, one at a time. Moving them
 * all at once made a brand-new Jira project fail with lock errors.
 * Returns warnings for any that couldn't be moved.
 */
export async function moveDemoIssuesToDone(jira: JiraClient, keys: Record<DemoId, string>): Promise<string[]> {
  const warnings: string[] = [];
  for (const spec of DEMO_ISSUES.filter((s) => s.done)) {
    const key = keys[spec.id];
    try {
      if (!(await jira.transitionToDone(key))) {
        warnings.push(`${key} has no path to a done status, so Chesterton reads it as still open.`);
      }
    } catch (error) {
      warnings.push(`Couldn't move ${key} to done: ${shorten((error as Error).message)}`);
    }
  }
  return warnings;
}

/** Tries again to finish a demo whose work items didn't all reach done. */
export async function finishDemo(): Promise<DemoState | undefined> {
  const state = await getDemoState();
  if (!state) return undefined;
  const warnings = await moveDemoIssuesToDone(new JiraClient('user'), state.keys);
  const updated: DemoState = {
    ...state,
    warnings: [...state.warnings.filter((w) => !w.includes('to done') && !w.includes('done status')), ...warnings],
  };
  await kvs.set(STATE_KEY, updated);
  return updated;
}

function shorten(message: string, max = 160): string {
  return message.length <= max ? message : `${message.slice(0, max - 1)}…`;
}

export async function getDemoState(): Promise<DemoState | undefined> {
  return kvs.get<DemoState>(STATE_KEY);
}

/** Deletes the issues the demo created, and nothing else. */
export async function removeDemo(): Promise<{ deleted: string[]; failed: string[] }> {
  const state = await getDemoState();
  if (!state) return { deleted: [], failed: [] };
  const jira = new JiraClient('user');
  const deleted: string[] = [];
  const failed: string[] = [];
  for (const issue of [...state.issues].reverse()) {
    try {
      await jira.deleteIssue(issue.key);
      deleted.push(issue.key);
    } catch {
      failed.push(issue.key);
    }
  }
  if (!failed.length) await kvs.delete(STATE_KEY);
  return { deleted, failed };
}
