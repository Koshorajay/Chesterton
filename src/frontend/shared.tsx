import React from 'react';
import { Inline, Link, Lozenge, Stack, Text } from '@forge/react';
import type { EvidenceView } from '../app/view';
import type { IssueRole, Verdict } from '../engine/types';

type LozengeAppearance = 'default' | 'inprogress' | 'moved' | 'new' | 'removed' | 'success';
type MessageAppearance = 'information' | 'warning' | 'error' | 'success' | 'discovery';

export const VERDICT_UI: Record<Verdict, { label: string; lozenge: LozengeAppearance; message: MessageAppearance; advice: string }> = {
  'load-bearing': {
    label: 'Load-bearing',
    lozenge: 'removed',
    message: 'error',
    advice: 'Keep it. If it really has to change, replace what it protects against first.',
  },
  'ask-first': {
    label: 'Ask first',
    lozenge: 'moved',
    message: 'warning',
    advice: "Don't remove it yet. Talk to the person below.",
  },
  'probably-safe': {
    label: 'Probably safe',
    lozenge: 'success',
    message: 'success',
    advice: 'You can remove it. Mention the evidence in the change.',
  },
  unknown: {
    label: 'Unknown',
    lozenge: 'default',
    message: 'information',
    advice: "No history found. That isn't the same as safe: ask the last person who touched it, then record what you learn.",
  },
};

export const ROLE_UI: Record<IssueRole, { label: string; lozenge: LozengeAppearance }> = {
  incident: { label: 'Incident', lozenge: 'removed' },
  regression: { label: 'Regression', lozenge: 'removed' },
  security: { label: 'Security', lozenge: 'removed' },
  'removal-attempt': { label: 'Removed before', lozenge: 'moved' },
  workaround: { label: 'Workaround', lozenge: 'moved' },
  decision: { label: 'Decision', lozenge: 'new' },
  origin: { label: 'Origin', lozenge: 'inprogress' },
  condition: { label: 'Waited for', lozenge: 'success' },
};

const ROLE_ORDER: IssueRole[] = ['incident', 'regression', 'security', 'removal-attempt', 'decision', 'origin', 'workaround', 'condition'];

export function sortEvidence(evidence: EvidenceView[]): EvidenceView[] {
  const rank = (e: EvidenceView) => Math.min(...e.roles.map((r) => ROLE_ORDER.indexOf(r)), ROLE_ORDER.length);
  return [...evidence].sort((a, b) => rank(a) - rank(b) || a.depth - b.depth);
}

export function EvidenceRow({ item }: { item: EvidenceView }) {
  return (
    <Stack space="space.050">
      <Inline space="space.075" alignBlock="center" shouldWrap>
        {item.roles.length ? (
          item.roles.map((role) => (
            <Lozenge key={role} appearance={ROLE_UI[role].lozenge}>
              {ROLE_UI[role].label}
            </Lozenge>
          ))
        ) : (
          <Lozenge>Related</Lozenge>
        )}
        {item.url ? (
          <Link href={item.url} openNewTab>
            {item.key}
          </Link>
        ) : (
          <Text>{item.key}</Text>
        )}
        <Text size="small" color="color.text.subtlest">
          {item.status}
        </Text>
      </Inline>
      <Text>{item.summary}</Text>
    </Stack>
  );
}

/** Text with issue keys turned into links. */
export function LinkedText({ value, urls }: { value: string; urls: Record<string, string> }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of value.matchAll(/\b([A-Z][A-Z0-9_]{1,19}-[1-9][0-9]*)\b/g)) {
    const key = m[1];
    if (m.index! > last) parts.push(value.slice(last, m.index));
    parts.push(
      urls[key] ? (
        <Link key={`${key}-${m.index}`} href={urls[key]} openNewTab>
          {key}
        </Link>
      ) : (
        key
      ),
    );
    last = m.index! + key.length;
  }
  if (last < value.length) parts.push(value.slice(last));
  return <Text>{parts}</Text>;
}
