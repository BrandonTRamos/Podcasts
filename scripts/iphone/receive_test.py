"""Exercise the real handoff offline with synthetic Actions metadata and zip files."""
import hashlib
import io
import json
from pathlib import Path
import plistlib
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "ios/App/ci_scripts"))
from receive import receive


def packed(files):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return buffer.getvalue()


class Handoff(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / "Info.plist").write_bytes(plistlib.dumps({"CFBundleVersion": "101"}))
        self.run_data = dict(path=".github/workflows/iphone-release.yml", head_sha="abc", head_branch="main",
                             event="push", status="in_progress", run_number=42, run_attempt=2)
        self.web = {"config.xml": "", "public/index.html": "content", "capacitor.config.json": "{}"}
        self.info = dict(sha="abc", release="42.2", artifact="2")
        self.source = {"id": 99}

    def transfer(self):
        web = packed(self.web)
        self.info.setdefault("digest", hashlib.sha256(web).hexdigest())
        responses = {
            "artifacts?name=tincan-demo": {"artifacts": [dict(name="tincan-demo", expired=False,
                                                               workflow_run={"id": 99}, id=1)]},
            "runs/99": self.run_data, "artifacts/2": dict(name="iphone-web", expired=False, workflow_run=self.source),
            "artifacts/1/zip": packed({"tincan-release.json": json.dumps(self.info)}),
            "artifacts/2/zip": web,
        }
        receive(self.root, dict(CI_BUILD_ID="DEMO", CI_COMMIT="abc", CI_BRANCH="main"),
                lambda path: responses[path] if path.endswith("/zip") else json.dumps(responses[path]))

    def test_release(self):
        self.transfer()
        self.assertEqual((self.root / "public/index.html").read_text(), "content")
        self.assertEqual(plistlib.loads((self.root / "Info.plist").read_bytes()),
                         {"CFBundleVersion": "101", "TinCanRelease": "42.2"})

    def test_rejections(self):
        for target, key, value in (
            (self.run_data, "head_sha", "def"), (self.run_data, "event", "pull_request"),
            (self.run_data, "status", "cancelled"), (self.run_data, "path", ".github/workflows/iphone.yml"),
            (self.run_data, "run_attempt", 3), (self.source, "id", 98),
            (self.info, "digest", "corrupt"), (self.web, "public/../Info.plist", "bad")
        ):
            with self.subTest(key=key):
                old = target.get(key)
                target[key] = value
                if key != "digest":
                    self.info.pop("digest", None)
                with self.assertRaises(ValueError):
                    self.transfer()
                self.assertFalse((self.root / "public").exists())
                if old is None:
                    del target[key]
                else:
                    target[key] = old


if __name__ == "__main__":
    unittest.main()
