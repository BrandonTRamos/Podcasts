"""Only a live, matching GitHub release may supply an Xcode Cloud archive."""
import hashlib
import io
import json
import os
from pathlib import Path
import plistlib
import re
import sys
import time
from urllib.request import Request, urlopen
import zipfile

BASE = "https://api.github.com/repos/BrandonTRamos/Podcasts/actions/"


def get(path):
    request = Request(BASE + path)
    # Never forward credentials to the blob host on GitHub's download redirect.
    request.add_unredirected_header("Authorization", "Bearer " + os.environ["TINCAN_ARTIFACT_TOKEN"])
    with urlopen(request, timeout=30) as response:
        return response.read()


def require(ok):
    if not ok:
        raise ValueError("Invalid release")


def receive(root, env, read=get, pause=time.sleep):
    def api(path):
        return json.loads(read(path))

    build = env["CI_BUILD_ID"].lower()
    require(re.fullmatch(r"[a-z0-9-]+", build))
    name = "tincan-" + build
    for _ in range(30):
        matches = api("artifacts?name=" + name)["artifacts"]
        if matches:
            break
        pause(5)
    marker, = matches
    require(marker["name"] == name and not marker["expired"])
    run_id = marker["workflow_run"]["id"]
    run = api(f"runs/{run_id}")
    require(run["path"] == ".github/workflows/iphone-release.yml" and run["status"] == "in_progress")
    require(run["head_sha"] == env["CI_COMMIT"] and run["head_branch"] == env["CI_BRANCH"])
    require((run["head_branch"] == "main" and run["event"] in ("push", "schedule", "workflow_dispatch"))
            or (run["head_branch"].startswith("ticket/") and run["event"] == "workflow_dispatch"))
    with zipfile.ZipFile(io.BytesIO(read(f'artifacts/{marker["id"]}/zip'))) as archive:
        info = json.loads(archive.read("tincan-release.json"))
    release = f'{run["run_number"]}.{run["run_attempt"]}'
    require(info["sha"] == run["head_sha"] and info["release"] == release)
    artifact = int(info["artifact"])
    web = api(f"artifacts/{artifact}")
    require(not web["expired"] and web["name"] == "iphone-web" and web["workflow_run"]["id"] == run_id)
    data = read(f"artifacts/{artifact}/zip")
    require(hashlib.sha256(data).hexdigest() == info["digest"].removeprefix("sha256:"))
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        require(len(set(archive.namelist())) == len(archive.namelist()))
        require({"public/index.html", "config.xml", "capacitor.config.json"} <= set(archive.namelist()))
        for item in archive.infolist():
            path = Path(item.filename)
            require(not path.is_absolute() and ".." not in path.parts)
            require(item.filename in ("capacitor.config.json", "config.xml") or path.parts[0] == "public")
        archive.extractall(root)
    plist = root / "Info.plist"
    values = plistlib.loads(plist.read_bytes())
    values["TinCanRelease"] = release
    plist.write_bytes(plistlib.dumps(values, sort_keys=False))


if __name__ == "__main__":
    try:
        receive(Path("ios/App/App"), os.environ)
    except Exception:
        sys.exit("Could not verify the matching GitHub release and web bundle.")
