# Workflow guide

The sidebar holds every view. **Today** covers all saved repositories. Pick a repository under **Repository** for the views below it: **Overview** summarizes its active queues, **PR queue** and **Issues** list the underlying items with the next action on each, and **Agent runs** lists every draft job. **Activity** collects what changed since your last look, alerts, CI runs, and branch rules. Mark the current snapshot as seen there. **Projects**, at the bottom of the sidebar, holds repository settings.

In **Overview → Pinned issues**, choose an issue to render its GitHub description. A pinned triage report displays the latest and previous saved runs. The dashboard remembers your selection for each repository in this browser. **Close preview** clears the selection. Use **Refresh pins** to pick up changes made on GitHub.

## Shared landing selection

Create the GitHub repository label `landing:next` to opt in. Have one coordinator
apply it to the next open PR. Everyone sees the same selection in the project
overview and Today view after refresh. Maintainers can propose a change in the
PR discussion. A selection identifies which branch to update or land. Existing
review, CI, authorization and head checks still apply.

When no open PR is selected or several are labelled, branch updates and merges
in the dashboard pause until the coordinator selects one. The server reads the
selection again when a maintainer clicks either action. Removing the label
definition from the repository restores the ordinary suggested order.

## Work from Today

**Today** is where the dashboard opens. It lists everything that needs you across saved repositories, in the order to work it. Select an item to open it in the detail pane beside the queue. If the item belongs to another repository, the dashboard switches to that repository without reloading the page.

| Group | What the detail pane shows |
| --- | --- |
| Review a draft | The agent’s draft in the editor. Edit it, then choose **Post to GitHub**. |
| Ready to land | The PR’s merge gates on its exact head and **Land**. |
| Decide | The issue’s description, latest comments, and the next pipeline action, such as **Draft scope**. |
| Needs a review | The PR’s merge gates and **Draft review**. PRs that already have a review draft for their current head are left out. |
| Fix a triage run | Why a scheduled run failed or was missed, with a link to the run history. |
| Agent working | Drafts in progress. Each moves to **Review a draft** when it finishes. |

Use <kbd>j</kbd> and <kbd>k</kbd> to move through the queue, <kbd>o</kbd> to open the selected item on GitHub, and <kbd>r</kbd> to refresh every repository. When you post, land, or start an agent, the queue updates and the next item opens. If you move away from a draft with unsaved edits, the dashboard asks first.

Filter the queue by repository with the selector above it. The queue reports repositories whose data is stale or could not be read, so you can judge how current it is. Failed, incomplete, and missed triage runs appear for seven days. A manual run can prepare fresh drafts when an automatic slot was missed.

## Triage an issue and review a design

1. Open **Issues**. The stage buttons follow your [label mappings](configuration.md#label-mappings). Each row shows its next action, such as **Draft triage**, **Draft scope**, or **Draft design**. Select a stage to draft several at once: check issues and choose **selected**, **next 3**, or **all**.
2. Open the draft from **Today**, the issue’s **Open draft** button, or **Agent runs** to inspect the agent’s result. Edit the comment and review any proposed label changes before clicking **Post**. Items marked `ready-for-human` are reserved for people.
3. In **Design in review**, select **Review design** to read the proposal and the latest GitHub discussion. The dashboard recognizes comments starting with `Design proposal for #<issue>` or a `Design:` heading. It opens the latest maintainer proposal when available. Otherwise it shows the latest contributor proposal for reading. A configured maintainer must post or adopt it before it can be approved through the dashboard. A recorded approval for an earlier proposal blocks implementation of a newer proposal.
4. Start implementation from the approved design. The agent works in a local worktree. The dashboard runs configured validation commands, then presents the diff and editable PR details in **Agent runs**. Choose **Publish PR** to push the branch, open a PR, and apply the configured GitHub updates.

Use **Refresh** to pick up status labels and linked PRs changed directly on GitHub. When a project has a title exclusion pattern, use the **Excluded** stage to see which open issues match it.

## Review and land a pull request

Use **PR queue → Next action** to open a pull request, review its files, or view failing checks. Use **Update branch** when a conflict-free PR is behind its target. GitHub rebases the head you confirm, and the new head may need fresh checks and review. For a conflict, **Resolve conflicts** opens the GitHub editor. If the editor is unavailable, resolve the conflict locally or ask the author to update the branch. Use **Recheck queue** after changes on GitHub or a local push.

1. Open **PR queue**. Choose **Draft review** on a PR waiting for a review of its current head, or **Draft reviews for waiting PRs** to queue all of them. Each row shows its review job’s status.
2. Open the completed draft from **Today** or **Agent runs**. Edit the review and choose **Comment** or **Request changes**. A review of your own PR uses **Comment**. Posting requires your confirmation and checks that the reviewed head and base are current. Approval remains a separate action on GitHub.
3. A PR becomes eligible for **Land** after it passes the dashboard’s configured review and merge checks. Confirm the displayed commit to land it. The dashboard checks the live gates and current head again before asking GitHub to merge or queue the PR.

[Configure review and merge requirements](configuration.md#review-requirements-and-merge-settings) for each repository.
