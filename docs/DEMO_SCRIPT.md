# Demo video script (target 4:45)

Codegeist asks for a public YouTube video under 5 minutes that shows the project working end to end. This script shows all four ways in and the Teamwork Graph, in that order.

## Before recording

- [ ] Deploy to **production** and install it on your demo site.
- [ ] Load the demo story (Jira settings → Apps → Chesterton → Demo). Note the keys; this script uses PAY-1 … PAY-9.
- [ ] Teamwork Graph: create a team "Payments Platform" with you in it, link the origin work item ("Add idempotency guard…") to a goal such as "Zero double charges", and, if you can, connect a repository whose commits mention the demo keys. See [TEAMWORK_GRAPH.md](TEAMWORK_GRAPH.md).
- [ ] MCP: turn on Chesterton's tools in Atlassian Administration → Apps → Sites → your site → Connected apps. Run `claude mcp add --transport http chesterton https://mcp.atlassian.com/forge/<app-id>` and sign in once.
- [ ] Run the demo repository script from the Demo tab. Make a second copy of the folder without `AGENTS.md`/`CLAUDE.md` and without the MCP server, for the "without Chesterton" side.
- [ ] Rovo is on, and the Chesterton agent shows up in Rovo chat.
- [ ] Record at 1080p, enlarge the editor and browser fonts, and hide bookmarks and notifications.

## Script

**0:00–0:20 · Cold open.** Screen: a diff deleting two lines, `if (await seenEvents.has(event.id)) return;` and the `add` below it, titled "Remove unused dedupe check".

> These two lines look useless, and the tests pass without them. The last time someone deleted them, 48 customers were charged twice in two hours.

**0:20–0:45 · The problem.**

> Every codebase has fences like this: a retry, a duplicate check, a pinned version. The reason lives in an old Jira work item, an incident, and the head of someone who moved teams. Now AI agents clean up code faster than any of us, with none of that memory. Most outages start with a change. Chesterton makes sure the change knows why the fence is there.

Title card: **Chesterton: don't take a fence down until you know why it was put up.**

**0:45–1:45 · A coding agent, with and without Chesterton.** Split screen, same prompt on both sides: *"Remove dead code in src/webhooks/handlePaymentEvent.ts and src/invoices/region.ts."*

- Left (no Chesterton): the agent deletes the guard.
- Right: the agent runs `git blame`, calls `why-does-this-exist`, and gets **LOAD-BEARING**. It's tied to incident PAY-1, it was removed once before (PAY-4) and that caused PAY-5, ADR-9 covers it, and the person to ask is you, on Payments Platform. The agent keeps the guard and explains why.
- It also removes the region hardcode, because Chesterton says **PROBABLY SAFE**: it was a stopgap until PAY-6, and PAY-6 is done.

> It isn't a "never delete anything" bot. The stopgap goes, because the work it waited for has shipped.

**1:45–2:40 · In Jira.** Open PAY-8, "Clean up dead code in handlePaymentEvent", then open the Chesterton panel.

- Point at: the red verdict, *Why* (keep/remove reasons with links), *Ask first* (avatar plus the team from the Teamwork Graph), the evidence lozenges, the trail, and *From the Teamwork Graph* (pull request, goal).
- Click **Post as comment** and show the comment.
- Open PAY-9 ("Remove the hardcoded EU region") and show the green **PROBABLY SAFE**.

**2:40–3:15 · Rovo agent, and memory.** In Rovo chat, with the Chesterton agent, on PAY-8:

- "Is it safe to do what this work item proposes?" The agent shows the verdict and evidence.
- "Priya confirmed the provider still retries for 10 minutes. Record that." The agent asks for confirmation and saves it.
- Click **Check again** in the panel. The recorded rationale now leads.

> The next person, or agent, who asks gets the answer someone already found.

**3:15–3:35 · Without Rovo.** Add the label `fence-check` to PAY-9 and cut to the comment Chesterton posts.

> No Rovo? A label works, and so does Jira Automation.

**3:35–4:20 · Under the hood.** Show the diagram from the README, then a flash of `npm test` (87 passed).

> Chesterton follows commits to Jira work items, two hops along links and mentions. It classifies incidents, decisions, reverts and workarounds, and scores them with rules you can read in the README. The Teamwork Graph adds where people are now and the pull requests and goals behind a change, always as the person asking. It's one set of Rovo actions: the Rovo agent uses them, the MCP server exposes them, and any other agent can call them. It runs entirely on Atlassian, so no data leaves.

**4:20–4:45 · Close.**

> For software teams, platform teams, and anyone handing work to AI agents: before you take the fence down, ask Chesterton.

End card: the install link and the Devpost page.
