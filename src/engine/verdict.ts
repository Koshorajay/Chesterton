import { doNotRemoveSentence, hasGuardLanguage, isSupersededDecision, workaroundConditions } from './classify';
import type { Confidence, Evidence, FenceRecord, Signal, Verdict } from './types';

/**
 * Weights are deliberately coarse. A person should be able to check the
 * arithmetic: one human-recorded rationale outweighs everything else, an
 * incident or a failed removal is strong, wording alone is weak.
 */
export const WEIGHTS = {
  recordedLoadBearing: 80,
  recordedSafe: -80,
  removedThenBroke: 50,
  regression: 30,
  incidentFirst: 40,
  incidentExtra: 10,
  incidentCap: 60,
  security: 35,
  decision: 25,
  doNotRemove: 30,
  guardLanguage: 10,
  temporaryConditionMet: -50,
  temporaryConditionOpen: 15,
  temporaryNoCondition: -10,
} as const;

export const LOAD_BEARING_AT = 50;
export const PROBABLY_SAFE_AT = -25;

export interface SignalResult {
  signals: Signal[];
  /** Notes about evidence that was found but deliberately not counted. */
  notes: string[];
}

export function collectSignals(
  evidence: Evidence[],
  records: FenceRecord[],
  knownProjects?: ReadonlySet<string>,
): SignalResult {
  const signals: Signal[] = [];
  const notes: string[] = [];
  const byKey = new Map(evidence.map((e) => [e.issue.key, e]));
  const withRole = (role: Evidence['roles'][number]) => evidence.filter((e) => e.roles.includes(role));

  // A person's recorded rationale. The newest one is what the team believes now.
  const latest = [...records].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0];
  if (latest) {
    const who = latest.recordedBy?.displayName ?? 'A teammate';
    const keep = latest.verdict === 'load-bearing';
    signals.push({
      kind: keep ? 'recorded-load-bearing' : 'recorded-safe',
      weight: keep ? WEIGHTS.recordedLoadBearing : WEIGHTS.recordedSafe,
      issueKeys: latest.issueKeys,
      detail: `${who} recorded ${keep ? 'that it has to stay' : 'that it can go'}: "${latest.rationale}"`,
      phrase: `${who} recorded ${keep ? 'that it has to stay' : 'that it can go'}`,
    });
  }

  // Removed before, and it broke.
  const removals = withRole('removal-attempt');
  const regressions = withRole('regression');
  if (removals.length && regressions.length) {
    const r = removals[0].issue;
    const g = regressions[0].issue;
    signals.push({
      kind: 'removed-then-broke',
      weight: WEIGHTS.removedThenBroke,
      issueKeys: [g.key, r.key],
      detail: `It was removed before (${r.key}: ${r.summary}) and it broke: ${g.key}: ${g.summary}`,
      phrase: `removing it before caused ${g.key}`,
    });
  } else if (regressions.length) {
    const g = regressions[0].issue;
    signals.push({
      kind: 'regression',
      weight: WEIGHTS.regression,
      issueKeys: [g.key],
      detail: `Regression or revert ${g.key}: ${g.summary}`,
      phrase: `${g.key} restored it after a failure`,
    });
  }

  // Incidents, not counting the regression already counted above.
  const incidents = withRole('incident').filter((e) => !e.roles.includes('regression'));
  if (incidents.length) {
    const weight = Math.min(
      WEIGHTS.incidentCap,
      WEIGHTS.incidentFirst + WEIGHTS.incidentExtra * (incidents.length - 1),
    );
    const first = incidents[0].issue;
    const more = incidents.length > 1 ? ` (and ${incidents.length - 1} more)` : '';
    signals.push({
      kind: 'incident',
      weight,
      issueKeys: incidents.map((e) => e.issue.key),
      detail: `Incident ${first.key}: ${first.summary}${more}`,
      phrase: `it's tied to incident ${first.key}`,
    });
  }

  const security = withRole('security')[0];
  if (security) {
    signals.push({
      kind: 'security',
      weight: WEIGHTS.security,
      issueKeys: [security.issue.key],
      detail: `Security or compliance requirement ${security.issue.key}: ${security.issue.summary}`,
      phrase: `it's tied to a security or compliance requirement (${security.issue.key})`,
    });
  }

  const decisions = withRole('decision');
  const activeDecision = decisions.find((e) => !isSupersededDecision(e.issue));
  for (const d of decisions) {
    if (isSupersededDecision(d.issue)) {
      notes.push(`Decision ${d.issue.key} says it was superseded or rejected, so it wasn't counted.`);
    }
  }
  if (activeDecision) {
    signals.push({
      kind: 'decision',
      weight: WEIGHTS.decision,
      issueKeys: [activeDecision.issue.key],
      detail: `Decision ${activeDecision.issue.key}: ${activeDecision.issue.summary}`,
      phrase: `decision ${activeDecision.issue.key} covers it`,
    });
  }

  // "Do not remove" written down on the history that matters: the starting
  // points (named by a commit or the question) and anything with a strong role.
  const quotable = evidence.filter(
    (e) =>
      e.depth === 0 ||
      e.roles.some((r) => r === 'origin' || r === 'incident' || r === 'decision' || r === 'regression' || r === 'security'),
  );
  for (const e of quotable) {
    const sentence = doNotRemoveSentence(e.issue);
    if (!sentence) continue;
    signals.push({
      kind: 'do-not-remove',
      weight: WEIGHTS.doNotRemove,
      issueKeys: [e.issue.key],
      detail: `${e.issue.key} says: "${sentence}"`,
      phrase: `${e.issue.key} says not to remove it`,
    });
    break;
  }

  const guard = evidence.find(
    (e) => (e.roles.includes('origin') || (e.depth === 0 && e.roles.length === 0)) && hasGuardLanguage(e.issue),
  );
  if (guard) {
    signals.push({
      kind: 'guard-language',
      weight: WEIGHTS.guardLanguage,
      issueKeys: [guard.issue.key],
      detail: `${guard.issue.key} describes it as a guard: ${guard.issue.summary}`,
      phrase: `${guard.issue.key} describes it as a guard`,
    });
  }

  // Temporary code, and whether the thing it waited for has happened.
  const workaround = withRole('workaround')[0];
  if (workaround) {
    const w = workaround.issue;
    const conditions = workaroundConditions(w, knownProjects);
    if (conditions.length === 0) {
      signals.push({
        kind: 'temporary-no-condition',
        weight: WEIGHTS.temporaryNoCondition,
        issueKeys: [w.key],
        detail: `${w.key} marks it as temporary, but nothing says when it can go: ${w.summary}`,
        phrase: `it's marked temporary (${w.key}), but nothing says when it can go`,
      });
    } else {
      const open = conditions.filter((k) => byKey.get(k)?.issue.statusCategory !== 'done');
      const list = conditions.join(', ');
      if (open.length === 0) {
        signals.push({
          kind: 'temporary-condition-met',
          weight: WEIGHTS.temporaryConditionMet,
          issueKeys: [w.key, ...conditions],
          detail: `${w.key} was a temporary workaround, and the work it waited for is done (${list})`,
          phrase: `it was a temporary workaround (${w.key}) and the work it waited for (${list}) is done`,
        });
      } else {
        signals.push({
          kind: 'temporary-condition-open',
          weight: WEIGHTS.temporaryConditionOpen,
          issueKeys: [w.key, ...open],
          detail: `${w.key} is a temporary workaround that is still waiting on ${open.join(', ')}`,
          phrase: `it's a temporary workaround (${w.key}) still waiting on ${open.join(', ')}`,
        });
      }
    }
  }

  signals.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  return { signals, notes };
}

