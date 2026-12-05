import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  CodeBlock,
  Heading,
  Inline,
  Label,
  Link,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { DemoState } from '../demo/seed';
import type { FenceRecord, PersonRef } from '../engine/types';

interface Setup {
  appId: string;
  environment: string;
  mcpUrl: string;
  commitQueryConfigured: boolean;
  me?: PersonRef;
  jira?: { ok: boolean; message?: string };
  graph?: { ok: boolean; message?: string };
  siteUrl?: string;
  error?: string;
}

async function call<T extends { error?: string }>(fn: string, payload?: Record<string, unknown>): Promise<T> {
  try {
    return (await invoke<T>(fn, payload)) as T;
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) } as T;
  }
}

const browse = (siteUrl: string | undefined, key: string) => (siteUrl ? `${siteUrl.replace(/\/+$/, '')}/browse/${key}` : '');

function Check({ ok, title, detail }: { ok: boolean | undefined; title: string; detail?: string }) {
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={ok === undefined ? 'default' : ok ? 'success' : 'removed'}>
          {ok === undefined ? 'checking' : ok ? 'ok' : 'needs attention'}
        </Lozenge>
        <Text weight="medium">{title}</Text>
      </Inline>
      {detail ? (
        <Text size="small" color="color.text.subtle">
          {detail}
        </Text>
      ) : null}
    </Stack>
  );
}

function SetupTab({ setup }: { setup?: Setup }) {
  if (!setup) return <Spinner label="Checking setup" />;
  const environment = setup.environment ?? 'unknown';
  const production = environment === 'PRODUCTION';
  return (
    <Stack space="space.300">
      <Stack space="space.150">
        <Heading size="small">Status</Heading>
        <Check ok={setup.jira?.ok} title="Jira history" detail={setup.jira?.ok ? `Signed in as ${setup.me?.displayName}.` : setup.jira?.message} />
        <Check
          ok={setup.graph?.ok}
          title="Teamwork Graph"
          detail={
            setup.graph?.ok
              ? setup.graph.message
              : `${setup.graph?.message ?? 'Not reachable.'} An admin may need to approve the app's Teamwork Graph scopes. Chesterton still works from Jira history alone.`
          }
        />
        <Check
          ok={production}
          title={`Environment: ${environment.toLowerCase()}`}
          detail={production ? undefined : 'Agents and tools in a development deployment only work for app contributors. Share the production deployment with your team.'}
        />
        <Check
          ok={setup.commitQueryConfigured ? true : undefined}
          title="Commit lookups in the Teamwork Graph (optional)"
          detail={
            setup.commitQueryConfigured
              ? 'Commits without a Jira key in the message are looked up in the graph.'
              : 'Not set up. Commits are matched by the Jira keys in their messages, which is the usual convention. See the README to add graph lookups.'
          }
        />
      </Stack>

      <Stack space="space.150">
        <Heading size="small">Use Chesterton from a coding agent (MCP)</Heading>
        <Text>1. A site admin turns on the tools: Atlassian Administration → Apps → Sites → your site → Connected apps → Chesterton → Tools.</Text>
        <Text>2. Add the server to your agent. For Claude Code:</Text>
        <CodeBlock language="bash" text={`claude mcp add --transport http chesterton ${setup.mcpUrl}`} />
        <Text>
          3. Before your agent removes code, it runs git blame on the lines and calls why-does-this-exist. The demo repository below includes an AGENTS.md that tells it to.
        </Text>
      </Stack>

      <Stack space="space.150">
        <Heading size="small">Use Chesterton in Jira</Heading>
        <Text>Open any work item and pick Chesterton from the apps menu to see its fence report.</Text>
        <Text>Add the label fence-check to a work item and Chesterton replies with a comment. This works in Jira automation too.</Text>
        <Text>Ask the Chesterton agent in Rovo chat: "Is it safe to do what this work item proposes?"</Text>
      </Stack>
    </Stack>
  );
}

