import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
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
  Text,
  TextArea,
  User,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { ReportView } from '../app/view';
import { EvidenceRow, LinkedText, sortEvidence, VERDICT_UI } from './shared';

type LoadResult = { report?: ReportView; issueKey?: string; error?: string };
type RecordVerdict = 'load-bearing' | 'probably-safe';

/** Keeps the keep/remove tag at its full width next to long reasons. */
const TAG_BOX = xcss({ minWidth: 'max-content' });

const VERDICT_OPTIONS = [
  { label: 'It has to stay (load-bearing)', value: 'load-bearing' },
  { label: 'It can go (probably safe)', value: 'probably-safe' },
];

async function call<T extends { error?: string }>(fn: string, payload?: Record<string, unknown>): Promise<T> {
  try {
    return (await invoke<T>(fn, payload)) as T;
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) } as T;
  }
}

function App() {
  const [result, setResult] = useState<LoadResult | undefined>();
  const [posting, setPosting] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | undefined>();
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const [recordVerdict, setRecordVerdict] = useState<RecordVerdict>('load-bearing');
  const [rationale, setRationale] = useState('');

  const load = async () => {
    setResult(undefined);
    try {
      setResult(await call<LoadResult>('getIssueReport'));
    } catch (e) {
      setResult({ error: e instanceof Error ? e.message : String(e) });
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (!result) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="medium" label="Checking the fence" />
        <Text>Reading the history behind this work item…</Text>
      </Inline>
    );
  }
  if (result.error || !result.report) {
    return (
      <SectionMessage appearance="error" title="Chesterton couldn't finish the check">
        <Text>{result.error ?? 'No report came back.'}</Text>
        <Button onClick={() => void load()}>Try again</Button>
      </SectionMessage>
    );
  }

  const report = result.report;
  const ui = VERDICT_UI[report.verdict];
  const urls = Object.fromEntries(report.evidence.filter((e) => e.url).map((e) => [e.key, e.url]));
  const evidence = sortEvidence(report.evidence.filter((e) => e.roles.length)).slice(0, 8);
  const related = report.evidence.filter((e) => !e.roles.length).length;
  const g = report.graph;
  const graphItems = [
    ...g.pullRequests.map((pr) => ({ key: `pr-${pr.issueKey}-${pr.title}`, text: `Pull request "${pr.title}"${pr.status ? ` (${pr.status.toLowerCase()})` : ''} linked to ${pr.issueKey}`, url: pr.url })),
    ...g.deployments.map((d) => ({ key: `dep-${d.issueKey}-${d.name}`, text: `Deployment ${d.name} linked to ${d.issueKey}`, url: d.url })),
    ...g.goals.map((goal) => ({ key: `goal-${goal.issueKey}-${goal.name}`, text: `${goal.issueKey} contributes to the goal "${goal.name}"${goal.status ? ` (${goal.status.toLowerCase()})` : ''}`, url: goal.url })),
  ];

  const postComment = async () => {
    setPosting(true);
    setNotice(undefined);
    const res = await call<{ ok?: boolean; error?: string }>('postReport');
    setPosting(false);
    setNotice(res.error ? { kind: 'error', text: res.error } : { kind: 'success', text: 'Posted the fence report as a comment.' });
  };

  const saveRecord = async () => {
    setSaving(true);
    setNotice(undefined);
    const res = await call<{ record?: unknown; error?: string }>('recordFence', {
      verdict: recordVerdict,
      rationale,
      issueKeys: report.evidence.filter((e) => e.depth === 0).map((e) => e.key).slice(0, 4),
      filePath: report.paths[0],
      symbol: report.symbols[0],
    });
    setSaving(false);
    if (res.error) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setRecording(false);
    setRationale('');
    setNotice({ kind: 'success', text: 'Recorded. The next person who asks will see it.' });
    void load();
  };

  return (
    <Stack space="space.200">
      <SectionMessage appearance={ui.message} title={`${ui.label} · ${report.confidence} confidence`}>
        <Stack space="space.100">
          <LinkedText value={report.headline} urls={urls} />
          <Text>{ui.advice}</Text>
        </Stack>
      </SectionMessage>

      {notice ? (
        <SectionMessage appearance={notice.kind === 'success' ? 'success' : 'error'}>
          <Text>{notice.text}</Text>
        </SectionMessage>
      ) : null}

      {report.signals.length ? (
        <Stack space="space.100">
          <Heading size="xsmall">Why</Heading>
          {report.signals.slice(0, 5).map((s) => (
            <Inline key={`${s.kind}-${s.detail}`} space="space.100" alignBlock="start">
              <Box xcss={TAG_BOX}>
                <Lozenge appearance={s.weight > 0 ? 'removed' : 'success'}>{s.weight > 0 ? 'keep' : 'remove'}</Lozenge>
              </Box>
              <LinkedText value={s.detail} urls={urls} />
            </Inline>
          ))}
        </Stack>
      ) : null}

      {report.ask ? (
        <Stack space="space.100">
          <Heading size="xsmall">Ask first</Heading>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            {report.ask.person.accountId ? (
              <User accountId={report.ask.person.accountId} />
            ) : (
              <Text weight="medium">{report.ask.person.displayName}</Text>
            )}
            <LinkedText value={`who ${report.ask.reason}.`} urls={urls} />
          </Inline>
          {g.teams.length ? (
            <Inline space="space.075" alignBlock="center" shouldWrap>
              <Text size="small" color="color.text.subtle">
                Team in the Teamwork Graph:
              </Text>
              {g.teams.map((t) =>
                t.url ? (
                  <Link key={t.name} href={t.url} openNewTab>
                    {t.name}
                  </Link>
                ) : (
                  <Text key={t.name}>{t.name}</Text>
                ),
              )}
            </Inline>
          ) : null}
          {report.ask.inactiveAuthor ? (
            <Text size="small" color="color.text.subtle">
              {report.ask.inactiveAuthor.displayName} did the original work but is no longer active.
            </Text>
          ) : null}
        </Stack>
      ) : null}

      {evidence.length ? (
        <Stack space="space.150">
          <Heading size="xsmall">Evidence</Heading>
          {evidence.map((item) => (
            <EvidenceRow key={item.key} item={item} />
          ))}
          {related ? (
            <Text size="small" color="color.text.subtle">
              Plus {related} related work item{related === 1 ? '' : 's'} with no role in the verdict.
            </Text>
          ) : null}
        </Stack>
      ) : null}

      {report.trail.length > 1 ? (
        <Stack space="space.050">
          <Heading size="xsmall">Trail</Heading>
          <LinkedText value={report.trail.join('  →  ')} urls={urls} />
        </Stack>
      ) : null}

      <Stack space="space.100">
        <Heading size="xsmall">From the Teamwork Graph</Heading>
        {!g.available ? (
          <Text size="small" color="color.text.subtle">
            {g.note ?? 'The Teamwork Graph could not be reached.'}
          </Text>
        ) : graphItems.length ? (
          graphItems.map((item) =>
            item.url ? (
              <Link key={item.key} href={item.url} openNewTab>
                {item.text}
              </Link>
            ) : (
              <LinkedText key={item.key} value={item.text} urls={urls} />
            ),
          )
        ) : (
          <Text size="small" color="color.text.subtle">
            No pull requests, deployments or goals are linked to this history yet.
          </Text>
        )}
      </Stack>

      {report.records.length ? (
        <Stack space="space.100">
          <Heading size="xsmall">Recorded rationale</Heading>
          {report.records.slice(0, 3).map((r) => (
            <Box key={r.id}>
              <Inline space="space.075" alignBlock="center" shouldWrap>
                <Lozenge appearance={r.verdict === 'load-bearing' ? 'removed' : 'success'}>
                  {r.verdict === 'load-bearing' ? 'keep' : 'can go'}
                </Lozenge>
                <Text size="small" color="color.text.subtle">
                  {r.recordedBy?.displayName ?? 'Someone'}, {r.recordedAt.slice(0, 10)}
                </Text>
              </Inline>
              <Text>{r.rationale}</Text>
            </Box>
          ))}
        </Stack>
      ) : null}

      {recording ? (
        <Stack space="space.100">
          <Heading size="xsmall">Record why</Heading>
          <Label labelFor="chesterton-verdict">What should the next person know?</Label>
          <Select
            inputId="chesterton-verdict"
            options={VERDICT_OPTIONS}
            value={VERDICT_OPTIONS.find((o) => o.value === recordVerdict)}
            onChange={(option: { value: RecordVerdict } | null) => setRecordVerdict(option?.value ?? 'load-bearing')}
          />
          <Label labelFor="chesterton-rationale">Rationale</Label>
          <TextArea
            id="chesterton-rationale"
            placeholder="For example: the provider retries webhooks for 10 minutes and doesn't dedupe them."
            value={rationale}
            onChange={(e) => setRationale(String(e.target.value ?? ''))}
          />
          <ButtonGroup label="Record actions">
            <LoadingButton appearance="primary" isLoading={saving} isDisabled={rationale.trim().length < 10} onClick={() => void saveRecord()}>
              Save rationale
            </LoadingButton>
            <Button appearance="subtle" onClick={() => setRecording(false)}>
              Cancel
            </Button>
          </ButtonGroup>
        </Stack>
      ) : (
        <ButtonGroup label="Chesterton actions">
          <LoadingButton appearance="primary" isLoading={posting} onClick={() => void postComment()}>
            Post as comment
          </LoadingButton>
          <Button onClick={() => setRecording(true)}>Record why</Button>
          <Button appearance="subtle" onClick={() => void load()}>
            Check again
          </Button>
        </ButtonGroup>
      )}

      {report.gaps.length ? (
        <Stack space="space.050">
          <Heading size="xxsmall">Not checked</Heading>
          {report.gaps.slice(0, 4).map((gap) => (
            <Text key={gap} size="small" color="color.text.subtle">
              {gap}
            </Text>
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
