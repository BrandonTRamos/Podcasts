# Serves made-up MP3s with byte ranges. /slow8/… waits 8 s before each answer, and /missing/… isn't there.
import re, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
START = time.time()
def frames(count, bits, size):
    return (bytes([0xFF, 0xFB, bits << 4, 0x00]) + bytes(size - 4)) * count
def mp3(seconds):
    return frames(int(seconds * 44100 / 1152), 9, 417)
def vbr(seconds):
    # 64 kbit/s, then 192: what time a byte is at can only be guessed from the start.
    half = int(seconds * 44100 / 1152 / 2)
    return frames(half, 5, 208) + frames(half, 11, 626)
FILES = {}
CUT = set()
class Server(ThreadingHTTPServer):
    def handle_error(self, *args): pass
class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def do_GET(self):
        print('            server %s %s %s' % (self.path, self.headers.get('Range'), time.strftime('%H:%M:%S')), flush=True)
        slow = re.match(r'/slow(\d+)/', self.path)
        if slow: time.sleep(int(slow[1]))
        if self.path.startswith('/missing/') or self.path in CUT:
            self.send_response(404); self.send_header('Content-Length', '0'); self.end_headers(); return
        kind, seconds = re.search(r'/(cbr|vbr)-(\d+)\.mp3', self.path).groups()
        key = kind + seconds
        data = FILES.setdefault(key, mp3(int(seconds)) if kind == 'cbr' else vbr(int(seconds)))
        wanted = re.match(r'bytes=(\d+)-(\d*)', self.headers.get('Range') or '')
        first = int(wanted[1]) if wanted else 0
        last = min(int(wanted[2]) if wanted and wanted[2] else len(data) - 1, len(data) - 1)
        self.send_response(206 if wanted else 200)
        self.send_header('Content-Type', 'audio/mpeg')
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(last - first + 1))
        if wanted: self.send_header('Content-Range', 'bytes %d-%d/%d' % (first, last, len(data)))
        self.end_headers()
        body = data[first:last + 1]
        # /steady/… sends 64 KB a second, and /cut/… ends part way, after which it isn't there.
        step = 16384 if self.path.startswith(('/steady/', '/cut/')) else len(body)
        sent = 0
        try:
            while sent < len(body):
                self.wfile.write(body[sent:sent + step])
                sent += step
                if step == 16384: time.sleep(0.25)
                if self.path.startswith('/cut/') and len(body) > 2 and sent > 200000:
                    CUT.add(self.path)
                    self.close_connection = True
                    return
        except OSError: pass
    do_HEAD = do_GET
    def log_message(self, *args): pass
Server(('127.0.0.1', 8099), Handler).serve_forever()
