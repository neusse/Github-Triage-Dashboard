import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import jobs
import triage
from project_config import parse_project, target_config, write_json


class RepositoryConfigurationTest(unittest.TestCase):
    def test_minimal_target_has_no_project_specific_policy(self):
        project = parse_project({"repo": "Team/Example"})
        self.assertIsNone(project.base_branch)
        self.assertFalse(project.maintainers)
        self.assertEqual(project.labels.status("triage"), "needs-triage")
        self.assertEqual(project.labels.status("ready-for-human"), "ready-for-human")
        self.assertEqual(project.labels.special["wontfix"], "wontfix")
        self.assertFalse(project.workflow.gate_commands)
        self.assertFalse(project.design_enabled())

    def test_env_override_cannot_reuse_another_repos_settings(self):
        config = {"repo": "Team/Example", "maintainers": ["alice"], "triage_reports_issue": 42,
                  "agent": "claude", "implement": {"gh_token_env": "EXAMPLE_BOT_TOKEN"}}
        original = parse_project(config)
        switched = parse_project(config, "Team/Other")
        self.assertEqual(switched.repo, "Team/Other")
        self.assertNotEqual(original.storage_path, switched.storage_path)
        self.assertEqual(switched.reports_issue, 0)
        self.assertFalse(switched.maintainers)
        self.assertEqual(target_config(config, switched.repo), {"agent": "claude"})
        self.assertEqual(original.storage_path, parse_project(config, "team/example").storage_path)

    def test_status_roles_match_custom_labels_and_leave_unmapped_labels_alone(self):
        project = parse_project({
            "repo": "Team/Example", "maintainers": ["alice"],
            "labels": {"statuses": {"needs-scope-review": "scope please", "design-review": "proposal submitted"},
                       "design_approved": "approved design"},
        })
        with patch.multiple(triage, PROJECT=project, LABELS=project.labels, WORKFLOW=project.workflow):
            self.assertEqual(triage.issue_stage(["Scope Please"], "needs-scope-review", "An issue",
                                               False, False, False), "scope")
            self.assertEqual(jobs._status_swap(["Scope Please", "status:unmapped"], "design-review"),
                             ["--add-label", "proposal submitted", "--remove-label", "Scope Please"])
            self.assertEqual(jobs._status_swap(["Scope Please"], "in-progress"), [])

    def test_config_rejects_a_maintainer_gate_without_maintainers(self):
        with self.assertRaisesRegex(ValueError, "at least one maintainer"):
            parse_project({"repo": "Team/Example", "workflow": {"require_maintainer_review": True}})


