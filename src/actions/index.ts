import { runFenceCheck } from '../app/run';
import { saveRecord } from '../data/fences';
import { JiraClient } from '../data/jira';
import { plainDoc } from '../engine/adf';
import { parseCommits, parseIssueKeyList } from '../engine/parse';
import { renderMarkdown } from '../engine/report';
import type { FenceRecord } from '../engine/types';

/*
 * Rovo actions. The same three functions are the Rovo agent's tools and the
 * tools of the MCP server, so Claude Code, Cursor and Rovo all ask the same
 * question the same way. Every Jira read runs as the person asking.
 */

interface ActionContext {
  cloudId?: string;
  moduleKey?: string;
  jira?: { issueKey?: string; issueId?: string; projectKey?: string };
}

export interface ActionPayload {
  context?: ActionContext;
  [input: string]: unknown;
}

const MAX_INPUT = 20_000;

function text(value: unknown, max = MAX_INPUT): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim();
  return v ? v.slice(0, max) : undefined;
}

export const USAGE = [
  'Chesterton needs something to look up. Pass one of:',
  '- commits: `git blame --porcelain -L <start>,<end> -- <file>` output, or `git log --format="%H %s"` lines',
  '- filePath and/or symbol: the file or function you want to change',
  '- issueKeys: Jira work items that touched it',
  'Or ask from a Jira work item and Chesterton checks what that work item proposes.',
].join('\n');

function failure(action: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[chesterton] ${action} failed`, error);
  return `Chesterton couldn't finish the check: ${message}. Nothing was changed. Treat the code as UNKNOWN until someone who knows it confirms.`;
}

/** Action `why-does-this-exist`: why is this code here, and is it safe to remove? */
export async function whyExists(payload: ActionPayload): Promise<string> {
  try {
    const commits = parseCommits(text(payload.commits)).slice(0, 25);
    const issueKeys = parseIssueKeyList(payload.issueKeys).slice(0, 10);
    const filePath = text(payload.filePath, 500);
    const symbol = text(payload.symbol, 200);
    const question = text(payload.question, 4000);
    const contextIssue = payload.context?.jira?.issueKey;
    const hasSubject = commits.length > 0 || issueKeys.length > 0 || Boolean(filePath) || Boolean(symbol);
    if (!hasSubject && !question && !contextIssue) return USAGE;

    const { report, baseUrl } = await runFenceCheck(
      {
        commits,
        issueKeys,
        ...(filePath ? { filePath } : {}),
        ...(symbol ? { symbol } : {}),
        ...(question ? { question } : {}),
        ...(!hasSubject && contextIssue ? { originIssueKey: contextIssue } : {}),
      },
      { actor: 'user', ...(payload.context?.cloudId ? { cloudId: payload.context.cloudId } : {}) },
    );
    return renderMarkdown(report, baseUrl);
  } catch (error) {
    return failure('why-does-this-exist', error);
  }
}

/** Action `fence-report-for-issue`: is it safe to do what this work item proposes? */
export async function fenceReportForIssue(payload: ActionPayload): Promise<string> {
  try {
    const issueKey = parseIssueKeyList(payload.issueKey)[0] ?? payload.context?.jira?.issueKey;
    if (!issueKey) return 'Which work item? Pass issueKey (for example PAY-42), or ask from the work item itself.';
    const { report, baseUrl } = await runFenceCheck(
      { commits: [], issueKeys: [], originIssueKey: issueKey },
      { actor: 'user', ...(payload.context?.cloudId ? { cloudId: payload.context.cloudId } : {}) },
    );
    return renderMarkdown(report, baseUrl);
  } catch (error) {
    return failure('fence-report-for-issue', error);
  }
}

export function normalizeVerdict(value: unknown): FenceRecord['verdict'] | undefined {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!v) return undefined;
  if (/(safe|remov|can go|delete|obsolete)/.test(v)) return 'probably-safe';
  if (/(load|keep|stay|bearing|required|needed)/.test(v)) return 'load-bearing';
  return undefined;
}

/** Action `record-fence`: write down why something exists (or that it can go), for the next person. */
export async function recordFence(payload: ActionPayload): Promise<string> {
  try {
    const verdict = normalizeVerdict(payload.verdict);
    const rationale = text(payload.rationale, 2000);
    if (!verdict) return 'Say whether the code must stay ("load-bearing") or can go ("probably-safe").';
    if (!rationale || rationale.length < 10) return 'Add a rationale of at least a sentence, so the next person knows why.';

    const jira = new JiraClient('user');
    const requested = parseIssueKeyList(payload.issueKeys).slice(0, 5);
    const contextIssue = payload.context?.jira?.issueKey;
    const candidates = requested.length ? requested : contextIssue ? [contextIssue] : [];
    // Only tie the record to issues this person can actually see.
    const visible = (await Promise.all(candidates.map((k) => jira.getIssue(k, { withRemoteLinks: false }).catch(() => null))))
      .filter((i) => i !== null)
      .map((i) => i!.key);
    const filePath = text(payload.filePath, 500);
    const symbol = text(payload.symbol, 200);
    if (!visible.length && !filePath && !symbol) {
      return 'Tie the record to something: a work item you can see (issueKeys), a filePath, or a symbol.';
    }

    const me = await jira.myself();
    const record = await saveRecord({
      verdict,
      rationale,
      issueKeys: visible,
      ...(filePath ? { filePath } : {}),
      ...(symbol ? { symbol } : {}),
      commits: parseCommits(text(payload.commits)).map((c) => c.sha).slice(0, 10),
      recordedBy: me,
    });

    let commented = '';
    if (payload.commentOnIssue === true && visible[0]) {
      await jira.addComment(
        visible[0],
        plainDoc(`Chesterton fence record (${verdict === 'load-bearing' ? 'keep it' : 'it can go'}):\n${rationale}`),
      );
      commented = ` and commented on ${visible[0]}`;
    }
    const where = [visible.join(', '), filePath, symbol].filter(Boolean).join(' · ');
    return `Recorded${commented}. Chesterton will show this to the next person who asks about ${where}. (Record ${record.id})`;
  } catch (error) {
    return failure('record-fence', error);
  }
}
