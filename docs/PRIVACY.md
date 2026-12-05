# Chesterton privacy policy

Last updated: 5 December 2026 (stores account IDs only)

Chesterton is a Forge app for Jira. It runs entirely on Atlassian's Forge platform.

## What Chesterton reads

Chesterton reads Jira work items, their links, comments and remote links, and Teamwork Graph objects (teams, pull requests, deployments and goals). It reads them with the permissions of the person who asked. The one exception is the `fence-check` label trigger, which reads as the app.

## What Chesterton stores

- **Recorded rationale** that people choose to save: the text, the related work item keys, the file path or function name, and the Atlassian account ID of the person who recorded it, with the date. Chesterton stores no names: it looks the recorder's current name up from Jira each time a record is shown.
- **Demo state**, when a site admin loads the demo story: the keys of the demo work items and the account ID of that admin.

All of it is stored in Forge storage, on Atlassian's infrastructure.

## What Chesterton sends elsewhere

Nothing. Chesterton calls no external services and uses no third-party analytics or tracking.

## Comments

Reports that Chesterton posts as Jira comments leave out work items that have a security level, because everyone who can see the commented work item can read them.

## Deleting data

Site admins can delete recorded rationale on the Chesterton admin page. Uninstalling the app deletes its Forge storage.

## Contact

Questions or requests: open an issue at https://github.com/Koshorajay/Chesterton/issues