class DesignReviewTest(unittest.TestCase):
    project = parse_project({
        "repo": "Team/Example", "maintainers": ["alice"],
        "labels": {"statuses": {"design-review": "design review", "in-progress": "in progress"},
                   "design_approved": "approved design"},
    })
    issue_url = "https://github.com/Team/Example/issues/42"

    def comment(self, body, author="alice", number=1):
        return {"author": {"login": author}, "body": body, "createdAt": "2026-11-29T00:00:00Z",
                "url": f"{self.issue_url}#issuecomment-{number}"}

    def read_design(self, comments, labels=("design review",), project=None):
        project = project or self.project
        live = {"state": "OPEN", "title": "Example issue", "url": self.issue_url, "assignees": [],
                "labels": [{"name": label} for label in labels], "comments": comments}
        with (patch.multiple(triage, PROJECT=project, WORKFLOW=project.workflow,
                             LABELS=project.labels, MAINTAINERS=project.maintainers),
              patch.object(triage, "gh_json", return_value=live),
              patch.object(jobs, "viewer", return_value="alice")):
            return jobs.read_design(42)

    def test_loads_maintainer_design_written_outside_dashboard(self):
        design = self.comment("## Design: use the existing module (#42)\n\nThe proposal.")
        discussion = self.comment("I read the design proposal for #42.", number=2)
        result = self.read_design([design, discussion])
        self.assertEqual(result["design"]["body"], design["body"])
        self.assertEqual(len(result["after"]), 1)
        self.assertTrue(result["approvable"])

    def test_shows_contributor_proposal_without_enabling_approval(self):
        design = self.comment("## Design proposal for #42\n\nThe proposal.", author="contributor")
        result = self.read_design([design])
        self.assertEqual(result["design"]["body"], design["body"])
        self.assertFalse(result["approvable"])
        self.assertFalse(result["implementable"])

    def test_can_read_design_without_an_approval_label_mapping(self):
        project = parse_project({"repo": "Team/Example", "maintainers": ["alice"]})
        design = self.comment("Design proposal for #42\n\nThe proposal.")
        result = self.read_design([design], project=project)
        self.assertEqual(result["design"]["body"], design["body"])
        self.assertFalse(result["approvable"])

    def test_prior_approval_does_not_authorize_a_new_proposal(self):
        first = self.comment("Design proposal for #42\n\nFirst proposal.")
        latest = self.comment("## Design: Revised approach (#42)\n\nNew proposal.", number=3)
        approval = self.comment("**Design approved** (maintainer decision)", number=2)
        result = self.read_design([first, approval, latest], labels=("approved design",))
        self.assertEqual(result["design"]["body"], latest["body"])
        self.assertTrue(result["staleApproval"])
        self.assertFalse(result["implementable"])

    def test_prior_design_does_not_override_progress_from_github(self):
        project = self.project
        with patch.multiple(triage, PROJECT=project, LABELS=project.labels, WORKFLOW=project.workflow):
            self.assertEqual(triage.issue_stage(["in progress"], "in-progress", "Example issue",
                                               True, False, False), "implementing")
            self.assertEqual(triage.issue_stage(["design review"], "design-review", "Example issue",
                                               True, True, False), "in-review")


class PinnedIssuesTest(unittest.TestCase):
    def test_keeps_pin_order_and_recognizes_report_runs(self):
        report = {"number": 40, "title": "Triage reports", "url": "https://github.com/Team/Example/issues/40",
                  "body": "\r\n".join([
                      "<!-- report:start 2026-11-30T16:00:00Z -->", "## Latest report", "<!-- report:end -->",
                      "<!-- report:start 2026-11-30T08:00:00Z -->", "## Previous report", "<!-- report:end -->",
                      "<!-- report:start 2026-11-29T16:00:00Z -->", "## Old report", "<!-- report:end -->",
                  ])}
        issue = {"number": 21, "title": "Issue tracker", "url": "https://github.com/Team/Example/issues/21",
                 "body": "- [ ] Track #10"}
        response = {"repository": {"pinnedIssues": {"nodes": [{"issue": issue}, None, {"issue": report}]}}}
        with patch.object(triage, "graphql", return_value=response):
            items = triage.pinned_issues()
        self.assertEqual([item["number"] for item in items], [21, 40])
        self.assertEqual(items[0]["body"], issue["body"])
        self.assertEqual(items[0]["reports"], [])
        self.assertEqual(items[1]["reports"], [
            {"at": "2026-11-30T16:00:00Z", "markdown": "## Latest report"},
            {"at": "2026-11-30T08:00:00Z", "markdown": "## Previous report"},
        ])


