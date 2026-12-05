# Teamwork Graph in Chesterton

Chesterton reads the Teamwork Graph to answer the questions Jira history alone can't:

- **Who is the person to ask, and where are they now?** `atlassianUserInTeams` gives the team of the person Chesterton suggests asking.
- **What shipped the change?** `jiraWorkItemLinkedExternalPullRequests` and `jiraWorkItemLinkedExternalDeployments` on the work items the code came from.
- **What was it for?** `jiraWorkItemGoals` gives the goal the change contributed to.

All calls go through `api.asUser().requestTeamworkGraph`, so results are filtered by the asker's permissions. Background work (the `fence-check` label trigger) never calls the graph, because the graph only answers on behalf of a person.

## Scopes

The manifest asks for one `read:graph:<type>:<product>` scope per object type, including the hops in between:

```
read:graph:user:atlassian
read:graph:team:atlassian
read:graph:issue:jira
read:graph:commit:external
read:graph:pull-request:external
read:graph:deployment:external
read:graph:goal:atlassian
```

A missing scope returns empty results, not an error. If the graph section is always empty, check that an admin approved the app's latest scopes.

## Optional: commit lookups

By default, Chesterton maps commits to work items through the Jira keys in commit messages (`PAY-12 Add idempotency guard`). For teams whose commits don't carry keys, a persisted Cypher query can map a commit SHA to the work items the graph links it to.

1. Open TWG Labs Query Builder (https://teamwork-graph.atlassian.com/query-builder) while signed in as a contributor of the Chesterton app.
2. Start from this query and use the builder's autocomplete to confirm the relationship name on your site. The name below follows the graph's naming pattern for "Jira work item links external commit", but check it before you register the query:

   ```cypher
   MATCH (item:JiraWorkItem)-[:jira_work_item_links_external_commit]->(commit:ExternalCommit {hash: $hash})
   RETURN collect(distinct item) AS items
   ```

   It takes one parameter, `hash`: the full 40-character SHA.
3. Register it against the Chesterton app and copy the returned `queryKey`.
4. Give it to the app and redeploy:

   ```bash
   forge variables set TWG_COMMIT_QUERY_KEY <queryKey>
   forge deploy
   ```

The admin page's Setup tab shows whether the lookup is configured. When it is, the evidence reads "commit 4f2a9c1 (Teamwork Graph)" for commits found this way.

## Making the graph section rich for a demo

On a fresh site the graph has little to say. Before recording a demo:

- Create a team in Atlassian (for example "Payments Platform") and add yourself, so "Ask first" shows a team.
- Connect a GitHub or Bitbucket repository to Jira and push commits whose messages carry the demo keys, so pull requests and deployments appear.
- Create a goal and link the origin work item to it, so "contributes to the goal" appears.
