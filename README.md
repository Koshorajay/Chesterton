# Chesterton

**Don't take a fence down until you know why it was put up.**

The code that looks pointless is often the code that prevents the next outage: the odd retry, the duplicate check, the pinned version. Its reason lives in a two-year-old Jira work item, an incident, and the head of someone who has since moved teams. AI coding agents now "clean up" code faster than any person, and they bring no memory of that history.

Chesterton is a Forge app for Jira that answers *why does this exist?* from your team's own history, before a person or an agent removes it. It reads Jira and the Teamwork Graph, follows commits to work items, incidents, decisions and reverts, and gives a verdict:

| Verdict | Meaning |
|---|---|
| **LOAD-BEARING** | Keep it. The history says it protects against something real. |
| **ASK FIRST** | There's history, but it doesn't settle the question. Chesterton names the person to ask. |
| **PROBABLY SAFE** | It was meant to go: a temporary workaround whose condition is met, or a person recorded that it can go. |
| **UNKNOWN** | No history found. That is never reported as safe. |

Every verdict comes with the evidence, the trail that led to it, who to ask, and what Chesterton could not check.

> Built for Atlassian Codegeist 2026 · Apps for Software Teams · Rovo agent · MCP server · Teamwork Graph

---

## Four ways in

1. **From a coding agent (MCP).** Claude Code or any MCP client calls `why-does-this-exist` with `git blame` output before it deletes code. The demo repository ships an `AGENTS.md` that tells agents to do this.
2. **From Rovo chat.** Ask the Chesterton agent "why does this code exist?" or "is it safe to do what this work item proposes?" in Jira or Confluence.
3. **From a work item.** The Chesterton issue panel checks what a work item proposes ("Clean up dead code in…"), shows the verdict and evidence, posts it as a comment, and lets you record why.
4. **With a label.** Add `fence-check` to any work item and Chesterton replies with a fence report as a comment. No Rovo needed, so it also works from Jira Automation.

When someone confirms the real reason, **Record why** stores it. The next person, or agent, who asks sees it first, and it outweighs everything else Chesterton finds.

## How it decides

The rules are deliberately plain, so anyone can check the arithmetic. Positive weights argue for keeping the code; negative ones for removing it.

