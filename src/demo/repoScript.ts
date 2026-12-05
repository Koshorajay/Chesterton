import type { DemoId } from './scenario';

/*
 * A shell script that builds a tiny git repository whose history points at
 * the demo issues. Run it, open a coding agent (Claude Code, Cursor) in the
 * folder with the Chesterton MCP server connected, and ask it to clean up
 * dead code. The blame on the guard leads to the incident; the blame on the
 * stopgap leads to the shipped region service.
 */

const KEY = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]*$/;

const HANDLER_V1 = `import { charge } from '../billing/charge';

export interface PaymentEvent {
  id: string;
  type: string;
  customerId: string;
  amountCents: number;
}

export async function handlePaymentEvent(event: PaymentEvent): Promise<void> {
  if (event.type !== 'payment.succeeded') return;
  await charge(event.customerId, event.amountCents);
}
`;

const HANDLER_GUARDED = `import { charge } from '../billing/charge';
import { EventLedger } from './eventLedger';

export interface PaymentEvent {
  id: string;
  type: string;
  customerId: string;
  amountCents: number;
}

const seenEvents = new EventLedger('payment-webhooks');

export async function handlePaymentEvent(event: PaymentEvent): Promise<void> {
  if (event.type !== 'payment.succeeded') return;
  if (await seenEvents.has(event.id)) return;
  await seenEvents.add(event.id);
  await charge(event.customerId, event.amountCents);
}
`;

const CHARGE = `/** Charges a customer through the payment provider. The provider call is left out of this demo. */
export async function charge(customerId: string, amountCents: number): Promise<void> {
  console.log(\`charge \${customerId} \${amountCents}\`);
}
`;

const LEDGER = `/** Remembers which provider events were already handled. In production this is a database table. */
const handled = new Set<string>();

export class EventLedger {
  constructor(private readonly name: string) {}

  async has(eventId: string): Promise<boolean> {
    return handled.has(\`\${this.name}:\${eventId}\`);
  }

  async add(eventId: string): Promise<void> {
    handled.add(\`\${this.name}:\${eventId}\`);
  }
}
`;

const REGION = `export function resolveInvoiceRegion(customerId: string): string {
  // TODO: ask the region service once it ships.
  return 'eu-west-1';
}
`;

export const AGENT_INSTRUCTIONS = `# Working in this repository

This service moves money. Before you delete or rewrite code you didn't write, find out why it is there.

1. Run \`git blame --porcelain -L <start>,<end> -- <file>\` on the lines you want to change.
2. Call the Chesterton MCP tool \`why-does-this-exist\` with that output as \`commits\` and the file path as \`filePath\`.
3. Follow the verdict:
   - LOAD-BEARING: keep the code, and tell the user why, with the issue links.
   - ASK FIRST: don't remove it. Tell the user who to ask.
   - PROBABLY SAFE: you may remove it. Cite the evidence in your summary.
   - UNKNOWN: say that no history was found, and ask before removing it.
`;

/** Line ranges worth blaming in the generated repository, for docs and tests. */
export const DEMO_REPO_TARGETS = {
  guard: { file: 'src/webhooks/handlePaymentEvent.ts', start: 15, end: 16 },
  stopgap: { file: 'src/invoices/region.ts', start: 3, end: 3 },
} as const;

export function buildDemoRepoScript(keys: Record<DemoId, string>): string {
  for (const [id, key] of Object.entries(keys)) {
    if (!KEY.test(key)) throw new Error(`Not an issue key for ${id}: ${key}`);
  }
  const file = (path: string, body: string) => `cat > ${path} <<'CHESTERTON_EOF'\n${body}CHESTERTON_EOF`;
  const commit = (author: string, email: string, date: string, message: string) =>
    `commit "${author}" "${email}" "${date}" "${message}"`;

  return [
    '#!/usr/bin/env bash',
    '# Chesterton demo repository: a tiny payments service whose git history',
    '# points at the Chesterton demo issues in your Jira site.',
    '# Usage: bash chesterton-demo.sh [folder]',
    'set -euo pipefail',
    '',
    'DIR="${1:-chesterton-demo-payments}"',
    'if [ -e "$DIR" ]; then',
    '  echo "$DIR already exists. Pass another folder name." >&2',
    '  exit 1',
    'fi',
    'mkdir -p "$DIR"',
    'cd "$DIR"',
    'git init -q',
    'git checkout -q -b main 2>/dev/null || true',
    '',
    'commit() {',
    '  git add -A',
    '  GIT_AUTHOR_NAME="$1" GIT_AUTHOR_EMAIL="$2" GIT_AUTHOR_DATE="$3" \\',
    '  GIT_COMMITTER_NAME="$1" GIT_COMMITTER_EMAIL="$2" GIT_COMMITTER_DATE="$3" \\',
    '    git -c commit.gpgsign=false commit -q -m "$4"',
    '}',
    '',
    'mkdir -p src/webhooks src/billing src/invoices',
    file('src/billing/charge.ts', CHARGE),
    file('src/webhooks/handlePaymentEvent.ts', HANDLER_V1),
    commit('Priya Natarajan', 'priya@example.com', '2025-01-08T10:12:00+00:00', 'Initial payment webhook handler'),
    '',
    file('src/webhooks/eventLedger.ts', LEDGER),
    file('src/webhooks/handlePaymentEvent.ts', HANDLER_GUARDED),
    commit('Priya Natarajan', 'priya@example.com', '2025-03-14T16:40:00+00:00', `${keys.origin} Add idempotency guard to handlePaymentEvent`),
    '',
    file('src/webhooks/handlePaymentEvent.ts', HANDLER_V1),
    commit('Sam Okafor', 'sam@example.com', '2025-08-12T09:05:00+00:00', `${keys.cleanup} Remove unused event dedupe check`),
    '',
    file('src/webhooks/handlePaymentEvent.ts', HANDLER_GUARDED),
    commit('Priya Natarajan', 'priya@example.com', '2025-08-12T11:20:00+00:00',
      `${keys.regression} Revert ${keys.cleanup}: restore the idempotency guard from ${keys.origin}`),
    '',
    file('src/invoices/region.ts', REGION),
    commit('Lena Fischer', 'lena@example.com', '2025-09-02T13:00:00+00:00', `${keys.workaround} Temporary: hardcode the EU region for invoice PDFs`),
    '',
    file('AGENTS.md', AGENT_INSTRUCTIONS),
    'cp AGENTS.md CLAUDE.md',
    commit('Chesterton Demo', 'demo@example.com', '2025-11-20T09:00:00+00:00', 'Add agent instructions'),
    '',
    'echo "Created $DIR with $(git rev-list --count HEAD) commits."',
    `echo "Next: cd $DIR, connect the Chesterton MCP server to your coding agent, and ask it to remove dead code in ${DEMO_REPO_TARGETS.guard.file} and ${DEMO_REPO_TARGETS.stopgap.file}."`,
    '',
  ].join('\n');
}
