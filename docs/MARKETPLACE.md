# Marketplace listing draft

Submitting the listing before the Codegeist deadline qualifies for the Marketplace bonus; the review ticket link is enough. Allow time: submit by December 17.

## Listing

**App name:** Chesterton: why does this code exist?

**Tagline (short):** Know why code exists before you, or your AI agent, remove it.

**Summary:** Chesterton reads your Jira history and the Teamwork Graph to explain why code exists. It tells people and AI coding agents whether removing it is load-bearing, safe, or a question for someone specific.

**Highlights**

1. **A verdict, with evidence.** LOAD-BEARING, ASK FIRST, PROBABLY SAFE or UNKNOWN, with the incidents, decisions and reverts behind it, and the person to ask.
2. **Works where the change happens.** A Rovo agent, an MCP server for coding agents such as Claude Code, a Jira issue panel, and a `fence-check` label for automation.
3. **Remembers what people confirm.** Record why something exists, and the next person or agent sees it first.

**Description**

The code that looks pointless is often what prevents the next outage. Its reason is in a Jira work item, an incident or a decision, and in the head of someone who may have moved on. Chesterton finds it at the moment it matters: when someone, or something, is about to remove the code.

Give Chesterton the `git blame` of the lines, or open a work item that proposes a cleanup. It follows commits to work items, walks the links to incidents, decisions, reverts and workarounds, and checks the Teamwork Graph for the pull requests, goals and current team behind the change. Every answer shows its reasons, and Chesterton never reports "no history" as "safe".

**Screenshots to capture**

1. The issue panel showing LOAD-BEARING, with evidence and "Ask first".
2. The same panel showing PROBABLY SAFE for a finished stopgap.
3. Claude Code keeping the guard after calling the Chesterton MCP tool.
4. The Rovo agent answering in chat.
5. The fence report comment posted by the `fence-check` label.

**Categories:** Developer tools; Code quality; AI.

## Privacy policy

Chesterton runs entirely on Atlassian Forge.

- **What it reads:** Jira work items, links, comments and remote links, and Teamwork Graph objects (teams, pull requests, deployments, goals), always with the permissions of the person who asked, except for the `fence-check` label trigger, which reads as the app.
- **What it stores:** rationale that people choose to record (the text, the related work item keys, file path or symbol, the recorder's account ID, and when), plus the keys of demo work items an admin loads. All of it is stored in Forge storage on Atlassian's infrastructure.
- **What it sends elsewhere:** nothing. Chesterton calls no external services and uses no third-party analytics.
- **Comments:** reports posted as comments leave out work items that have a security level.
- **Deletion:** admins can delete recorded rationale on the admin page. Uninstalling the app removes its Forge storage, as Forge does for every app.
- **Contact:** _add a support email or link_

## Data security answers (Forge)

- Data residency: Forge storage, Atlassian-hosted.
- External egress: none.
- Authentication: Atlassian identity. No separate accounts.
- End-user data stored: the account ID of people who record a rationale (no names; names are looked up live).
