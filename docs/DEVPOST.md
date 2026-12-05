# Devpost submission draft

**Name:** Chesterton

**Tagline:** Don't take a fence down until you know why it was put up. Chesterton tells people and AI coding agents why code exists before they remove it.

**Category:** Apps for Software Teams

**Bonus prizes:** Best Agents (Rovo/assignable agents) · Best app with Atlassian MCP · Best apps with Teamwork Graph integration · Best Marketplace published app *(listing submitted on 5 December 2026: review ticket ECOHELP-193662)*

---

## Inspiration

G. K. Chesterton described a fence across a road. The reformer says "I don't see the use of this; let's clear it away." The wiser one answers: "Go and find out why it's there first."

Codebases are full of fences: a duplicate check, a retry, a pinned version, a hardcoded region. The reason is in the team's history: a Jira work item, an incident, a decision, a revert. That history is scattered, and the person who knew may have moved teams. AI coding agents now clean up code faster than any person, and they arrive with no memory at all. We wanted the change to know its history before it happens.

## What it does

Ask Chesterton why something exists and it reads your team's history in Jira and the Teamwork Graph, then answers with a verdict:

- **LOAD-BEARING:** keep it. It's tied to an incident, a decision, or a failed removal.
- **ASK FIRST:** there's history, but it doesn't settle the question. It names the person to ask and their current team.
- **PROBABLY SAFE:** it was meant to go, for example a temporary workaround whose condition is done.
- **UNKNOWN:** no history found. Never reported as safe.

Each answer shows the evidence, the trail that led to it, who to ask, and what wasn't checked. There are four ways in:

1. **Coding agents (MCP):** Claude Code calls `why-does-this-exist` with `git blame` output before deleting code.
2. **Rovo agent:** ask in Jira or Confluence chat.
3. **Issue panel:** on any work item that proposes a change, with "Post as comment" and "Record why".
4. **`fence-check` label:** Chesterton replies with a comment. It works without Rovo, and from Jira Automation.

When a person confirms the real reason, Chesterton records it, and that record outweighs everything else the next time anyone asks.

## How we built it

Chesterton is a Forge app on Jira (UI Kit, Node 24 runtime, no external services):

- **`action` ×3** (`why-does-this-exist`, `fence-report-for-issue`, `record-fence`): one set of capabilities, written once.
- **`rovo:agent`:** the Chesterton agent uses those actions as its tools.
- **`rovo:mcp`:** exposes the same actions as an MCP server for Claude Code and other MCP clients.
- **Teamwork Graph API** (`requestTeamworkGraph`, as the user): `atlassianUserInTeams`, `jiraWorkItemLinkedExternalPullRequests`, `jiraWorkItemLinkedExternalDeployments`, `jiraWorkItemGoals`, plus an optional persisted Cypher query from commit to work item. Because the graph is in Preview, optional fields are chosen by introspection, so a new or missing field never breaks a query.
- **`jira:issuePanel`, `jira:adminPage`, `trigger`** (issue updated) and **Forge storage** for recorded rationale.

The engine is pure TypeScript with no Forge imports. It parses git output (porcelain blame, plain blame, log lines, JSON), walks two hops of Jira history, classifies each work item's role, scores it with readable rules, and renders markdown for agents and ADF for comments. 90 tests cover it, including property-based tests with fast-check and an end-to-end test. That test generates the demo repository, runs real `git blame`, and checks that Chesterton reaches LOAD-BEARING for the guard and PROBABLY SAFE for the stopgap.

## Challenges we ran into

- **The graph answers only as a person.** Teamwork Graph calls run as the user, so the background label trigger works from Jira alone and says so, while every person-initiated check gets the full graph.
- **A Preview schema.** Requesting a field that doesn't exist fails the whole GraphQL query, so Chesterton introspects types and only selects fields the schema has.
- **"Safe" must never be the default.** No history means UNKNOWN, and conflicting evidence means ASK FIRST.
- **Comments are public to an issue's viewers,** even when the person who ran the check can see more. Restricted work items are left out of comments, and the comment says how many were left out.

## Accomplishments we're proud of

- The same verdict reaches a coding agent, a Rovo chat, a Jira panel and a comment, because it's one set of actions.
- A judge can try everything on an empty site. One click loads a demo story into Jira, and a generated script builds a git repository whose blame points at those exact work items.
- The rules are short enough to print in the README, and every verdict shows its reasons.

## What we learned

Most of the "why" already exists. It's just scattered across work items, incidents and people. Connecting it at the moment of change matters more than generating new text, and an honest "unknown" builds more trust than a confident guess.

## What's next

- Bitbucket and GitHub pull request checks that warn reviewers when a diff removes load-bearing lines.
- Recorded rationale written into the Teamwork Graph through a `graph:connector`, so Rovo Search finds it too.
- A remote agent through `rovo:agentConnector`, so a "remove X" work item can be assigned to Chesterton directly.

## Built with

Atlassian Forge · Rovo agents and actions · Rovo MCP · Teamwork Graph API · Jira Cloud REST · UI Kit · TypeScript · Node.js 24 · Vitest · fast-check

## Testing instructions for judges

1. Install with the link below on a Jira Cloud site where you're an admin and Rovo is on.
2. Jira settings → Apps → **Chesterton** → **Demo** → pick a project → **Load demo story**.
3. Open "Clean up dead code in handlePaymentEvent" and open the Chesterton panel from the apps menu: **LOAD-BEARING**. Then open "Remove the hardcoded EU region in resolveInvoiceRegion": **PROBABLY SAFE**.
4. Add the label `fence-check` to either one and wait for Chesterton's comment (up to a few minutes).
5. In Rovo chat, choose the Chesterton agent: "Is it safe to do what this work item proposes?"
6. MCP (optional): Atlassian Administration → Apps → Sites → your site → Connected apps → Chesterton → turn on the tools. Then `claude mcp add --transport http chesterton <MCP URL from the Setup tab>`, run the script from the Demo tab, and ask Claude Code to remove dead code in the generated repository.

**Installation link:** _add the production distribution link_
**Video:** _add the YouTube link_
**Repository:** https://github.com/Koshorajay/Chesterton
**Marketplace listing:** Chesterton for Jira, submitted for review on 5 December 2026: https://ecosystem.atlassian.net/browse/ECOHELP-193662
