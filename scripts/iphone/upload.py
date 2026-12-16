"""Supervise one altool invocation. Only fixed messages and elapsed seconds are public."""

import os
import re
import select
import signal
import subprocess
import sys
import time


HEARTBEAT = 60
SLOW = 10 * HEARTBEAT
LIMIT = 16 * 1024
CHECK = "Check App Store Connect before any retry."


def reason(streams):
    # Match an error record, never a bare number, URL fragment or quoted log.
    # Only literals leave this function, including the code itself.
    for data in streams:
        if re.search(rb'(?m)^[ \t]*ERROR ITMS-90161: "?Invalid Provisioning Profile\.', data):
            return "ITMS-90161 (invalid provisioning profile)."
        if re.search(rb'(?m)^[ \t]*ERROR ITMS-90035: "?Invalid Signature\.', data):
            return "ITMS-90035 (invalid signature)."
    return "No recognized upload error."


def upload(command, clock=time.monotonic):
    interrupted = 0

    def cancel(signum, _frame):
        # Never raise midway through spawning or reaping the child.
        nonlocal interrupted
        interrupted = 128 + signum

    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, cancel)

    start = clock()
    print("Starting TestFlight upload.", flush=True)
    next_tick = HEARTBEAT
    warned = False
    status = None
    streams = {}
    child = None
    if not interrupted:
        try:
            child = subprocess.Popen(command, start_new_session=True, stdin=subprocess.DEVNULL,
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        except FileNotFoundError:
            status = 127
        except PermissionError:
            status = 126
        except OSError:
            status = 1

    if child is not None:
        try:
            # Drain both pipes even after the in-memory diagnostic limit. Keep
            # them separate so fragments cannot combine into an error record.
            streams = {child.stdout: bytearray(), child.stderr: bytearray()}
            active = list(streams)
            while not interrupted:
                # A descendant may hold a pipe open, or altool may close both
                # early. Neither EOF nor silence tells us the upload finished.
                # After exit, collect any final buffered errors without waiting
                # on descendants or letting their output extend the read.
                if status is not None:
                    active = [pipe for pipe in active if len(streams[pipe]) < LIMIT]
                ready, _, _ = select.select(active, [], [], 0.25 if status is None else 0)
                if status is not None and not ready:
                    break
                for pipe in ready:
                    chunk = os.read(pipe.fileno(), 65536)
                    if not chunk:
                        active.remove(pipe)
                    data = streams[pipe]
                    data.extend(chunk[:LIMIT - len(data)])
                status = child.poll()
                if status is not None:
                    continue
                elapsed = int(clock() - start)
                if elapsed >= next_tick and not interrupted:
                    print(f"TestFlight uploader still running after {elapsed}s.", flush=True)
                    next_tick = (elapsed // HEARTBEAT + 1) * HEARTBEAT
                    if elapsed >= SLOW and not warned:
                        print("::warning::TestFlight upload has taken at least 10 minutes.", flush=True)
                        warned = True
        except Exception:
            # Never print supervisor exceptions or replace an observed exit.
            if status is None:
                status = 1
        finally:
            # The Popen context closes both pipes and waits even if signaling
            # fails. An exiting group can return EPERM on macOS.
            with child:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except (ProcessLookupError, PermissionError):
                    if child.poll() is None:
                        child.kill()

    elapsed = int(clock() - start)
    if interrupted or status < 0:
        print(f"::error::TestFlight upload interrupted after {elapsed}s. {CHECK}", flush=True)
        return interrupted or 128 - status
    if status:
        print(f"::error::TestFlight upload failed after {elapsed}s. {reason(streams.values())} {CHECK}", flush=True)
        return status
    print(f"TestFlight upload command completed after {elapsed}s.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(upload(sys.argv[1:]))