export function scoreOf(signals: Signal[]): number {
  return signals.reduce((sum, s) => sum + s.weight, 0);
}

export function decideVerdict(
  score: number,
  hasHistory: boolean,
  hasRecord: boolean,
): { verdict: Verdict; confidence: Confidence } {
  if (!hasHistory && !hasRecord) return { verdict: 'unknown', confidence: 'low' };
  const verdict: Verdict =
    score >= LOAD_BEARING_AT ? 'load-bearing' : score <= PROBABLY_SAFE_AT ? 'probably-safe' : 'ask-first';
  const magnitude = Math.abs(score);
  const confidence: Confidence = hasRecord || magnitude >= 80 ? 'high' : magnitude >= 35 ? 'medium' : 'low';
  return { verdict, confidence };
}

/** Safer verdicts rank lower. Used to check that more evidence never makes removal look safer. */
export function verdictRank(v: Verdict): number {
  return { 'probably-safe': 0, unknown: 1, 'ask-first': 1, 'load-bearing': 2 }[v];
}

export function headlineFor(verdict: Verdict, signals: Signal[], evidence: Evidence[]): string {
  const positives = signals.filter((s) => s.weight > 0);
  const negatives = signals.filter((s) => s.weight < 0);
  switch (verdict) {
    case 'load-bearing':
      return `Load-bearing: ${joinClauses(positives.slice(0, 2).map((s) => s.phrase))}.`;
    case 'probably-safe':
      return `Probably safe to remove: ${negatives[0]?.phrase ?? 'the history says it was meant to go'}.`;
    case 'ask-first': {
      if (positives.length && negatives.length) {
        return `Ask first: the history points both ways. ${capitalize(positives[0].phrase)}, but ${negatives[0].phrase}.`;
      }
      const top = positives[0] ?? negatives[0];
      if (top) return `Ask first: ${top.phrase}, but that alone doesn't settle it.`;
      const keys = evidence.slice(0, 2).map((e) => e.issue.key).join(' and ');
      return `Ask first: Chesterton found related work (${keys}) but nothing that says why the code is there.`;
    }
    case 'unknown':
    default:
      return "No recorded reason found. That isn't the same as no reason.";
  }
}

function joinClauses(clauses: string[]): string {
  if (clauses.length <= 1) return clauses[0] ?? 'the history says so';
  return `${clauses.slice(0, -1).join(', ')}, and ${clauses[clauses.length - 1]}`;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