class PullRequestWorkflowTest(unittest.TestCase):
    def test_live_rules_merge_with_local_rules_on_a_branch_with_a_slash(self):
        project = parse_project({"repo": "Team/Example", "base_branch": "release/next",
                                 "workflow": {"required_checks": ["Extra checks"]}})
        response = {
            "repos/Team/Example/rules/branches/release%2Fnext": [[
                {"type": "pull_request", "parameters": {"required_approving_review_count": 2,
                                                       "allowed_merge_methods": ["squash", "rebase"]}},
                {"type": "required_status_checks", "parameters": {
                    "required_status_checks": [{"context": "Build"}],
                    "strict_required_status_checks_policy": True}},
            ]],
            "repos/Team/Example/branches/release%2Fnext": {"protected": True},
            "repos/Team/Example/branches/release%2Fnext/protection": {
                "required_status_checks": {"contexts": ["Integration"]},
                "required_conversation_resolution": {"enabled": True},
            },
        }
        with (patch.multiple(triage, PROJECT=project, WORKFLOW=project.workflow, REPO=project.repo),
              patch.object(triage, "repo_info", return_value={
                  "defaultBranchRef": {"name": "trunk"}, "isEmpty": False,
                  "mergeCommitAllowed": True, "squashMergeAllowed": True, "rebaseMergeAllowed": False}),
              patch.object(triage, "gh_json", side_effect=lambda args: response[args[1]])):
            rules = triage.read_rules()
        self.assertEqual(rules["required_checks"], ["Build", "Extra checks", "Integration"])
        self.assertEqual(rules["merge_method"], "squash")
        self.assertEqual(rules["approvals"], 2)
        self.assertTrue(rules["strict"])
        self.assertTrue(rules["thread_resolution"])

    def test_unprotected_pr_is_landable_and_can_still_get_a_draft_review(self):
        project = parse_project({"repo": "Team/Example", "maintainers": ["bob"]})
        head = "a" * 40
        pr = {
            "number": 4, "headRefOid": head, "baseRefName": "trunk", "headRefName": "feature",
            "title": "Example change", "author": {"login": "alice"}, "url": "https://github.com/Team/Example/pull/4",
            "isDraft": False, "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN", "reviewDecision": None,
            "additions": 1, "deletions": 0, "labels": {"nodes": [{"name": "unmapped"}]},
            "commits": {"nodes": [{"commit": {"oid": head}}], "totalCount": 1},
            "reviews": {"nodes": []}, "reviewThreads": {"nodes": []}, "closingIssuesReferences": {"nodes": []},
            "comments": {"nodes": [], "totalCount": 0}, "createdAt": None, "updatedAt": None,
            "editor": None, "lastEditedAt": None, "autoMergeRequest": None,
        }
        rules = {"strict": False, "approvals": 0, "required_checks": [], "thread_resolution": False,
                 "maintainer_review": False, "merge_method": "squash"}
        with (patch.multiple(triage, WORKFLOW=project.workflow, LABELS=project.labels, MAINTAINERS=project.maintainers),
              patch.object(triage, "base_branch", return_value="trunk")):
            result = triage.evaluate_pr(pr, rules, {})
            blocked = triage.evaluate_pr({**pr, "mergeStateStatus": "BLOCKED"}, rules, {})
            for mergeable, state, branch_state, verdict in (
                ("MERGEABLE", "BEHIND", "behind", "refresh"),
                ("CONFLICTING", "DIRTY", "conflict", "review"),
                ("UNKNOWN", "UNKNOWN", "unknown", "review"),
            ):
                with self.subTest(branch_state=branch_state):
                    changed = triage.evaluate_pr({**pr, "mergeable": mergeable, "mergeStateStatus": state}, rules, {})
                    self.assertEqual(changed["branchState"], branch_state)
                    self.assertEqual(changed["verdict"], verdict)
                    self.assertFalse(changed["gates"]["uptodate"]["ok"])
            needs_review = triage.evaluate_pr({**pr, "reviewDecision": "APPROVED"},
                                              {**rules, "maintainer_review": True}, {})
            self.assertFalse(needs_review["gates"]["review"]["ok"])
            self.assertEqual(jobs.review_candidates({"prs": [needs_review]}), [needs_review])
            for login, commit, current in (("bob", head, True), ("bob", "b" * 40, False), ("alice", head, False)):
                with self.subTest(login=login, commit=commit):
                    comment = {
                        "id": "comment-1", "url": pr["url"] + "#issuecomment-1", "createdAt": None,
                        "author": {"login": login}, "bodyText": "",
                        "body": f"<!-- example-exact-head-review:4:{commit} -->",
                    }
                    marked = triage.evaluate_pr({**pr, "comments": {"nodes": [comment], "totalCount": 1}}, rules, {})
                    self.assertEqual(marked["reviewCurrent"], current)
        self.assertEqual(result["verdict"], "needs-auth")
        self.assertEqual(result["mismatch"], [])
        self.assertEqual(jobs.review_candidates({"prs": [result]}), [result])
        self.assertIn("GitHub reports this PR is blocked", blocked["blockers"])

    def test_conflicting_pr_never_reaches_the_branch_update_mutation(self):
        pr = {"baseRefName": "main", "mergeable": "CONFLICTING", "mergeStateStatus": "DIRTY"}
        with (patch.object(jobs, "_live_pr", return_value=pr),
              patch.object(triage, "base_branch", return_value="main"),
              patch.object(triage, "graphql") as graphql):
            with self.assertRaisesRegex(ValueError, "Resolve the conflicts"):
                jobs.rebase_pr(42, "a" * 40)
            graphql.assert_not_called()

    def test_branch_update_pins_head_and_reports_pending_state(self):
        head = "a" * 40
        pr = {"id": "PR_42", "baseRefName": "main", "mergeable": "MERGEABLE", "mergeStateStatus": "BEHIND",
              "author": {"login": "alice"}, "isCrossRepository": False}
        with (patch.object(jobs, "_live_pr", return_value=pr),
              patch.object(triage, "base_branch", return_value="main"),
              patch.object(triage, "repo_info", return_value={"viewerPermission": "WRITE"}),
              patch.object(triage, "graphql", return_value={
                  "updatePullRequestBranch": {"pullRequest": {"headRefOid": head}}}) as graphql):
            result = jobs.rebase_pr(42, head)
        self.assertTrue(result["pending"])
        self.assertEqual(graphql.call_args.kwargs, {"id": "PR_42", "head": head})
        self.assertIn("expectedHeadOid:$head", graphql.call_args.args[0])

    def test_snapshot_diff_refuses_another_repo_or_branch(self):
        with self.assertRaisesRegex(ValueError, "same repository and base branch"):
            triage.diff({"repo": "Team/Example", "baseBranch": "trunk"},
                        {"repo": "Team/Other", "baseBranch": "trunk"})
        with self.assertRaisesRegex(ValueError, "same repository and base branch"):
            triage.diff({"repo": "Team/Example", "baseBranch": "trunk"},
                        {"repo": "Team/Example", "baseBranch": "release/next"})

    def test_missing_validation_executable_is_a_failed_gate_result(self):
        policy = parse_project({"repo": "Team/Example",
                                "workflow": {"gate_commands": [["nonexistent-workflow-executable-2fc337"]]}}).workflow
        with tempfile.TemporaryDirectory() as temp:
            tree = Path(temp)
            jid = "a" * 12
            (tree / jid).mkdir()
            with (patch.object(triage, "WORKFLOW", policy), patch.object(jobs, "JOBS_DIR", tree),
                  patch.object(jobs, "update"), patch.object(jobs, "impl_config", return_value={"gate_timeout_min": 1})):
                results = jobs.run_gate(jid, tree)
            self.assertEqual(len(results), 1)
            self.assertFalse(results[0]["ok"])


