"""Owner-scoped AWS access for the TinCan one-episode skill."""

import json
import os
import pathlib
import re
import subprocess


def settings():
    path = pathlib.Path.home() / ".config/tincan/one-episode/settings.json"
    info = path.lstat()
    if (
        not path.is_file()
        or path.is_symlink()
        or info.st_uid != os.getuid()
        or info.st_mode & 0o077
    ):
        raise RuntimeError("Expected private owner settings")
    data = json.loads(path.read_text())
    expected = set(
        json.loads(
            pathlib.Path(__file__).with_name("settings.example.json").read_text()
        )
    )
    if data.keys() != expected or not all(
        isinstance(v, str) and v.strip() for v in data.values()
    ):
        raise ValueError("Invalid one-episode settings")
    return data


R = settings()
PIN = pathlib.Path(R.pop("worker"))
PATH = R.pop("path")
ACCOUNT = R.pop("account")
OWNER = R["PREPARED_AUDIO_LISTENER_ID"]
REGION = R["AWS_REGION"]


def compact(obj):
    return json.dumps(obj, separators=(",", ":"))


def allow(resource, actions, keys=None, attributes=None, *, prefix=False):
    item = dict(Effect="Allow", Action=actions, Resource=resource)
    if keys:
        operator = "ForAllValues:StringLike" if prefix else "ForAllValues:StringEquals"
        conditions = {operator: {"dynamodb:LeadingKeys": [keys]}}
        if attributes:
            exact = conditions.setdefault("ForAllValues:StringEquals", {})
            exact["dynamodb:Attributes"] = attributes.split()
        item["Condition"] = conditions
    return item


def table(key):
    return f"arn:aws:dynamodb:{REGION}:{ACCOUNT}:table/{R[key]}"


def policy(statements):
    body = compact({"Version": "2012-10-17", "Statement": statements})
    if len(body) > 2048:
        raise ValueError("Session policy exceeds STS limit")
    return body


GET = "dynamodb:GetItem"
GATE = table("AD_SKIPPING_GATE_TABLE")


def validate_show(show):
    if not re.fullmatch(
        "[a-f0-9]{64}|[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}", show
    ):
        raise ValueError("Expected a single show")


def worker_policy(show, episode):
    validate_show(show)
    if not re.fullmatch(show + ":[a-f0-9]{32}", episode):
        raise ValueError("Expected a single show and a matching episode")
    return _policy_for_show(show, episode)


def favorite_policy(show):
    validate_show(show)
    return _policy_for_show(show, None)


def _policy_for_show(show, episode):
    episodes = table("PLAYBACK_EPISODES_TABLE")
    favorite = episode is None
    fields = "id listenerId favoriteOrder feedUrl" if favorite else "id listenerId"
    return policy(
        [
            allow(GATE, [GET, "dynamodb:ConditionCheckItem"], "pilot"),
            allow(
                episodes + "/index/" + R["EPISODES_DATE_INDEX"],
                "dynamodb:Query",
                OWNER,
                "id listing publishedAt listenerId podcastId",
            ),
            allow(
                episodes,
                GET,
                show + ":*" if favorite else episode,
                "id listenerId podcastId enclosureUrl listing publishedAt",
                prefix=favorite,
            ),
            allow(table("PODCASTS_TABLE"), GET, show, fields),
            allow(table("PREPARED_AUDIO_TABLE"), [GET, "dynamodb:PutItem"], OWNER),
            allow(
                "arn:aws:s3:::" + R["PREPARED_AUDIO_BUCKET"] + "/" + OWNER + "/*",
                ["s3:GetObject", "s3:PutObject"],
            ),
        ]
    )


def aws(service, operation, payload):
    env = dict(
        HOME=os.environ["HOME"],
        PATH="/usr/local/bin:/usr/bin:/bin",
        AWS_EC2_METADATA_DISABLED="true",
        AWS_RETRY_MODE="standard",
        AWS_MAX_ATTEMPTS="1",
        AWS_IGNORE_CONFIGURED_ENDPOINT_URLS="true",
    )
    with os.fdopen(os.memfd_create("tincan-request"), "wb") as request:
        request.write(compact(payload).encode())
        request.flush()
        request.seek(0)
        fd = request.fileno()
        res = subprocess.run(
            [
                "/usr/local/bin/aws",
                service,
                operation,
                "--region",
                REGION,
                "--cli-input-json",
                f"file:///proc/self/fd/{fd}",
                "--no-cli-pager",
                "--output",
                "json",
            ],
            pass_fds=[fd],
            env=env,
            text=True,
            capture_output=True,
            timeout=40,
        )
    if res.returncode:
        match = re.search(r"An error occurred \(([A-Za-z]+)\)", res.stderr)
        raise RuntimeError(operation + " " + (match.group(1) if match else "failed"))
    return json.loads(res.stdout or "{}")


def verify_parent():
    principal = aws("sts", "get-caller-identity", {})
    if principal["Account"] != ACCOUNT or not principal["Arn"].startswith(
        "arn:aws:iam::" + ACCOUNT + ":user/"
    ):
        raise ValueError("Expected deployment IAM user")

    gate = aws(
        "dynamodb",
        "get-item",
        dict(
            TableName=R["AD_SKIPPING_GATE_TABLE"],
            Key={"id": {"S": "pilot"}},
            ConsistentRead=True,
        ),
    ).get("Item", {})
    if gate.get("owner") != {"S": OWNER} or gate.get("enabled") != {"BOOL": True}:
        raise RuntimeError("Owner test not enabled")
