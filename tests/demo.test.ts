import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildDemoRepoScript, DEMO_REPO_TARGETS } from '../src/demo/repoScript';
import { DEMO_ISSUES, DEMO_LINKS, fillPlaceholders, placeholdersIn } from '../src/demo/scenario';
import { investigate } from '../src/engine/investigate';
import { parseCommits } from '../src/engine/parse';
import { demoKeys, fakeSource } from './fixtures/scenarioSource';

const keys = demoKeys();

describe('demo scenario', () => {
  it('has unique ids, and every description only names issues created before it', () => {
    const ids = DEMO_ISSUES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    DEMO_ISSUES.forEach((spec, i) => {
      const earlier = new Set(ids.slice(0, i));
      for (const ref of [...placeholdersIn(spec.summary), ...placeholdersIn(spec.description)]) {
        expect(earlier.has(ref as never), `${spec.id} names ${ref} before it exists`).toBe(true);
      }
    });
  });

  it('links only issues that exist', () => {
    const ids = new Set(DEMO_ISSUES.map((s) => s.id));
    for (const l of DEMO_LINKS) {
      expect(ids.has(l.from)).toBe(true);
      expect(ids.has(l.to)).toBe(true);
    }
  });

  it('fills placeholders with keys and leaves unknown ones alone', () => {
    expect(fillPlaceholders('See {{incident}} and {{nope}}', { incident: 'PAY-1' })).toBe('See PAY-1 and {{nope}}');
  });
});

describe('demo repository script', () => {
  it('refuses values that are not issue keys', () => {
    expect(() => buildDemoRepoScript({ ...keys, origin: 'PAY-2"; rm -rf ~; "' })).toThrow(/Not an issue key/);
  });

  const hasGit = (() => {
    try {
      execFileSync('git', ['--version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();

  const workdir = mkdtempSync(join(tmpdir(), 'chesterton-demo-'));
  afterAll(() => rmSync(workdir, { recursive: true, force: true }));

  it.skipIf(!hasGit)('builds a repository whose blame leads Chesterton to the right verdicts', async () => {
    const scriptPath = join(workdir, 'chesterton-demo.sh');
    writeFileSync(scriptPath, buildDemoRepoScript(keys));
    execFileSync('bash', [scriptPath, 'repo'], { cwd: workdir, stdio: 'pipe' });
    const repo = join(workdir, 'repo');

    const subjects = execFileSync('git', ['log', '--format=%s'], { cwd: repo, encoding: 'utf8' });
    expect(subjects).toContain(`${keys.origin} Add idempotency guard to handlePaymentEvent`);

    const blame = (target: { file: string; start: number; end: number }) =>
      execFileSync('git', ['blame', '--porcelain', '-L', `${target.start},${target.end}`, '--', target.file], {
        cwd: repo,
        encoding: 'utf8',
      });

    // The guard: blame lands on the revert, which names the removal and the original fix.
    const guardBlame = blame(DEMO_REPO_TARGETS.guard);
    expect(guardBlame).toContain('if (await seenEvents.has(event.id)) return;');
    const guardCommits = parseCommits(guardBlame);
    expect(guardCommits).toHaveLength(1);
    expect(guardCommits[0].subject).toBe(
      `${keys.regression} Revert ${keys.cleanup}: restore the idempotency guard from ${keys.origin}`,
    );
    const guard = await investigate({ commits: guardCommits, issueKeys: [], filePath: DEMO_REPO_TARGETS.guard.file }, fakeSource());
    expect(guard.verdict).toBe('load-bearing');

    // The stopgap: blame lands on the workaround, whose condition has shipped.
    const stopgapBlame = blame(DEMO_REPO_TARGETS.stopgap);
    expect(stopgapBlame).toContain("return 'eu-west-1';");
    const stopgap = await investigate({ commits: parseCommits(stopgapBlame), issueKeys: [], filePath: DEMO_REPO_TARGETS.stopgap.file }, fakeSource());
    expect(stopgap.verdict).toBe('probably-safe');
  });
});