| Signal | Weight |
|---|---:|
| A person recorded that it must stay / can go (newest record only) | +80 / −80 |
| It was removed before, and a regression or revert followed | +50 |
| Tied to an incident (+10 for each extra, up to +60) | +40 |
| Tied to a security or compliance requirement | +35 |
| A regression or revert restored it (no removal found) | +30 |
| An active decision record covers it (superseded ones don't count) | +25 |
| The history says "do not remove" | +30 |
| The origin work item describes it as a guard (idempotency, retry, race…) | +10 |
| A temporary workaround whose removal condition is done | −50 |
| A temporary workaround still waiting on its condition | +15 |
| Marked temporary, with no removal condition | −10 |

Score ≥ 50 → LOAD-BEARING. Score ≤ −25 → PROBABLY SAFE. Anything in between → ASK FIRST. No history and no record → UNKNOWN. Conflicting evidence lands in ASK FIRST on purpose.

## How it works

```
 git blame / commits ─┐                       ┌─ Jira REST, as the user: work items, links,
 a Jira work item ────┼─► investigate()  ◄────┤  comments, remote links, text search
 a file or function ──┘   walk → classify     ├─ Teamwork Graph, as the user: the asker's team,
                          → score             │  pull requests, deployments, goals, commit links
                              │               └─ Forge storage: recorded rationale
                              ▼
          verdict · evidence · trail · who to ask · not checked
                              │
      MCP tool · Rovo agent · issue panel · fence-check comment
```

1. **Starting points.** Jira keys in commit subjects (the commit's own key first, references after), Teamwork Graph commit links when configured, keys and code named in the question, or, for a work item, the files and functions it mentions, found with a Jira text search.
2. **Walk.** Up to two hops along issue links and mentioned keys, 25 work items at most, fetched in parallel.
3. **Classify.** Each work item is read for its role (incident, decision, removal attempt, regression, workaround, security, origin) from its type, labels and wording.
4. **Score.** The signals above, with the strongest first.
5. **People.** The person closest to *why it exists* who is still active. Deactivated authors are skipped and named.
6. **Teamwork Graph.** The asker's team, plus the pull requests, deployments and goals linked to the origin work items.

### Teamwork Graph

Chesterton reads the graph through `api.asUser().requestTeamworkGraph`, so results are filtered by the asker's permissions:

| Query | Used for |
|---|---|
| `atlassianUserInTeams` | Which team the person to ask is on now |
| `jiraWorkItemLinkedExternalPullRequests` | The pull request that shipped the change |
| `jiraWorkItemLinkedExternalDeployments` | Where it was deployed |
| `jiraWorkItemGoals` | The goal the change served |
| Persisted Cypher (optional) | Commit SHA → work item, for commits without a key in the message |

The graph is in Preview and its object types grow, so Chesterton introspects types before selecting optional fields: a field that doesn't exist yet never breaks a query. If the graph can't be reached, the report says so and the verdict comes from Jira history alone. See [docs/TEAMWORK_GRAPH.md](docs/TEAMWORK_GRAPH.md) for the optional commit lookup.

## Try it

1. Install Chesterton on a Jira Cloud site (installation link on the Devpost page).
2. Open **Jira settings → Apps → Chesterton**. The **Setup** tab checks Jira access and the Teamwork Graph and shows the MCP URL.
3. On the **Demo** tab, pick a project and click **Load demo story**. It creates nine work items labelled `chesterton-demo`. A payments team added a guard after an incident. Someone removed it as unused and the incident came back. Separately, an invoices team added a stopgap that waited for a platform service, and that service has now shipped.
4. Open **"Clean up dead code in handlePaymentEvent"** and open the Chesterton panel from the apps menu. Expect **LOAD-BEARING**, with the incident, the failed removal and the decision.
5. Open **"Remove the hardcoded EU region in resolveInvoiceRegion"**. Expect **PROBABLY SAFE**: the stopgap's condition is done.
6. Add the label `fence-check` to either one. Within a few minutes Chesterton comments with the report.
7. In Rovo chat, pick the Chesterton agent and ask "Is it safe to do what this work item proposes?" from one of those work items.
8. **Coding agent:** a site admin turns on the tools (Atlassian Administration → Apps → Sites → your site → Connected apps → Chesterton → Tools). Then:

   ```bash
   claude mcp add --transport http chesterton https://mcp.atlassian.com/forge/<app-id>
   ```

   Copy the script from the Demo tab into `chesterton-demo.sh` and run it:

   ```bash
   bash chesterton-demo.sh
   ```

   Then open the new `chesterton-demo-payments` folder in Claude Code and ask it to remove dead code in `src/webhooks/handlePaymentEvent.ts` and `src/invoices/region.ts`. It keeps the guard, citing the incident, and removes the stopgap, citing the shipped service.

**Remove demo work items** on the Demo tab deletes exactly the nine work items the demo created.

## Develop and deploy

Requires Node.js 22.23.4+ or 24.22.1+ (the minimum for Forge CLI 16) and the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/).

```bash
npm install
npm test            # 87 tests, including property-based tests and a real git-blame end-to-end test
npm run typecheck
```

First deployment (you sign in with your own Atlassian API token):

```bash
npm install -g @forge/cli
forge login
forge register      # writes your app id into manifest.yml
forge deploy
forge install       # choose Jira and your site
```

For judges and teammates, deploy to production and share a distribution link (developer console → your app → Distribution):

```bash
forge deploy -e production
forge install -e production
```

Agents and tools in a development deployment only work for app contributors.

Atlassian's `rovo:mcp` docs say apps with an MCP module must declare Rovo metadata (`app.rovo`) from January 5, 2027. Forge CLI 16.0.0 doesn't accept that field yet, so the manifest leaves it out. Add it once the CLI does.

## Privacy and data

- **Runs on Atlassian.** No external services and no data egress. Recorded rationale lives in Forge storage.
- **The asker's permissions.** Every check a person runs (panel, Rovo, MCP) reads Jira and the Teamwork Graph as that person.
- **Comments are public to the issue's viewers,** so restricted work items (with a security level) are left out of any comment Chesterton posts, and the comment says how many were left out.
- **Records follow visibility.** A recorded rationale tied to work items you can't see isn't shown to you.

## Limits

- Roles come from wording, labels and types. Teams that write "postmortem" in the summary or label incidents get the best results.
- Commit lookups depend on Jira keys in commit messages (the common convention), or on the optional graph query.
- The Teamwork Graph API and external MCP clients are Preview features at Atlassian.
- Chesterton explains and records. It never deletes, edits or transitions work items itself, except for the `fence-check` label it swaps after replying.

## Project layout

```
src/engine/      pure logic: parsing git output, classification, scoring, rendering (no Forge imports)
src/data/        Jira REST client, Teamwork Graph queries, Forge storage for records
src/actions/     Rovo actions = MCP tools: why-does-this-exist, fence-report-for-issue, record-fence
src/triggers/    the fence-check label trigger
src/resolvers/   backend for the issue panel and admin page
src/frontend/    UI Kit: issue panel and admin page
src/demo/        the demo story, its seeding, and the demo repository script
resource/agent/  the Rovo agent's prompt and icon
tests/           vitest + fast-check; the demo story doubles as the integration fixture
docs/            demo video script, Devpost write-up, Marketplace listing, Teamwork Graph setup
```

## License

MIT
