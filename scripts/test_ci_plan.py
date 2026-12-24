"""Guard against accidentally skipping a release check or accepting stale CI."""
import unittest
from unittest.mock import patch

import ci_plan as plan


class PlanTest(unittest.TestCase):
    def test_narrow_changes_keep_relevant_jobs(self):
        self.assertEqual(plan.scope(["components/chat/gallery.tsx", "scripts/eval-models.ts"]), {"browser"})
        self.assertEqual(plan.scope(["scripts/eval-models.ts", "lib/chat/example.test.ts"]), set())
        self.assertEqual(plan.scope(["test/browser/example.spec.ts"]), {"browser"})
        self.assertEqual(plan.scope(["app/api/example/route.ts"]), {"browser", "container"})

    def test_mixed_and_unrecognized_changes_keep_all_checks(self):
        for path in ("drizzle/001.sql", "lib/db/schema/user.ts", "scripts/public-snapshot.sh",
                     "scripts/private/public_snapshot.py", "scripts/migrate.mjs", "pnpm-lock.yaml",
                     "Dockerfile", ".github/workflows/ci.yml", "unknown"):
            with self.subTest(path=path):
                self.assertEqual(plan.scope(["components/view.tsx", path]), plan.FULL)
        self.assertEqual(plan.scope([]), plan.FULL)

    @patch("ci_plan.api")
    def test_only_a_successful_run_for_the_same_repository_and_tree_qualifies(self, api):
        run = dict(event="pull_request", conclusion="success", head_sha="tip", run_attempt=2,
                   id=42, head_repository=dict(full_name="owner/app"), html_url="fixture")
        receipt = dict(name="verified-base-tree-2", expired=False)

        def matches():
            api.side_effect = [dict(workflow_runs=[run]), dict(artifacts=[receipt])]
            return plan.verified("owner/app", "tip", "base", "tree")

        self.assertTrue(matches())
        for key, value in (("event", "push"), ("conclusion", "failure"), ("head_sha", "stale"),
                           ("head_repository", dict(full_name="fork/app")), ("run_attempt", 3)):
            with self.subTest(key=key), patch.dict(run, {key: value}):
                self.assertFalse(matches())
        for bad in (dict(expired=True), dict(name="verified-other-tree-2"), dict(name="verified-base-other-2")):
            with self.subTest(bad=bad), patch.dict(receipt, bad):
                self.assertFalse(matches())

    @patch("ci_plan.verified", return_value=True)
    @patch("ci_plan.git")
    def test_merge_and_fast_forward_select_the_actual_pr_tip(self, git, verified):
        event = dict(before="base", repository=dict(full_name="owner/app"))
        git.side_effect = ["base tip", "parent", "tip"]
        for _ in range(2):
            self.assertTrue(plan.reuse(event, "tree"))
            verified.assert_called_with("owner/app", "tip", "base", "tree")
        self.assertFalse(plan.reuse(dict(event, forced=True), "tree"))
