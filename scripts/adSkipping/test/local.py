# uv run scripts/adSkipping/test/local.py
# /// script
# dependencies = ["moto[server]==5.1.22"]
# ///
import logging
import os
import shutil
import subprocess
import tempfile
from moto.server import ThreadedMotoServer

if os.environ.get("TINCAN_TEST_HTTP") != "1":
    logging.getLogger("werkzeug").setLevel(logging.WARNING)

server = ThreadedMotoServer(ip_address="127.0.0.1", port=0)
server.start()
try:
    _, port = server.get_host_and_port()
    with tempfile.TemporaryDirectory() as home:
        # Never resolve the real Codex executable, even if the replay is missing.
        for name in ("node", "curl", "ffmpeg", "ffprobe"):
            os.symlink(shutil.which(name), os.path.join(home, name))
        for suite in ("schedule", "cloud"):
            subprocess.run(
                ["node", "--import", "tsx", f"scripts/adSkipping/test/{suite}.ts"],
                env=dict(PATH=home, HOME=home, TMPDIR=home,
                         AWS_ENDPOINT_URL=f"http://127.0.0.1:{port}", AWS_REGION="us-east-1",
                         AWS_ACCESS_KEY_ID="fixture", AWS_SECRET_ACCESS_KEY="fixture",
                         AD_SKIPPING_GATE_TABLE="pilot-gate"),
                check=True,
            )
finally:
    server.stop()
