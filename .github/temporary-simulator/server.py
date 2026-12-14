"""Synthetic Audiobookshelf and range media. Never log paths, headers or bodies."""
import http.server
import json
import queue
import re


def serve(root, port):
    tone = (root / "tone.m4a").read_bytes()
    cover = (root / "cover.jpg").read_bytes()
    events = queue.Queue()

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def send(self, code, data=b"", mime="application/json", headers=None):
            if isinstance(data, dict):
                data = json.dumps(data).encode()
            self.send_response(code)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            for key, value in (headers or {}).items():
                self.send_header(key, value)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)

        def do_OPTIONS(self):
            self.send(204)

        def audio(self):
            headers = {"Accept-Ranges": "bytes"}
            asked = self.headers.get("Range")
            if not asked:
                return self.send(200, tone, "audio/mp4", headers)
            m = re.fullmatch(r"bytes=(\d+)-(\d*)", asked)
            if not m:
                return self.send(416)
            start = int(m[1])
            end = min(int(m[2] or len(tone)), len(tone) - 1)
            if end < start:
                return self.send(416)
            headers["Content-Range"] = f"bytes {start}-{end}/{len(tone)}"
            self.send(206, tone[start:end + 1], "audio/mp4", headers)

        def do_GET(self):
            path = self.path.split("?")[0]
            if path == "/phase":
                return self.send(200, {"phase": self.server.phase})
            if path in ("/tone.m4a", "/next.m4a"):
                if path == "/tone.m4a" and self.command == "GET":
                    self.server.tone_requests += 1
                return self.audio()
            if self.headers.get("Authorization") != "Bearer local-access":
                return self.send(401)
            if path == "/api/libraries":
                return self.send(200, {"libraries": [{"id": "books", "name": "Fixture shelf", "mediaType": "book"}]})
            if path == "/api/libraries/books/items":
                return self.send(200, {"total": 1, "results": [{"id": "one", "libraryId": "books"}]})
            if path == "/api/items/one/cover":
                return self.send(200, cover, "image/jpeg")
            if path == "/api/items/one/file/track":
                return self.audio()
            self.send(404)

        do_HEAD = do_GET

        def do_POST(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            if self.path == "/event":
                answer = queue.Queue()
                events.put((body.decode(), answer))
                return self.send(answer.get(timeout=20))
            if (self.path == "/login" and json.loads(body) == {"username": "fixture", "password": "synthetic"}) or (
                self.path == "/auth/refresh" and self.headers.get("x-refresh-token") == "local-refresh"
            ):
                return self.send(200, {"user": {"id": "fixture", "accessToken": "local-access", "refreshToken": "local-refresh"}})
            if self.headers.get("Authorization") != "Bearer local-access":
                return self.send(401)
            if self.path == "/api/items/batch/get" and json.loads(body) == {"libraryItemIds": ["one"]}:
                return self.send(200, {"libraryItems": [{
                    "id": "one", "libraryId": "books", "mediaType": "book",
                    "media": {
                        "metadata": {"title": "Fixture novel", "authorName": "Synthetic"},
                        "duration": 120, "tracks": [{"contentUrl": "/api/items/one/file/track"}],
                        "audioFiles": [{"codec": "aac", "metadata": {"ext": ".m4a", "size": len(tone)}}],
                    },
                }]})
            self.send(404)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.phase = "start"
    server.events = events
    server.tone_requests = 0
    return server


class Verdict:
    steps = (
        "ios", "A-login", "A-dark", "A-shelf-cover", "relaunch",
        "ios-again", "A-restored", "A-subscribed", "A-downloaded",
        "A-queued", "A-saved", "A-playing", "A-cleared", "B-login",
        "B-empty-late", "B-default", "B-no-shelf", "B-subscribed",
        "B-saved", "B-unsubscribed", "B-cleared", "A-login-again",
        "A-queue", "A-no-download", "A-position", "A-resumed", "done",
    )

    def __init__(self):
        self.index = 0

    @property
    def expected(self):
        return self.steps[self.index]

    def accept(self, event):
        code, _, seconds = event.partition(" ")
        # Only fixed labels and TokensPlugin's numeric OSStatus / lock flag
        # may cross from the page into a public failure message.
        if code == "failure" and re.fullmatch(
            r"promise|script|"
            r"(startup|initial-session|email|password|submit|latest|identity|restore-session|"
            r"shelf-connect|shelf-cover|shelf-refresh|handover) "
            r"(startup|prepare-account|fixture-rejected|session-unconfirmed|keychain-(format|remove|save)|"
            r"shelf-network|shelf-storage|download|player|alert|login|dialog|assertion)"
            r"( keychain-(read|written) status=-?[0-9]{1,10} unlocked=(true|false))?", seconds
        ):
            raise ValueError("app failure / " + seconds)
        if code != self.expected:
            raise ValueError(f"expected {self.expected}")
        if code in ("A-saved", "B-saved", "A-position", "A-resumed"):
            if not re.fullmatch(r"[0-9]{1,3}\.[0-9]{2}", seconds) or not 0 < float(seconds) < 120:
                raise ValueError("invalid native position")
        elif seconds:
            raise ValueError("unexpected payload")
        self.index += 1
        return code