function DemoTab({ siteUrl }: { siteUrl?: string }) {
  const [demo, setDemo] = useState<DemoState | null | undefined>();
  const [projects, setProjects] = useState<{ key: string; name: string }[]>([]);
  const [projectKey, setProjectKey] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [message, setMessage] = useState<{ kind: 'success' | 'error' | 'warning'; text: string }>();

  useEffect(() => {
    void (async () => {
      const [d, p] = await Promise.all([
        call<{ demo?: DemoState | null; error?: string }>('getDemo'),
        call<{ projects?: { key: string; name: string }[]; error?: string }>('listProjects'),
      ]);
      setDemo(d.demo ?? null);
      setProjects(p.projects ?? []);
      if (d.error || p.error) setMessage({ kind: 'error', text: d.error ?? p.error ?? '' });
    })();
  }, []);

  if (demo === undefined) return <Spinner label="Loading" />;

  const seed = async () => {
    if (!projectKey) return;
    setBusy(true);
    setMessage(undefined);
    const res = await call<{ demo?: DemoState; error?: string }>('seedDemo', { projectKey });
    setBusy(false);
    if (res.error || !res.demo) {
      setMessage({ kind: 'error', text: res.error ?? 'Nothing came back.' });
      return;
    }
    setDemo(res.demo);
    setMessage({ kind: 'success', text: `Created ${res.demo.issues.length} work items in ${res.demo.projectKey}.` });
  };

  const finish = async () => {
    setBusy(true);
    setMessage(undefined);
    const res = await call<{ demo?: DemoState; error?: string }>('finishDemo');
    setBusy(false);
    if (res.error || !res.demo) {
      setMessage({ kind: 'error', text: res.error ?? 'Nothing came back.' });
      return;
    }
    setDemo(res.demo);
    setMessage(
      res.demo.warnings.length
        ? { kind: 'warning', text: 'Some work items still could not be moved to done.' }
        : { kind: 'success', text: 'All demo work items are where the story needs them.' },
    );
  };

  const remove = async () => {
    setBusy(true);
    const res = await call<{ deleted?: string[]; failed?: string[]; error?: string }>('removeDemo');
    setBusy(false);
    setConfirmRemove(false);
    if (res.error) {
      setMessage({ kind: 'error', text: res.error });
      return;
    }
    if (res.failed?.length) {
      setMessage({ kind: 'warning', text: `Deleted ${res.deleted?.length ?? 0}. Couldn't delete ${res.failed.join(', ')}; delete them by hand.` });
      return;
    }
    setDemo(null);
    setMessage({ kind: 'success', text: `Deleted ${res.deleted?.length ?? 0} demo work items.` });
  };

  const options = projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));

  return (
    <Stack space="space.300">
      {message ? (
        <SectionMessage appearance={message.kind}>
          <Text>{message.text}</Text>
        </SectionMessage>
      ) : null}

      {!demo ? (
        <Stack space="space.150">
          <Heading size="small">Load the demo story</Heading>
          <Text>
            Creates nine work items labelled chesterton-demo. A payments team added a guard after an incident. Someone removed it as unused and the incident came back. Separately, a stopgap waited for a platform service that has now shipped.
          </Text>
          <Text>Then open the two "Try it" work items: Chesterton should stop one cleanup and clear the other.</Text>
          <Label labelFor="chesterton-project">Project</Label>
          <Select
            inputId="chesterton-project"
            options={options}
            placeholder="Pick a project"
            onChange={(option: { value: string } | null) => setProjectKey(option?.value)}
          />
          <Box>
            <LoadingButton appearance="primary" isLoading={busy} isDisabled={!projectKey} onClick={() => void seed()}>
              Load demo story
            </LoadingButton>
          </Box>
        </Stack>
      ) : (
        <Stack space="space.200">
          <Heading size="small">Demo story in {demo.projectKey}</Heading>
          {demo.issues.map((issue) => (
            <Inline key={issue.key} space="space.100" alignBlock="center" shouldWrap>
              {browse(siteUrl, issue.key) ? (
                <Link href={browse(siteUrl, issue.key)} openNewTab>
                  {issue.key}
                </Link>
              ) : (
                <Text>{issue.key}</Text>
              )}
              <Lozenge appearance={issue.role.startsWith('Try it') ? 'new' : 'default'}>{issue.role}</Lozenge>
              <Text>{issue.summary}</Text>
            </Inline>
          ))}
          {demo.warnings.length ? (
            <SectionMessage appearance="warning" title="Created with warnings">
              {demo.warnings.map((w) => (
                <Text key={w}>{w}</Text>
              ))}
              {demo.warnings.some((w) => w.includes('to done')) ? (
                <Box>
                  <LoadingButton isLoading={busy} onClick={() => void finish()}>
                    Try again
                  </LoadingButton>
                </Box>
              ) : null}
            </SectionMessage>
          ) : null}

          <Heading size="small">Demo repository for coding agents</Heading>
          <Text>
            Save this as chesterton-demo.sh and run bash chesterton-demo.sh. It builds a small git repository whose commits point at the work items above. Open it in Claude Code with the Chesterton MCP server connected and ask it to remove dead code.
          </Text>
          <CodeBlock language="bash" text={demo.script} />

          {confirmRemove ? (
            <SectionMessage appearance="warning" title={`Delete the ${demo.issues.length} demo work items?`}>
              <Text>This deletes only the work items listed above. Deleted work items can't be restored.</Text>
              <ButtonGroup label="Confirm removal">
                <LoadingButton appearance="danger" isLoading={busy} onClick={() => void remove()}>
                  Delete demo work items
                </LoadingButton>
                <Button appearance="subtle" onClick={() => setConfirmRemove(false)}>
                  Cancel
                </Button>
              </ButtonGroup>
            </SectionMessage>
          ) : (
            <Box>
              <Button appearance="warning" onClick={() => setConfirmRemove(true)}>
                Remove demo work items
              </Button>
            </Box>
          )}
        </Stack>
      )}
    </Stack>
  );
}

