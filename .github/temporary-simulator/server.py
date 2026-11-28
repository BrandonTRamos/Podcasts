# TEMPORARY. Serves files with byte ranges, which Apple's player needs.
import http.server, os, re, sys

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def do_HEAD(self):
        self.answer(False)

    def do_GET(self):
        self.answer(True)

    def answer(self, body):
        path = os.path.join(sys.argv[1], os.path.basename(self.path))
        if not os.path.isfile(path):
            self.send_response(404)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        data = open(path, 'rb').read()
        asked = re.match(r'bytes=(\d+)-(\d*)', self.headers.get('Range') or '')
        first = int(asked[1]) if asked else 0
        last = min(int(asked[2]), len(data) - 1) if asked and asked[2] else len(data) - 1
        self.send_response(206 if asked else 200)
        if asked:
            self.send_header('Content-Range', f'bytes {first}-{last}/{len(data)}')
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Type', 'audio/mp4')
        self.send_header('Content-Length', str(last - first + 1))
        self.end_headers()
        if body:
            self.wfile.write(data[first:last + 1])

http.server.ThreadingHTTPServer(('127.0.0.1', 8123), Handler).serve_forever()
