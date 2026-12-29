"""Offline regression checks using a disposable home and no AWS calls."""

import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch


class HelperTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        home = TemporaryDirectory()
        cls.addClassCleanup(home.cleanup)
        config = Path(home.name) / ".config/tincan/one-episode"
        config.mkdir(parents=True)
        cls.path = config / "settings.json"
        keys = json.loads(Path(__file__).with_name("settings.example.json").read_text())
        cls.data = dict.fromkeys(keys, "fixture")
        cls.path.write_text(json.dumps(cls.data))
        cls.path.chmod(0o600)
        env = patch.dict(os.environ, HOME=home.name)
        env.start()
        cls.addClassCleanup(env.stop)
        import favorites
        import session
        import single_poll

        cls.favorites = favorites
        cls.session = session
        cls.poll = single_poll

    def test_only_matching_episode(self):
        for show in ("a" * 64, "12345678-abcd-abcd-abcd-123456789012"):
            episode = show + ":" + "b" * 32
            policy, env = self.poll.parameters(
                show, episode, "2020-01-01T00:00:00.000Z"
            )
            self.assertIn(
                [episode],
                [
                    s.get("Condition", {})
                    .get("ForAllValues:StringEquals", {})
                    .get("dynamodb:LeadingKeys")
                    for s in json.loads(policy)["Statement"]
                ],
            )
            self.assertEqual(json.loads(env["APPROVED_SHOWS"]), {show: "ordinary"})
            for bad in ("c" * 64 + ":" + "b" * 32, episode + "*", episode[:-1]):
                with self.assertRaises(ValueError):
                    self.session.worker_policy(show, bad)
        for bad in ("*", "a" * 63, "g" * 64):
            with self.assertRaises(ValueError):
                self.session.worker_policy(bad, bad + ":" + "b" * 32)

    def test_favorites_are_numeric_owner_rows_on_all_pages(self):
        def row(show, order, listener="fixture"):
            return dict(id={"S": show * 64}, listenerId={"S": listener}, favoriteOrder=order)

        cursor = {"id": {"S": "next"}}
        pages = [
            dict(Items=[row("a", {"N": "0"}), row("b", {"NULL": True})], LastEvaluatedKey=cursor),
            dict(Items=[row("c", {"N": "1.5"}), row("d", {"N": "1"}, "other")]),
        ]
        with patch.object(self.session, "aws", side_effect=pages) as aws:
            self.assertEqual(self.favorites.favorites(), {"a" * 64, "c" * 64})
            self.assertEqual(aws.call_args.args[2]["ExclusiveStartKey"], cursor)

    def test_activation_survives_restart_and_resets_after_removal(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "favorites.json"
            snapshot = self.favorites.snapshot
            self.assertEqual(snapshot(path, {"a"}, "first"), {"a": "first"})
            self.assertEqual(snapshot(path, {"a"}, "second"), {"a": "first"})
            self.assertEqual(snapshot(path, {"b"}, "third"), {"b": "second"})
            self.assertEqual(snapshot(path, set(), "fourth"), {})
            self.assertEqual(snapshot(path, {"a"}, "fifth"), {"a": "fourth"})

    def test_favorite_access_is_limited_to_one_show(self):
        show = "a" * 64
        statements = json.loads(self.session.favorite_policy(show))["Statement"]
        self.assertEqual(
            statements[2]["Condition"]["ForAllValues:StringLike"],
            {"dynamodb:LeadingKeys": [show + ":*"]},
        )
        podcast = statements[3]["Condition"]["ForAllValues:StringEquals"]
        self.assertEqual(podcast["dynamodb:LeadingKeys"], [show])
        self.assertIn("favoriteOrder", podcast["dynamodb:Attributes"])
        with self.assertRaises(ValueError):
            self.session.favorite_policy("*")

    def test_hourly_check_continues_after_one_show_fails_without_logging_ids(self):
        report = dict(published=1, failed=0, backlog=0, exhausted=0, paused=False)
        with (
            patch.object(self.poll, "preflight"),
            patch.object(self.session, "verify_parent"),
            patch.object(self.favorites, "favorites", return_value={"a" * 64, "b" * 64}),
            patch.object(self.favorites, "poll", side_effect=[RuntimeError("private"), report]) as poll,
            patch("builtins.print") as output,
        ):
            self.assertEqual(self.favorites.run(), 1)
            self.assertEqual(poll.call_count, 2)
            output.assert_called_once()
            self.assertEqual(json.loads(output.call_args.args[0]), dict(report, favorites=2, errors=1))

    def test_gate_required(self):
        identity = {"Account": "fixture", "Arn": "arn:aws:iam::fixture:user/test"}
        for gate in (
            {},
            {"Item": {"owner": {"S": "other"}, "enabled": {"BOOL": True}}},
            {"Item": {"owner": {"S": "fixture"}, "enabled": {"BOOL": False}}},
        ):
            with (
                patch.object(self.session, "aws", side_effect=[identity, gate]),
                self.assertRaises(RuntimeError),
            ):
                self.session.verify_parent()

    def test_private_settings_only(self):
        original = self.path.read_text()
        try:
            self.path.chmod(0o644)
            with self.assertRaises(RuntimeError):
                self.session.settings()
            self.path.chmod(0o600)
            self.path.write_text(
                json.dumps(dict(self.data, AWS_ACCESS_KEY_ID="unexpected"))
            )
            with self.assertRaises(ValueError):
                self.session.settings()
        finally:
            self.path.chmod(0o600)
            self.path.write_text(original)


if __name__ == "__main__":
    unittest.main()
