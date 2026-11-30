# Workflow guide

Use the repository selector to focus on one GitHub repository. **Overview** summarizes its active queues. **Issues**, **PR queue**, and **CI & rules** show the underlying items. **Changes** compares snapshots and lets you mark the current one as seen.

In **Overview → Pinned issues**, choose an issue to render its GitHub description. A pinned triage report displays the latest and previous saved runs. The dashboard remembers your selection for each repository in this browser. **Close preview** clears the selection. Use **Refresh pins** to pick up changes made on GitHub.

## Work across repositories

Open **Inbox** to see pending work across saved repositories. Filter by repository or select **Refresh all repositories** to update coverage. The Inbox reports stale, missing, and failed snapshot refreshes so you can judge how current the decision queue is.

| Inbox entry | Where it takes you |
| --- | --- |
| Draft awaiting review | **Open draft** opens the editor in the correct repository. |
| Maintainer decision | Links to the repository’s decision queue and the issue on GitHub. |
| Failed or incomplete triage run | Opens the run history for diagnosis. |
| Missed automatic run | Opens the affected project’s schedule settings. |

Failed, incomplete, and missed triage runs appear for seven days. A manual run can prepare fresh drafts when an automatic slot was missed.

## Triage an issue and review a design

1. Open **Work → Issue pipeline**. The available stages depend on your [label mappings](configuration.md#label-mappings). Select a stage and choose **Draft triage**, **Draft scope**, or **Draft design** on an eligible issue.
2. Open **Work → Runs** to inspect the agent’s result. Edit the comment and review any proposed label changes before clicking **Post**. Items marked `ready-for-human` are reserved for people.
3. In **Design in review**, select **Review design** to read the proposal and the latest GitHub discussion. The dashboard recognizes comments starting with `Design proposal for #<issue>` or a `Design:` heading. It opens the latest maintainer proposal when available. Otherwise it shows the latest contributor proposal for reading. A configured maintainer must post or adopt it before it can be approved through the dashboard. A recorded approval for an earlier proposal blocks implementation of a newer proposal.
4. Start implementation from the approved design. The agent works in a local worktree. The dashboard runs configured validation commands, then presents the diff and editable PR details in **Runs**. Choose **Publish PR** to push the branch, open a PR, and apply the configured GitHub updates.

Use **Refresh** to pick up status labels and linked PRs changed directly on GitHub. When a project has a title exclusion pattern, use the **Excluded** stage to see which open issues match it.

## Review and land a pull request

Use **PR queue → Next action** to open a pull request, review its files, or view failing checks. Use **Update branch** when a conflict-free PR is behind its target. GitHub rebases the head you confirm, and the new head may need fresh checks and review. For a conflict, **Resolve conflicts** opens the GitHub editor. If the editor is unavailable, resolve the conflict locally or ask the author to update the branch. Use **Recheck queue** after changes on GitHub or a local push.

1. Open **Work → PR reviews**. Check the PRs you want to review and select **Review selected**, or use **Review all waiting**. A PR in the main list may also offer **Draft review**.
2. Open the completed draft in **Runs**. Edit the review and choose **Comment** or **Request changes**. A review of your own PR uses **Comment**. Posting requires your confirmation and checks that the reviewed head and base are current. Approval remains a separate action on GitHub.
3. A PR becomes eligible for **Land** after it passes the dashboard’s configured review and merge checks. Confirm the displayed commit to land it. The dashboard checks the live gates and current head again before asking GitHub to merge or queue the PR.

[Configure review and merge requirements](configuration.md#review-requirements-and-merge-settings) for each repository.
