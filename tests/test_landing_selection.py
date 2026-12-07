import unittest
from unittest.mock import patch

import jobs
import triage


def selection(*numbers):
    return {"landing": {"pullRequests": {"totalCount": len(numbers), "nodes": [{"number": n} for n in numbers]}}}


class LandingSelectionTest(unittest.TestCase):
    def test_repository_opt_in_and_unique_open_selection(self):
        self.assertIsNone(triage.landing_gate({"landing": None}, 4))
        self.assertTrue(triage.landing_gate(selection(4), 4)["ok"])
        for state in (selection(), selection(3, 4), selection(3)):
            self.assertFalse(triage.landing_gate(state, 4)["ok"])
        # Only an empty selection offers the dashboard's Select button; it never moves someone else's choice.
        self.assertEqual([bool(triage.landing_gate(s, 4).get("selectable")) for s in (selection(), selection(3, 4), selection(3))],
                         [True, False, False])

    def test_stale_selection_blocks_land_and_rebase_at_write_time(self):
        head = "a" * 40
        live = {"number": 4, "id": "id", "baseRefName": "main", "isCrossRepository": False,
                "author": {"login": "a"}, "mergeStateStatus": "BEHIND", "mergeable": "MERGEABLE"}
        changed = selection(5) | {"viewerPermission": "WRITE"}
        with (patch.object(triage, "repo_info", return_value=changed),
              patch.object(triage, "paged", return_value=[live]), patch.object(triage, "read_rules"),
              patch.object(triage, "evaluate_pr", return_value={"head": head, "verdict": "ready"}),
              patch.object(jobs, "_live_pr", return_value=live),
              patch.object(triage, "base_branch", return_value="main"),
              patch.object(triage, "gh") as command, patch.object(triage, "graphql") as mutation):
            for action in (jobs.land_pr, jobs.rebase_pr):
                with self.assertRaisesRegex(ValueError, "Selected PR #5"):
                    action(4, head)
            command.assert_not_called()
            mutation.assert_not_called()

    def test_select_applies_the_label_only_when_no_open_pr_is_selected(self):
        def run(state, number=4, permission="WRITE", pr_state="OPEN"):
            with (patch.object(triage, "repo_info", return_value=state | {"viewerPermission": permission}),
                  patch.object(triage, "gh_json", return_value={"state": pr_state}),
                  patch.object(triage, "gh") as command):
                try:
                    return jobs.select_landing(number), command
                except ValueError as exc:
                    command.assert_not_called()  # a refusal never writes to GitHub
                    return str(exc), command

        result, command = run(selection())
        self.assertEqual(result, {"number": 4, "selected": True})
        command.assert_called_once_with(["pr", "edit", "4", "-R", triage.REPO, "--add-label", "landing:next"])

        self.assertEqual(run(selection(4))[0], {"number": 4, "selected": True})  # already selected: no write
        run(selection(4))[1].assert_not_called()
        self.assertIn("PR #5 is already selected", run(selection(5))[0])
        self.assertIn("Multiple open PRs", run(selection(3, 5))[0])
        self.assertIn("does not use landing:next", run({"landing": None})[0])
        self.assertIn("write access", run(selection(), permission="READ")[0])
        self.assertIn("PR #4 is merged", run(selection(), pr_state="MERGED")[0])

    def test_concurrent_selects_label_at_most_one_pr(self):
        import threading
        import time
        labelled = []
        reads = threading.Barrier(2, timeout=1)

        def live_selection():
            state = selection(*labelled) | {"viewerPermission": "WRITE"}
            try:
                reads.wait()  # without serialization, both requests read the empty selection here
            except threading.BrokenBarrierError:
                pass
            return state

        def add_label(args):
            time.sleep(0.05)
            labelled.append(int(args[2]))

        results = {}

        def select(n):
            try:
                results[n] = jobs.select_landing(n)
            except ValueError as exc:
                results[n] = str(exc)

        with (patch.object(triage, "repo_info", side_effect=live_selection),
              patch.object(triage, "gh_json", return_value={"state": "OPEN"}),
              patch.object(triage, "gh", side_effect=add_label)):
            threads = [threading.Thread(target=select, args=(n,)) for n in (4, 5)]
            for t in threads:
                t.start()
            for t in threads:
                t.join()
        self.assertEqual(len(labelled), 1, results)
        loser = 5 if labelled == [4] else 4
        self.assertIn(f"PR #{labelled[0]} is already selected", results[loser])