if __name__ == "__main__":
    unittest.main()


class WorkerCommandTest(unittest.TestCase):
    """The worker runs hidden: a git or gh command must fail rather than wait for input forever."""

    def test_a_command_that_reads_input_fails_instead_of_waiting(self):
        import sys
        with self.assertRaises(RuntimeError):
            jobs.run([sys.executable, "-c", "input()"], timeout=20)

    def test_a_hung_command_is_stopped_with_a_clear_error(self):
        import sys
        with self.assertRaisesRegex(RuntimeError, "did not finish"):
            jobs.run([sys.executable, "-c", "import time; time.sleep(30)"], timeout=0.5)

    def test_a_timeout_also_stops_the_commands_children(self):
        import sys
        import time
        with tempfile.TemporaryDirectory() as path:
            marker = Path(path) / "child-still-running"
            child = f"import time, pathlib; time.sleep(3); pathlib.Path({str(marker)!r}).write_text('x')"
            parent = f"import subprocess, sys, time; subprocess.Popen([sys.executable, '-c', {child!r}]); time.sleep(30)"
            with self.assertRaisesRegex(RuntimeError, "did not finish"):
                jobs.run([sys.executable, "-c", parent], timeout=1)
            time.sleep(4)
            self.assertFalse(marker.exists())

    def test_a_timeout_error_never_repeats_the_arguments(self):
        import sys
        secret = "https://x-access-token:ghs_SECRET@github.com/Team/Example.git"
        with self.assertRaises(RuntimeError) as caught:
            jobs.run_proc([sys.executable, "-c", "import time; time.sleep(30)", secret], timeout=0.5)
        self.assertIn("did not finish", str(caught.exception))
        self.assertNotIn("SECRET", str(caught.exception))

    def test_gh_and_the_git_it_starts_cannot_prompt(self):
        seen = {}

        class FakePopen:
            def __init__(self, args, **kwargs):
                seen.update(kwargs)
                self.returncode = 0

            def communicate(self, timeout=None):
                return "", ""

        with patch.object(jobs.subprocess, "Popen", FakePopen):
            jobs.run(["gh", "repo", "clone", "Team/Example", "dest"])
        self.assertIs(seen["stdin"], jobs.subprocess.DEVNULL)
        self.assertEqual(seen["env"]["GIT_TERMINAL_PROMPT"], "0")
        self.assertEqual(seen["env"]["GCM_INTERACTIVE"], "never")


