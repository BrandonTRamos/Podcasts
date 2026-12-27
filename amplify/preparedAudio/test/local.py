# Run from the repo root with uv run amplify/preparedAudio/test/local.py
# /// script
# dependencies = ["moto[server]==5.1.22"]
# ///
import logging
import os
import subprocess

from moto.server import ThreadedMotoServer

if os.environ.get("TINCAN_TEST_HTTP") != "1":
    logging.getLogger("werkzeug").setLevel(logging.WARNING)

server = ThreadedMotoServer(ip_address="127.0.0.1", port=0)
server.start()
try:
    _, port = server.get_host_and_port()
    subprocess.run(
        ["node", "--import", "tsx", "amplify/preparedAudio/test/storage.ts", str(port)],
        check=True,
    )
finally:
    server.stop()
