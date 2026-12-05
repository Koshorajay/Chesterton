import { runFenceCheck } from '../app/run';
import { JiraClient } from '../data/jira';
import { renderAdf } from '../engine/report';

/**
 * Add the label `fence-check` to a work item and Chesterton replies with a
 * fence report as a comment, then swaps the label for `fence-checked`.
 * Works on any site, with or without Rovo, so it also suits Jira automation.
 */
export const FENCE_CHECK_LABEL = 'fence-check';
export const FENCE_CHECKED_LABEL = 'fence-checked';

/* eslint-disable @typescript-eslint/no-explicit-any -- Forge event payloads are read defensively. */

export async function onIssueUpdated(event: any): Promise<void> {
  const idOrKey: string | undefined = event?.issue?.key ?? event?.issue?.id;
  if (!idOrKey) return;
  const jira = new JiraClient('app');

  if (event?.changelog) {
    if (!labelWasAdded(event.changelog, FENCE_CHECK_LABEL)) return;
  } else {
    const labels = await jira.getLabels(idOrKey).catch(() => [] as string[]);
    if (!labels.includes(FENCE_CHECK_LABEL)) return;
  }

  try {
    const key = event?.issue?.key ?? (await jira.getIssue(idOrKey, { withRemoteLinks: false }))?.key;
    if (!key) return;
    const { report, baseUrl } = await runFenceCheck({ commits: [], issueKeys: [], originIssueKey: key }, { actor: 'app' });
    // A comment is visible to everyone who can see this issue, so restricted history stays out of it.
    await jira.addComment(key, renderAdf(report, { baseUrl, omitRestricted: true }));
    await jira.updateLabels(key, [FENCE_CHECKED_LABEL], [FENCE_CHECK_LABEL]);
  } catch (error) {
    console.error('[chesterton] fence-check trigger failed', error);
  }
}

/** True when this update added the label. Reads both Forge (`from`/`to`) and webhook (`fromString`/`toString`) styles. */
export function labelWasAdded(changelog: any, label: string): boolean {
  const items: any[] = Array.isArray(changelog?.items) ? changelog.items : [];
  return items.some((item) => {
    const field = String(item?.field ?? item?.fieldId ?? '').toLowerCase();
    if (field !== 'labels') return false;
    const before = labelTokens(item, 'from');
    const after = labelTokens(item, 'to');
    return after.includes(label) && !before.includes(label);
  });
}

function labelTokens(item: any, side: 'from' | 'to'): string[] {
  // Every object has a toString method, so check for an own string value, not just presence.
  const display = item?.[`${side}String`];
  const raw = typeof display === 'string' ? display : item?.[side];
  return typeof raw === 'string' ? raw.split(/\s+/).filter(Boolean) : [];
}
