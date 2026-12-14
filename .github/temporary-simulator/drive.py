"""Run only on the disposable simulator. One installation across both launches."""
from pathlib import Path
import queue
import ssl
import subprocess
import sys
import threading
import time

from server import serve, Verdict


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def run(root, device, bundle, data):
    def simctl(command):
        subprocess.run(["xcrun", "simctl", command, device, bundle], check=True, timeout=60)

    def copies():
        library = data / "Library"
        require(library.is_dir(), "missing app data container")
        downloads = library / "Application Support" / "ListenerDownloads"
        tone = (root / "tone.m4a").read_bytes()
        return sum(1 for path in downloads.rglob("*") if path.is_file()
                   and path.stat().st_size == len(tone) and path.read_bytes() == tone)

    server = serve(root, 8123)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(root / "server.pem", root / "server.key")
    server.socket = context.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    result = Verdict()
    requests = 0
    checkpoint = "ios"
    try:
        simctl("launch")
        while True:
            checkpoint = result.expected
            print("Waiting for", checkpoint)
            event, answer = server.events.get(timeout=150)
            code = result.accept(event)
            if code in ("A-shelf-cover", "A-restored", "A-cleared", "B-no-shelf", "done"):
                caches = data / "Library" / "Caches"
                present = any(p.is_file() for p in caches.glob("Audiobookshelf-*/**/catalog.json"))
                require(present == (code in ("A-shelf-cover", "A-restored")), "unexpected native shelf cache")
            if code == "A-downloaded":
                require(copies() == 1 and server.tone_requests > 0, "expected one complete native download")
                requests = server.tone_requests
            if code == "A-playing":
                require(server.tone_requests == requests, "A streamed instead of playing the stored copy")
            if code in ("A-cleared", "B-empty-late", "B-saved", "A-no-download", "done"):
                require(copies() == 0, "signed-out download still present")
            if code == "B-saved":
                require(server.tone_requests > requests, "B did not fetch the shared episode")
            print(f"PASS {result.index}/{len(result.steps)} {event}")
            answer.put(200)
            if code == "relaunch":
                time.sleep(1)
                simctl("terminate")
                server.phase = "resume"
                simctl("launch")
            if code == "done":
                print("PASS handover | one iPhone simulator, two launches | A saved and cleared | "
                      "B isolated, streamed and unsubscribed | A queue and position restored, download absent")
                return
    except (ValueError, queue.Empty, subprocess.SubprocessError) as error:
        # Only our fixed checkpoint names and diagnostic strings reach the public log.
        reason = str(error) if isinstance(error, ValueError) else type(error).__name__
        print(f"::error::FAIL handover after {result.index} checkpoints, checking {checkpoint} ({reason})")
        raise SystemExit(1)


if __name__ == "__main__":
    run(Path(sys.argv[1]), sys.argv[2], sys.argv[3], Path(sys.argv[4]))
