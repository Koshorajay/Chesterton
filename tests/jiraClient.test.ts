import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Call {
  url: string;
  method: string;
  body?: string;
}

const calls: Call[] = [];
let respond: (call: Call) => { status: number; body?: unknown };

vi.mock('@forge/api', () => {
  const requestJira = async (url: string, init: { method: string; body?: string }) => {
    const call = { url: String(url), method: init.method, body: init.body };
    calls.push(call);
    const r = respond(call);
    const text = r.body === undefined ? '' : JSON.stringify(r.body);
    return { status: r.status, ok: r.status >= 200 && r.status < 300, text: async () => text, json: async () => r.body };
  };
  const client = { requestJira };
  return {
    default: { asUser: () => client, asApp: () => client },
    route: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ''), ''),
  };
});

const { JiraClient, JiraError, isTransient } = await import('../src/data/jira');

beforeEach(() => {
  calls.length = 0;
});

const status = (category: string) => ({ fields: { status: { statusCategory: { key: category } } } });
const DONE_TRANSITION = { transitions: [{ id: '31', name: 'Done', to: { statusCategory: { key: 'done' } } }] };

describe('JiraClient retries', () => {
  it('repeats a read after a transient failure', async () => {
    let n = 0;
    respond = () => (++n === 1 ? { status: 503 } : { status: 200, body: { baseUrl: 'https://acme.atlassian.net/' } });
    expect(await new JiraClient('user').baseUrl()).toBe('https://acme.atlassian.net');
    expect(calls).toHaveLength(2);
  });

  it('never repeats a write on its own', async () => {
    respond = () => ({ status: 500, body: { errorMessages: ['Caught PSQLException'] } });
    await expect(new JiraClient('user').createIssue({ summary: 'x' })).rejects.toMatchObject({ status: 500 });
    expect(calls).toHaveLength(1);
  });

  it('does not retry client errors', async () => {
    respond = () => ({ status: 404 });
    expect(await new JiraClient('user').getIssue('PAY-404', { withRemoteLinks: false })).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('knows which statuses are worth retrying', () => {
    expect([429, 500, 502, 503, 504].every(isTransient)).toBe(true);
    expect([400, 401, 403, 404, 409].some(isTransient)).toBe(false);
  });
});

describe('transitionToDone', () => {
  it('does nothing when the issue is already done', async () => {
    respond = () => ({ status: 200, body: status('done') });
    expect(await new JiraClient('user').transitionToDone('PAY-2')).toBe(true);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('after a lock error, checks whether the move happened instead of repeating it', async () => {
    let moved = false;
    respond = (call) => {
      if (call.method === 'POST') {
        moved = true; // Jira applied the transition but still answered 500.
        return { status: 500, body: { errorMessages: ['Caught PSQLException for select CLUSTER_LOCK_STATUS'] } };
      }
      if (call.url.includes('/transitions')) return { status: 200, body: DONE_TRANSITION };
      return { status: 200, body: status(moved ? 'done' : 'new') };
    };
    expect(await new JiraClient('user').transitionToDone('PAY-6')).toBe(true);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('tries the transition again when the first attempt really failed', async () => {
    let posts = 0;
    respond = (call) => {
      if (call.method === 'POST') return ++posts === 1 ? { status: 500 } : { status: 204 };
      if (call.url.includes('/transitions')) return { status: 200, body: DONE_TRANSITION };
      return { status: 200, body: status('new') };
    };
    expect(await new JiraClient('user').transitionToDone('PAY-6')).toBe(true);
    expect(posts).toBe(2);
  });

  it('adds a resolution when the workflow asks for one', async () => {
    const bodies: string[] = [];
    respond = (call) => {
      if (call.method === 'POST') {
        bodies.push(call.body ?? '');
        return bodies.length === 1 ? { status: 400 } : { status: 204 };
      }
      if (call.url.includes('/transitions')) return { status: 200, body: DONE_TRANSITION };
      return { status: 200, body: status('new') };
    };
    expect(await new JiraClient('user').transitionToDone('PAY-3')).toBe(true);
    expect(JSON.parse(bodies[1])).toEqual({ transition: { id: '31' }, fields: { resolution: { name: 'Done' } } });
  });

  it('reports a workflow with no done status', async () => {
    respond = (call) =>
      call.url.includes('/transitions') ? { status: 200, body: { transitions: [] } } : { status: 200, body: status('new') };
    expect(await new JiraClient('user').transitionToDone('PAY-9')).toBe(false);
  });

  it('gives up after repeated failures with a clear error', async () => {
    respond = (call) => (call.method === 'POST' ? { status: 500 } : call.url.includes('/transitions') ? { status: 200, body: DONE_TRANSITION } : { status: 200, body: status('new') });
    await expect(new JiraClient('user').transitionToDone('PAY-7', 2)).rejects.toBeInstanceOf(JiraError);
  });
});
