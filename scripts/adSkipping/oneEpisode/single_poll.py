"""Check the installed worker and run one scoped command without starting the timer."""

import json
import os
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from session import PATH, PIN, R, aws, compact, verify_parent, worker_policy

HOME = Path.home()
CONFIG = HOME / ".config/tincan/worker.env"


def preflight():
    if (
        os.path.lexists(CONFIG)
        or (HOME / ".local/share/tincan-worker").resolve() != PIN
    ):
        raise RuntimeError("Unexpected worker installation")
    if any(
        shutil.which(name, path=PATH) is None
        for name in ["node", "codex", "curl", "ffmpeg", "ffprobe"]
    ):
        raise RuntimeError("Missing prerequisites")
    for unit, prop, want in [
        ("timer", "ActiveState", "inactive"),
        ("timer", "UnitFileState", "disabled"),
        ("service", "ActiveState", "inactive"),
    ]:
        val = subprocess.check_output(
            [
                "/usr/bin/systemctl",
                "--user",
                "show",
                "tincan-worker." + unit,
                "--property=" + prop,
                "--value",
            ],
            text=True,
        ).strip()
        if val != want:
            raise RuntimeError("Unexpected worker state")


def parameters(show, episode, activated_at):
    policy = worker_policy(show, episode)
    t = datetime.strptime(activated_at, "%Y-%m-%dT%H:%M:%S.%fZ").replace(
        tzinfo=timezone.utc
    )
    if t > datetime.now(timezone.utc) or activated_at != t.isoformat(
        timespec="milliseconds"
    ).replace("+00:00", "Z"):
        raise ValueError("Invalid activation timestamp")
    return policy, dict(
        R,
        PATH=PATH,
        AWS_CONFIG_FILE="/dev/null",
        AWS_EC2_METADATA_DISABLED="true",
        AWS_IGNORE_CONFIGURED_ENDPOINT_URLS="true",
        ACTIVATED_AT=activated_at,
        APPROVED_SHOWS=compact({show: "ordinary"}),
        CONCURRENCY="1",
        MAX_ATTEMPTS="1",
        DAILY_JOBS="4",
        DAILY_TURNS="160",
    )


def execute(code):
    with open("target") as source:
        i = json.load(source)
    eid = i["id"]["S"]
    policy, settings = parameters(i["podcastId"]["S"], eid, i["publishedAt"]["S"])
    preflight()
    verify_parent()
    token = aws(
        "sts",
        "get-federation-token",
        dict(Name="tincan-owner-once", DurationSeconds=3600, Policy=policy),
    )["Credentials"]
    settings.update(
        HOME=str(HOME),
        AWS_ACCESS_KEY_ID=token["AccessKeyId"],
        AWS_SECRET_ACCESS_KEY=token["SecretAccessKey"],
        AWS_SESSION_TOKEN=token["SessionToken"],
        TARGET=eid,
    )
    raise SystemExit(
        subprocess.run(
            ["node", "--import", "tsx", "--input-type=module", "-e", code],
            env=settings,
            cwd=PIN,
        ).returncode
    )
