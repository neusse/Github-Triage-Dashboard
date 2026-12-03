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