class PostDesignTest(unittest.TestCase):
    def test_posting_a_design_reports_the_status_change_it_applies(self):
        project = parse_project({"repo": "Team/Example", "maintainers": ["alice"], "labels": {"statuses": {
            "design-needed": "status:design-needed", "design-review": "status:design-review"}}})
        needed, review = project.labels.status("design-needed"), project.labels.status("design-review")
        job = {"id": "abcabcabcabc", "status": "done", "target": "issue", "type": "design", "pr": 7,
               "url": "https://github.com/Team/Example/issues/7", "facts": {"statusAtStart": needed}}
        edits = []

        def fake_gh(args):
            edits.append(args)
            return "https://github.com/Team/Example/issues/7#issuecomment-1" if args[1] == "comment" else ""

        with tempfile.TemporaryDirectory() as path:
            (Path(path) / job["id"]).mkdir()
            with patch.multiple(triage, PROJECT=project, LABELS=project.labels, REPO="Team/Example",
                                MAINTAINERS=["alice"],
                                gh_json=lambda args: {"state": "OPEN", "labels": [{"name": needed}], "assignees": []},
                                gh=fake_gh), \
                 patch.multiple(jobs, JOBS_DIR=Path(path), load=lambda jid: job, viewer=lambda: "alice",
                                update=lambda jid, **fields: fields):
                result = jobs.post_issue(job["id"], "Design proposal for #7", {})
        self.assertEqual(result["posted"]["actions"], ["comment", f"status → {review}"])
        self.assertIn(["issue", "edit", "7", "-R", "Team/Example", "--add-label", review, "--remove-label", needed], edits)


class JobTreeTest(unittest.TestCase):
    @unittest.skipUnless(jobs.os.name == "nt", "the short worktree root is Windows-only")
    def test_windows_worktrees_leave_room_for_deep_build_paths(self):
        # The path that broke: cargo builds nng-sys through CMake, and MSBuild's tracker writes here.
        deepest = ("target/debug/build/nng-sys-40edf541af25d693/out/build/CMakeFiles/3.24.0-rc1/"
                   "CompilerIdC/Debug/CompilerIdC.tlog/link-cvtres.read.1.tlog")
        with patch.object(jobs, "WORK", Path("C:/Users/someone/Github-Triage-Dashboard/work/owner-example-org/repo-example-repository")):
            tree = jobs.job_tree("0047232683c2")
            self.assertNotEqual(tree, jobs.JOBS_DIR / "0047232683c2" / "tree")
            self.assertEqual(tree, jobs.job_tree("0047232683c2"))
            self.assertLess(len(str(tree / deepest)), 240)


class IssueRerunTest(unittest.TestCase):
    def test_a_discarded_draft_does_not_block_a_new_run_but_a_kept_one_does(self):
        row = {"number": 7, "title": "Example", "author": "dev", "url": "https://github.com/Team/Example/issues/7",
               "excluded": False, "assignees": [], "stage": "triage"}
        done = {"id": "aaaaaaaaaaaa", "type": "triage", "pr": 7, "status": "done", "dismissed": False}
        with tempfile.TemporaryDirectory() as path:
            write_json(Path(path) / "latest.json", {"issues": {"rows": [row]}, "prs": []})
            saved = []
            with patch.multiple(triage, SNAPDIR=Path(path), base_branch=lambda: "main"), \
                 patch.multiple(jobs, save=saved.append, _wake=jobs.threading.Event()):
                with patch.object(jobs, "list_jobs", lambda: [done]):
                    kept = jobs.enqueue_issue("triage", [7])
                with patch.object(jobs, "list_jobs", lambda: [{**done, "dismissed": True}]):
                    discarded = jobs.enqueue_issue("triage", [7])
        self.assertEqual(kept["created"], [])
        self.assertIn("already done", kept["skipped"][0]["reason"])
        self.assertEqual([j["pr"] for j in discarded["created"]], [7])


