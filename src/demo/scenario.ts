/**
 * The demo story Chesterton can load into any Jira project, so judges and
 * new users can try the whole flow on an empty site.
 *
 * A payments team added a guard after an incident. Someone later removed it
 * as "unused", and the incident came back. Separately, an invoices team
 * hardcoded a region as a stopgap until a platform service shipped, and it has.
 * So one cleanup ticket should be stopped, and the other should go ahead.
 */

export type DemoId =
  | 'incident'
  | 'origin'
  | 'decision'
  | 'cleanup'
  | 'regression'
  | 'regionService'
  | 'workaround'
  | 'proposalKeep'
  | 'proposalRemove';

export interface DemoIssueSpec {
  id: DemoId;
  /** The part this issue plays in the story, shown on the admin page. */
  role: string;
  issueType: 'Bug' | 'Task';
  labels: string[];
  /** Move the issue to a done status after creating it. */
  done: boolean;
  /** Assign it to the person loading the demo, so "who to ask" has an answer. */
  assignToMe: boolean;
  summary: string;
  /** May name issues created earlier as {{id}}. */
  description: string;
}

export type DemoLinkKind = 'relates' | 'causes' | 'blocks';

export interface DemoLinkSpec {
  from: DemoId;
  to: DemoId;
  /** "causes" and "blocks" read as: from causes/blocks to. */
  kind: DemoLinkKind;
}

export const DEMO_LABEL = 'chesterton-demo';

/** In creation order: a description only names issues created before it. */
export const DEMO_ISSUES: DemoIssueSpec[] = [
  {
    id: 'incident',
    role: 'The incident',
    issueType: 'Bug',
    labels: ['incident', 'sev1', 'postmortem'],
    done: true,
    assignToMe: true,
    summary: 'Incident: customers double-charged when the payment provider retried webhooks',
    description: [
      'Postmortem summary.',
      'Impact: 312 customers were charged twice and $41,200 was refunded.',
      'What happened: our webhook endpoint timed out under load, so the payment provider retried each event up to 3 times within 10 minutes. handlePaymentEvent charged the customer on every delivery.',
      'Root cause: src/webhooks/handlePaymentEvent.ts was not idempotent.',
      'Follow-up: dedupe events by the provider event id before charging.',
    ].join('\n'),
  },
  {
    id: 'origin',
    role: 'Where the guard came from',
    issueType: 'Task',
    labels: ['payments'],
    done: true,
    assignToMe: true,
    summary: 'Add idempotency guard to handlePaymentEvent',
    description: [
      'Fixes {{incident}}. Dedupe webhook events by event id before charging (src/webhooks/handlePaymentEvent.ts, seenEvents).',
      'Do not remove this guard: the provider retries webhooks up to 3 times within 10 minutes, and it does not dedupe its own retries.',
    ].join('\n'),
  },
  {
    id: 'decision',
    role: 'The decision behind it',
    issueType: 'Task',
    labels: ['decision', 'adr'],
    done: true,
    assignToMe: true,
    summary: 'ADR-9: Payment webhook handlers must be idempotent',
    description: [
      'Status: Accepted.',
      'Context: {{incident}}.',
      'Decision: every webhook handler that moves money dedupes on the provider event id before acting.',
      'Consequence: handlePaymentEvent keeps its seenEvents check unless a replacement with the same guarantee ships first.',
    ].join('\n'),
  },
  {
    id: 'cleanup',
    role: 'Someone removed it as "unused"',
    issueType: 'Task',
    labels: ['tech-debt'],
    done: true,
    assignToMe: false,
    summary: 'Remove unused event dedupe check in handlePaymentEvent',
    description:
      'The seenEvents check in src/webhooks/handlePaymentEvent.ts looks unused and the tests pass without it. Removing it to simplify the handler.',
  },
  {
    id: 'regression',
    role: 'And the incident came back',
    issueType: 'Bug',
    labels: ['regression', 'incident'],
    done: true,
    assignToMe: true,
    summary: 'Regression: double charges came back after the dedupe check was removed',
    description:
      '48 customers were double-charged within 2 hours of deploying {{cleanup}}. Reverted {{cleanup}} and restored the idempotency guard from {{origin}}. Same root cause as {{incident}}.',
  },
  {
    id: 'regionService',
    role: 'The work a stopgap waited for (shipped)',
    issueType: 'Task',
    labels: ['platform'],
    done: true,
    assignToMe: false,
    summary: "Region service: resolve each customer's data region through an API",
    description: 'Shipped. Callers can use regions.resolve(customerId) instead of hardcoding a region.',
  },
  {
    id: 'workaround',
    role: 'A stopgap',
    issueType: 'Task',
    labels: ['invoices'],
    done: true,
    assignToMe: true,
    summary: 'Temporary: hardcode the EU region for invoice PDFs',
    description:
      'Workaround until {{regionService}} ships: resolveInvoiceRegion in src/invoices/region.ts always returns eu-west-1. Remove it once {{regionService}} is done.',
  },
  {
    id: 'proposalKeep',
    role: 'Try it: Chesterton should stop this one',
    issueType: 'Task',
    labels: ['tech-debt'],
    done: false,
    assignToMe: false,
    summary: 'Clean up dead code in handlePaymentEvent',
    description:
      'src/webhooks/handlePaymentEvent.ts has a seenEvents check that looks redundant. Remove it to simplify the handler.',
  },
  {
    id: 'proposalRemove',
    role: 'Try it: Chesterton should clear this one',
    issueType: 'Task',
    labels: ['tech-debt'],
    done: false,
    assignToMe: false,
    summary: 'Remove the hardcoded EU region in resolveInvoiceRegion',
    description: 'src/invoices/region.ts hardcodes eu-west-1 in resolveInvoiceRegion. Clean it up.',
  },
];

export const DEMO_LINKS: DemoLinkSpec[] = [
  { from: 'origin', to: 'incident', kind: 'relates' },
  { from: 'decision', to: 'origin', kind: 'relates' },
  { from: 'cleanup', to: 'regression', kind: 'causes' },
  { from: 'regression', to: 'origin', kind: 'relates' },
  { from: 'regionService', to: 'workaround', kind: 'blocks' },
];

/** Replaces {{id}} with the issue key created for it. Unknown ids are left as they are. */
export function fillPlaceholders(text: string, keys: Partial<Record<DemoId, string>>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (match, id: string) => keys[id as DemoId] ?? match);
}

/** Ids named as {{id}} in a text. */
export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
}
