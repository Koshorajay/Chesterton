import { extractIssueKeys } from './parse';
import type { IssueFacts, IssueRole } from './types';

/*
 * Reads what kind of history an issue is, from its type, labels and words.
 * Deliberately plain rules: every role can be explained to a person in one
 * sentence, and every rule has a test.
 */

const INCIDENT_LABEL = /^(incident|postmortem|post-mortem|outage|major-incident|sev[-_ ]?[0-4]|p[0-1])$/;
const INCIDENT_TYPE = /\b(incident|problem)\b/;
const INCIDENT_TEXT =
  /\b(incident|outage|post-?mortem|sev[- ]?[0-4]|data loss|downtime|customers? (impact\w*|affected)|double[- ]charg\w*|charged twice|data corruption|security breach)\b/i;

const DECISION_LABEL = /^(decision|adr|architecture-decision|rfc)$/;
const DECISION_SUMMARY = /^\s*(ADR|RFC|DECISION)\b[\s#-]*\d*\s*[:\-–]/i;
const SUPERSEDED = /\b(superseded|deprecated|rejected|reversed|obsolete|no longer (applies|valid))\b/i;

const REGRESSION_LABEL = /^(regression|revert|rollback)$/;
const REGRESSION_TEXT = /\b(revert(ed|s|ing)?|regression|roll(ed)?[- ]?back|re-?introduc\w*|broke again|came back|restor(e|ed|es|ing))\b/i;
const REMOVAL_TEXT = /\b(remov(e|ed|es|ing)|delet(e|ed|es|ing)|drop(ped|s)?|clean(ed)?[- ]?up|dead code|unused|simplif(y|ied|ies))\b/i;

const TEMPORARY_SUMMARY = /\b(temporary|temporarily|workaround|stop-?gap|interim|hack|quick fix)\b/i;
const TEMPORARY_BODY = /\b(temporary|temporarily|workaround|stop-?gap|interim)\b/i;
const REMOVAL_CONDITION = /\b(until|once|after|when)\b/i;

const SECURITY_LABEL = /^(security|compliance|pci|pci-dss|gdpr|sox|hipaa|soc2|iso27001|privacy|audit)$/;
const SECURITY_TEXT =
  /\b(security|CVE-\d{4}-\d+|vulnerab\w*|compliance|PCI(-DSS)?|GDPR|HIPAA|SOX|SOC ?2|audit requirement|regulator\w*)\b/i;

const DO_NOT_REMOVE =
  /\b(do not|don't|never|must not|should not|shouldn't)\s+(remove|delete|drop|revert|touch|disable)\b|\bload[- ]bearing\b|\brequired (by|for)\b/i;
const GUARD_TEXT =
  /\b(idempoten\w*|dedup\w*|race condition|retr(y|ies|ied)|guard|rate[- ]?limit\w*|backoff|mutex|locking)\b/i;

export function classifyIssue(issue: IssueFacts): IssueRole[] {
  const roles = new Set<IssueRole>();
  const labels = issue.labels.map((l) => l.toLowerCase());
  const type = issue.issueType.toLowerCase();
  const summary = issue.summary;

  if (INCIDENT_TYPE.test(type) || labels.some((l) => INCIDENT_LABEL.test(l)) || INCIDENT_TEXT.test(summary)) {
    roles.add('incident');
  }
  if (labels.some((l) => DECISION_LABEL.test(l)) || DECISION_SUMMARY.test(summary)) roles.add('decision');
  if (labels.some((l) => REGRESSION_LABEL.test(l)) || REGRESSION_TEXT.test(summary)) {
    roles.add('regression');
  } else if (REMOVAL_TEXT.test(summary)) {
    roles.add('removal-attempt');
  }
  if (
    TEMPORARY_SUMMARY.test(summary) ||
    (TEMPORARY_BODY.test(issue.description) && REMOVAL_CONDITION.test(issue.description))
  ) {
    roles.add('workaround');
  }
  if (labels.some((l) => SECURITY_LABEL.test(l)) || SECURITY_TEXT.test(summary)) roles.add('security');
  return [...roles];
}

/** A decision that says it was superseded, rejected or deprecated no longer protects anything. */
export function isSupersededDecision(issue: IssueFacts): boolean {
  return SUPERSEDED.test(issue.summary) || SUPERSEDED.test(issue.description) || /^(superseded|rejected)$/i.test(issue.status);
}

/**
 * The work a temporary workaround waits for: keys named after "until",
 * "once", "after" or "when", plus issues that block it.
 */
export function workaroundConditions(issue: IssueFacts, knownProjects?: ReadonlySet<string>): string[] {
  const keys = new Set<string>();
  for (const text of [issue.summary, issue.description]) {
    for (const sentence of splitSentences(text)) {
      const match = REMOVAL_CONDITION.exec(sentence);
      if (!match) continue;
      for (const key of extractIssueKeys(sentence.slice(match.index), knownProjects)) {
        if (key !== issue.key) keys.add(key);
      }
    }
  }
  for (const l of issue.links) {
    if (/is blocked by|depends on|is waiting (on|for)/i.test(l.phrase)) keys.add(l.key);
  }
  return [...keys];
}

/** The first sentence that tells people not to remove something, trimmed for quoting. */
export function doNotRemoveSentence(issue: IssueFacts): string | undefined {
  const texts = [issue.summary, issue.description, ...issue.comments.map((c) => c.body)];
  for (const text of texts) {
    for (const sentence of splitSentences(text)) {
      if (DO_NOT_REMOVE.test(sentence)) return trimQuote(sentence);
    }
  }
  return undefined;
}

export function hasGuardLanguage(issue: IssueFacts): boolean {
  return GUARD_TEXT.test(issue.summary) || GUARD_TEXT.test(issue.description);
}

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function trimQuote(sentence: string, max = 160): string {
  const s = sentence.replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}