function FencesTab() {
  const [records, setRecords] = useState<FenceRecord[] | undefined>();
  const [error, setError] = useState<string>();

  const load = async () => {
    const res = await call<{ records?: FenceRecord[]; error?: string }>('listFences');
    setRecords(res.records ?? []);
    setError(res.error);
  };

  useEffect(() => {
    void load();
  }, []);

  if (!records) return <Spinner label="Loading" />;

  const remove = async (id: string) => {
    await call<{ deleted?: boolean; error?: string }>('deleteFence', { id });
    void load();
  };

  return (
    <Stack space="space.200">
      <Text>What people have confirmed about why code exists. Chesterton weighs a recorded rationale above everything else it finds.</Text>
      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
      {!records.length ? (
        <Text color="color.text.subtle">Nothing recorded yet. Use "Record why" in the issue panel, or ask the Rovo agent to record what you learned.</Text>
      ) : (
        records.map((r) => (
          <Stack key={r.id} space="space.050">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance={r.verdict === 'load-bearing' ? 'removed' : 'success'}>{r.verdict === 'load-bearing' ? 'keep' : 'can go'}</Lozenge>
              <Text weight="medium">{[r.issueKeys.join(', '), r.filePath, r.symbol].filter(Boolean).join(' · ') || 'Unattached'}</Text>
              <Text size="small" color="color.text.subtle">
                {r.recordedBy?.displayName ?? 'Someone'}, {r.recordedAt.slice(0, 10)}
              </Text>
              <Button appearance="subtle" spacing="compact" onClick={() => void remove(r.id)}>
                Delete
              </Button>
            </Inline>
            <Text>{r.rationale}</Text>
          </Stack>
        ))
      )}
    </Stack>
  );
}

function App() {
  const [setup, setSetup] = useState<Setup>();
  useEffect(() => {
    void call<Setup>('getSetup').then(setSetup);
  }, []);

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="large">Chesterton</Heading>
        <Text>Don't take a fence down until you know why it was put up. Chesterton finds why code exists, from Jira history and the Teamwork Graph, before people or AI agents remove it.</Text>
      </Stack>
      <Tabs id="chesterton-admin-tabs">
        <TabList>
          <Tab>Setup</Tab>
          <Tab>Demo</Tab>
          <Tab>Recorded rationale</Tab>
        </TabList>
        <TabPanel>
          <Box padding="space.200">
            <SetupTab setup={setup} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box padding="space.200">
            <DemoTab siteUrl={setup?.siteUrl} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box padding="space.200">
            <FencesTab />
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
