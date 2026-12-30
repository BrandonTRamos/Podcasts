"""Install only changed, digest-pinned files from a verified CDK release."""
import gzip
import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path
from urllib.request import urlopen

ROOT = Path("/opt/tincan")


def digest(path):
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


def executable(name, url, member, archive_hash, binary_hash):
    live = ROOT / name
    if live.is_file() and digest(live) == binary_hash:
        return
    with tempfile.TemporaryDirectory(dir=ROOT) as directory:
        archive = Path(directory) / "archive"
        with urlopen(url, timeout=90) as response, archive.open("wb") as output:
            shutil.copyfileobj(response, output)
        if digest(archive) != archive_hash:
            raise ValueError("Invalid release archive")
        stage = Path(directory) / name
        with tarfile.open(archive) as source, stage.open("wb") as output:
            item = source.getmember(member)
            if not item.isfile():
                raise ValueError("Missing executable")
            with source.extractfile(item) as binary:
                shutil.copyfileobj(binary, output)
        if digest(stage) != binary_hash:
            raise ValueError("Invalid runtime")
        stage.chmod(0o755)
        stage.replace(live)


def install():
    executable(
        "node", "https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz",
        "node-v24.24.0-linux-x64/bin/node",
        "e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17",
        "33a44002e9325102d5c6b62ded489d780fa5de598991538bc3c83187718ce48f",
    )
    executable(
        "codex", "https://registry.npmjs.org/@openai/codex/-/codex-0.180.0-linux-x64.tgz",
        "package/vendor/x86_64-unknown-linux-musl/bin/codex",
        "237ce4730665925c4d49d870daf3a26605a24fdc60987abc939c47085ab44571",
        "046cfe6da4cb02263537141873d63f8a7b457062aabc4a47d99a08c37ccec51b",
    )
    bundle = json.loads(gzip.decompress((ROOT / "release.gz").read_bytes()))
    # cloud-init runs only on the first launch. Apply subsequent service
    # changes from the same verified release, without interrupting this job.
    bootstrap = ROOT / "bootstrap.sh"
    if not bootstrap.exists() or bootstrap.read_text() != bundle["bootstrap"]:
        subprocess.run(["/bin/bash", "-s"], input=bundle["bootstrap"], text=True, check=True)
        bootstrap.write_text(bundle["bootstrap"])
    live = ROOT / "worker.cjs"
    if not live.is_file() or live.read_text() != bundle["worker"]:
        next_file = ROOT / "worker.next"
        next_file.write_text(bundle["worker"])
        next_file.chmod(0o644)
        next_file.replace(live)
    config = Path("/run/tincan.json")
    config.write_text(json.dumps(dict(json.loads(config.read_text()), release=digest(ROOT / "release.gz"))))
    os.execv(ROOT / "node", ["node", str(live)])


if __name__ == "__main__":
    install()
