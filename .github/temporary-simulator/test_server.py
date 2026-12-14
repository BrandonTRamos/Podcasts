import http.client
import plistlib
import tempfile
import threading
import unittest
from pathlib import Path
from server import serve, Verdict
from entitlements import has_app_id


class Diagnostics(unittest.TestCase):
    def test_only_allowlisted_errors_are_printable(self):
        message = "email session-unconfirmed keychain-read status=-34018 unlocked=true"
        result = Verdict()
        with self.assertRaisesRegex(ValueError, "^app failure / " + message + "$"):
            result.accept("failure " + message)
        for bad in [message + "\nextra", "email untrusted", "unknown login", message.replace("-34018", "private")]:
            with self.assertRaisesRegex(ValueError, "^expected ios$"):
                result.accept("failure " + bad)
        self.assertEqual(result.index, 0)

    def test_simulator_app_identifier(self):
        with tempfile.TemporaryDirectory() as tmp:
            executable = Path(tmp) / "App"
            for identifier, expected in [("com.brandontramos.tincan", True),
                                         ("SIMULATOR.com.brandontramos.tincan", True),
                                         ("org.invalid", False)]:
                data = plistlib.dumps({"application-identifier": identifier}) + b"\0"
                executable.write_bytes(b"head" + data + b"tail")
                commands = f"""
                sectname __entitlements
                 segname __TEXT
                    addr 0x0000000100000004
                    size {len(data):#018x}
                  offset 4
                """
                self.assertEqual(has_app_id(executable, commands), expected)
                self.assertFalse(has_app_id(executable, ""))


class Fixture(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        (root / "tone.m4a").write_bytes(b"0123456789")
        (root / "cover.jpg").write_bytes(b"cover")
        server = serve(root, 0)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        self.client = http.client.HTTPConnection(*server.server_address, timeout=2)
        self.addCleanup(self.client.close)

    def test_missing_or_wrong_checkpoint_fails(self):
        result = Verdict()
        with self.assertRaises(ValueError):
            result.accept("done")
        with self.assertRaises(ValueError):
            result.accept("failure")

    def test_audio_ranges(self):
        self.client.request("GET", "/tone.m4a", headers={"Range": "bytes=2-4"})
        reply = self.client.getresponse()
        self.assertEqual(reply.status, 206)
        self.assertEqual(reply.getheader("Content-Range"), "bytes 2-4/10")
        self.assertEqual(reply.read(), b"234")

    def test_shelf_requires_login(self):
        self.client.request("GET", "/api/libraries")
        self.assertEqual(self.client.getresponse().status, 401)


if __name__ == "__main__":
    unittest.main()
