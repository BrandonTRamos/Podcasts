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
        import session
        import single_poll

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
