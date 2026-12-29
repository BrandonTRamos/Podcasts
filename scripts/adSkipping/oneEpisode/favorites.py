"""Poll the owner's current favorites with one temporary session per show."""

import fcntl
import hashlib
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from http.client import HTTPException
from pathlib import Path

import session
import single_poll
from public_feed import public_feed


def favorites():
    owner = {"S": session.OWNER}
    request = dict(
        TableName=session.R["PODCASTS_TABLE"],
        ConsistentRead=True,
        ProjectionExpression="id,listenerId,favoriteOrder,feedUrl,title",
        FilterExpression="listenerId = :owner AND attribute_type(favoriteOrder, :number)",
        ExpressionAttributeValues={":owner": owner, ":number": {"S": "N"}},
    )
    shows = {}
    while True:
        page = session.aws("dynamodb", "scan", request)
        for row in page["Items"]:
            if row.get("listenerId") == owner and "N" in row.get("favoriteOrder", {}):
                show = row["id"]["S"]
                session.validate_show(show)
                shows[show] = row
        if not page.get("LastEvaluatedKey"):
            return shows
        request["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def snapshot(path, shows, now):
    # Preserve each continuing show's activation across restarts. A new favorite
    # can have released an episode since the last poll, but skip its older archive.
    last = json.loads(path.read_text()) if path.exists() else {"at": now, "shows": {}}
    starts = {show: last["shows"].get(show, last["at"]) for show in sorted(shows)}
    temp = path.with_suffix(".new")
    temp.write_text(session.compact(dict(at=now, shows=starts)))
    temp.replace(path)
    return starts


def poll(show, start, feed_hash):
    token = session.aws(
        "sts", "get-federation-token",
        dict(Name="tincan-favorite", DurationSeconds=10800, Policy=session.favorite_policy(show)),
    )["Credentials"]
    env = dict(
        session.R,
        PATH=session.PATH,
        HOME=str(Path.home()),
        AWS_CONFIG_FILE="/dev/null",
        AWS_EC2_METADATA_DISABLED="true",
        AWS_IGNORE_CONFIGURED_ENDPOINT_URLS="true",
        AWS_ACCESS_KEY_ID=token["AccessKeyId"],
        AWS_SECRET_ACCESS_KEY=token["SecretAccessKey"],
        AWS_SESSION_TOKEN=token["SessionToken"],
        ACTIVATED_AT=start,
        FAVORITE_SHOW=show,
        FAVORITE_FEED_SHA256=feed_hash,
    )
    result = subprocess.run(
        ["node", "--import", "tsx", "scripts/adSkipping/schedule.ts"],
        cwd=session.PIN, env=env, capture_output=True, text=True,
    )
    report = json.loads(result.stdout)
    if report.get("requireFavorite") is not True or (result.returncode and not report["failed"]):
        raise RuntimeError("Unexpected worker response")
    return report


def run():
    single_poll.preflight()
    session.verify_parent()
    scope = [session.R["PREPARED_AUDIO_BUCKET"], session.R["PREPARED_AUDIO_TABLE"], session.OWNER]
    key = hashlib.sha256(session.compact(scope).encode()).hexdigest()
    root = Path.home() / ".local/state/tincan" / key
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    shows = favorites()
    starts = snapshot(root / "favorites.json", shows, now)
    totals = dict(published=0, failed=0, backlog=0, exhausted=0)
    errors = 0
    skipped = 0
    paused = False
    for show, start in starts.items():
        try:
            feed_hash = public_feed(shows[show])
            if feed_hash is None:
                skipped += 1
                continue
            report = poll(show, start, feed_hash)
            for name in totals:
                totals[name] += report[name]
            paused |= report["paused"]
        except (OSError, HTTPException, ValueError, KeyError, TypeError, RuntimeError, subprocess.SubprocessError):
            errors += 1
    print(session.compact(dict(favorites=len(starts), skipped=skipped, errors=errors, paused=paused, **totals)))
    return int(bool(errors or totals["failed"]))


if __name__ == "__main__":
    os.umask(0o077)
    try:
        # The manual skill holds this same lock from selection through verification.
        with Path(__file__).with_name("run.py").open() as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            sys.exit(run())
    except Exception:
        sys.exit("TinCan favorites check failed")
