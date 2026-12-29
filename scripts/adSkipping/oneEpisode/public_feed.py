"""Confirm the exact subscription against TinCan's public podcast directory."""

import hashlib
import json
import re
from urllib.parse import quote_plus, unquote, urlsplit
from urllib.request import urlopen


PRIVATE = re.compile(
    r"(?<![a-z])(?:private|premium|members?|paid|patreon|subscriber[s]?|"
    r"supporters?|ad[-_ ]?free|token|auth|secret|exclusive)(?![a-z])", re.I
)


def search(title):
    # Send only ordinary title words to the same catalog as TinCan search.
    # Never query by the feed address, owner, subscription ID or enclosure.
    words = re.findall(r"\b[^\W\d_]{1,24}\b", title)[:8]
    if not words:
        return []
    url = "https://itunes.apple.com/search?media=podcast&entity=podcast&limit=25&term="
    with urlopen(url + quote_plus(" ".join(words)), timeout=10) as response:
        results = json.loads(response.read(2_000_000))["results"]
    if not isinstance(results, list):
        raise ValueError("Unexpected directory response")
    return results


def public_feed(row):
    feed = row.get("feedUrl", {}).get("S", "")
    title = row.get("title", {}).get("S", "")
    try:
        url = urlsplit(feed)
    except ValueError:
        return None
    if (
        url.scheme not in ("http", "https") or not url.hostname
        or url.username is not None or url.query or url.fragment
        or PRIVATE.search(unquote(feed)) or PRIVATE.search(title)
        or not re.fullmatch(r"[\w ’'&.,:!?()–—-]{1,120}", title)
        or re.search(r"\w{25,}|\d{6,}|\w\.\w{2,}", title)
    ):
        return None
    # A title or host match alone could be a different, paid edition.
    if any(isinstance(item, dict) and item.get("feedUrl") == feed for item in search(title)):
        return hashlib.sha256(feed.encode()).hexdigest()
    return None
