import { findRecords, nameRecords } from '../data/fences';
import { JiraClient, type Actor } from '../data/jira';
import { enrichFromGraph, lookupCommitIssueIds } from '../data/twg';
import { investigate, type DataSource } from '../engine/investigate';
import type { FenceQuery, FenceReport } from '../engine/types';

export interface RunOptions {
  actor: Actor;
  /** Needed for Teamwork Graph work item ARIs. */
  cloudId?: string;
}

/**
 * The production DataSource: Jira REST for history, Forge storage for
 * recorded rationale, and the Teamwork Graph when a user is present.
 */
export function createDataSource(jira: JiraClient, options: RunOptions): DataSource {
  const withGraph = options.actor === 'user';
  const commitQueryKey = process.env.TWG_COMMIT_QUERY_KEY?.trim();

  return {
    listProjectKeys: () => jira.listProjectKeys(),
    getIssue: (key, opts) => jira.getIssue(key, opts),
    searchIssues: (terms, opts) => jira.searchIssues(terms, opts),
    getRecords: async (q) => nameRecords(await findRecords(q), (id) => jira.getUser(id)),
    ...(withGraph && commitQueryKey
      ? {
          lookupCommits: async (shas: string[]) => {
            const { map: ids, note } = await lookupCommitIssueIds(shas, commitQueryKey);
            const map: Record<string, string[]> = {};
            for (const [sha, issueIds] of Object.entries(ids)) {
              const issues = await Promise.all(issueIds.map((id) => jira.getIssue(id, { withRemoteLinks: false })));
              map[sha] = issues.filter((i) => i !== null).map((i) => i!.key);
            }
            return { map, ...(note ? { note } : {}) };
          },
        }
      : {}),
    ...(withGraph
      ? { enrich: (input) => enrichFromGraph({ ...input, ...(options.cloudId ? { cloudId: options.cloudId } : {}) }) }
      : {}),
  };
}

export async function runFenceCheck(query: FenceQuery, options: RunOptions): Promise<{ report: FenceReport; baseUrl: string }> {
  const jira = new JiraClient(options.actor);
  const [report, baseUrl] = await Promise.all([
    investigate(query, createDataSource(jira, options)),
    jira.baseUrl().catch(() => ''),
  ]);
  if (options.actor === 'app') {
    report.gaps = report.gaps.filter((g) => g !== 'Teamwork Graph not queried.');
    report.gaps.push('Teamwork Graph details appear when a person runs the check (open the Chesterton panel or ask the Rovo agent).');
  }
  return { report, baseUrl };
}