class JobTreeLayoutTest(unittest.TestCase):
    def test_a_worktree_made_before_short_paths_keeps_its_place_and_both_layouts_have_owners(self):
        with tempfile.TemporaryDirectory() as path:
            work = Path(path) / "work"
            with patch.multiple(jobs, WORK=work, JOBS_DIR=work / "jobs"):
                legacy = work / "jobs" / "aaaaaaaaaaaa" / "tree"
                legacy.mkdir(parents=True)
                self.assertEqual(jobs.job_tree("aaaaaaaaaaaa"), legacy)
                self.assertEqual(jobs.tree_owner(legacy), "aaaaaaaaaaaa")
                fresh = jobs.job_tree("bbbbbbbbbbbb")
                self.assertEqual(jobs.tree_owner(fresh), "bbbbbbbbbbbb")
                self.assertIsNone(jobs.tree_owner(Path(path) / "elsewhere" / "bbbbbbbbbbbb"))


class AgentOutputTest(unittest.TestCase):
    """A background task can wake a headless agent after it answers; the answer is then not the last message."""

    @staticmethod
    def stream(*texts, final):
        import json as _json
        lines = [_json.dumps({"type": "system", "subtype": "init"})]
        lines += [_json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": t}]}}) for t in texts]
        lines.append(_json.dumps({"type": "result", "subtype": "success", "is_error": False, "num_turns": 2,
                                  "total_cost_usd": 2.95, "result": final}))
        return "\n".join(lines)

    def test_the_pr_block_is_found_when_a_late_wake_up_ends_the_run(self):
        answer = "Done.\n===PR===\n## Summary\nLand patterns.\n===END===\nTITLE: feat(guidance): land patterns (#502)\nSUMMARY: one line"
        late = "The test monitor that just expired was watching the first test run. The PR body above is final."
        with tempfile.TemporaryDirectory() as path:
            res = jobs.agent_result("claude", self.stream("Working on it.", answer, late, final=late), 0, Path(path))
            self.assertEqual(res["total_cost_usd"], 2.95)
            self.assertTrue((Path(path) / "agent.jsonl").is_file())
        out = jobs.parse_impl(jobs.agent_text(res, jobs.PR_OUT_RE))
        self.assertEqual(out["prTitle"], "feat(guidance): land patterns (#502)")
        self.assertEqual(out["body"], "## Summary\nLand patterns.")
        # The old behaviour, parsing only the final message, lost the PR text.
        self.assertEqual(jobs.parse_impl(res["result"])["prTitle"], "")

    def test_a_review_answered_before_a_late_message_still_parses(self):
        review = "===REVIEW===\nLooks right.\n===END===\nDECISION: COMMENT\nSUMMARY: no findings"
        with tempfile.TemporaryDirectory() as path:
            res = jobs.agent_result("claude", self.stream(review, "Leftover wake-up; nothing changed.",
                                                          final="Leftover wake-up; nothing changed."), 0, Path(path))
        self.assertEqual(jobs.parse(jobs.agent_text(res, jobs.OUT_RE)), ("Looks right.", "COMMENT", "no findings"))

    def test_no_answer_anywhere_still_reports_the_format_failure(self):
        with tempfile.TemporaryDirectory() as path:
            res = jobs.agent_result("claude", self.stream("No block here.", final="No block here."), 0, Path(path))
            self.assertIn("did not follow the format", jobs.parse_impl(jobs.agent_text(res, jobs.PR_OUT_RE))["summary"])
            with self.assertRaises(RuntimeError):
                jobs.agent_result("claude", '{"type": "system"}', 1, Path(path))
