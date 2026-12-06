#!/usr/bin/env python3
"""A pretend Plex server shared with you, for trying Velox's shared servers
without anyone sharing one: your own server passed through under another name
("nas-home", owned by "friend") and machine id.

    python3 tools/fakeserver.py http://<your-plex>:32400 [--port 8791]
    python3 tools/fakeserver.py http://<your-plex>:32400 --mine     # :8792

then, in Velox (a desktop browser, or a dev build):

    __ss.fakeShared('http://localhost:8791')     # the TV: http://<this mac>:8791
    __ss.fakeShared('')                          # gone again

What it changes, so it behaves like a different server:
- Only the Movies libraries (--types movie,show for more), and every third
  movie or show left out, a show with its seasons and episodes (--hide 3;
  0 keeps all), so it holds a subset of yours.
- Every fifth movie or show (--unique 5) is the friend's alone: --mine runs
  a second copy as your own server without them (same id, keys and name,
  nothing else changed), and Velox in the browser is pointed at it with
  __ss.fakeMine('http://localhost:8792') (and back with __ss.fakeMine('')).
- Every ratingKey is 1,000,000 higher. A request for one of its titles that
  goes to your own server instead then finds nothing, rather than quietly
  working because the two numbers match.
- /identity and every MediaContainer name it as nas-home, with its own id.

It writes through to your server: progress, watched and ratings set here land
on yours. Keep Velox's muteTimeline on while testing playback.
Plain Python (macOS lets it reach the LAN, unlike Homebrew node).
"""
import argparse
import http.client
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qsl, urlencode, quote

FAKE_ID = 'aaaabbbbccccddddeeeeffff0000111122223333'
FAKE_NAME = 'nas-home'
OFFSET = 1000000
KEYED = re.compile(r'(/library/(?:metadata|collections)/)(\d+)')
KEY_FIELDS = ('ratingKey', 'parentRatingKey', 'grandparentRatingKey')
KEY_PARAMS = ('ratingKey', 'key', 'id')

ap = argparse.ArgumentParser(description='Pretend shared Plex server')
ap.add_argument('target', help='your Plex server, e.g. http://192.168.1.10:32400')
ap.add_argument('--port', type=int, default=0, help='default 8791, or 8792 with --mine')
ap.add_argument('--types', default='movie', help='library types it shares: movie, show or movie,show')
ap.add_argument('--hide', type=int, default=3, help='leave out every Nth title (0: none)')
ap.add_argument('--unique', type=int, default=5, help='every Nth movie or show is only the friend\'s (0: none)')
ap.add_argument('--mine', action='store_true', help='be your own server without the friend-only titles (port 8792)')
args = ap.parse_args()
args.port = args.port or (8792 if args.mine else 8791)
target = urlsplit(args.target)
TYPES = set(args.types.split(','))
allowed = set()  # section ids of the shared libraries, learned from /library/sections
allowed_lock = threading.Lock()


def down(n):
    n = int(n)
    return str(n - OFFSET) if n >= OFFSET else str(n)


def to_real(path_and_query):
    """A request for the fake server, as your server knows it."""
    parts = urlsplit(path_and_query)
    path = KEYED.sub(lambda m: m.group(1) + down(m.group(2)), parts.path)
    q = []
    for k, v in parse_qsl(parts.query, keep_blank_values=True):
        if k in KEY_PARAMS and v.isdigit():
            v = down(v)
        else:
            v = KEYED.sub(lambda m: m.group(1) + down(m.group(2)), v)
        q.append((k, v))
    return path + ('?' + urlencode(q, quote_via=quote, safe='/:,') if q else '')


def title_key(m):
    """The movie or show an item belongs to (a season or episode: its show), or None."""
    k = {'movie': 'ratingKey', 'show': 'ratingKey', 'season': 'parentRatingKey',
         'episode': 'grandparentRatingKey'}.get(m.get('type'))
    v = str(m.get(k, '')) if k else ''
    return int(v) if v.isdigit() else None


def hidden(m):
    k = title_key(m)
    if not args.hide or k is None or only_here(m):
        return False
    return k % args.hide == 0


def shared_title(m):
    if args.mine:
        return not only_here(m)
    sec = m.get('librarySectionID')
    if sec is not None and allowed and str(sec) not in allowed:
        return False
    return not hidden(m)


def only_here(m):
    k = title_key(m)
    return bool(args.unique) and k is not None and k % args.unique == 1


def up(o):
    """Your server's answer, as the fake server gives it."""
    if isinstance(o, list):
        return [up(x) for x in o]
    if not isinstance(o, dict):
        return KEYED.sub(lambda m: m.group(1) + str(int(m.group(2)) + OFFSET), o) if isinstance(o, str) else o
    out = {}
    for k, v in o.items():
        if k in KEY_FIELDS and str(v).isdigit():
            out[k] = str(int(v) + OFFSET)
        elif k == 'machineIdentifier':
            out[k] = FAKE_ID
        elif k == 'friendlyName':
            out[k] = FAKE_NAME
        else:
            out[k] = up(v)
    return out


def filter_container(path, mc):
    if path.rstrip('/') == '/library/sections' and not args.mine:
        dirs = [d for d in mc.get('Directory', []) if d.get('type') in TYPES]
        with allowed_lock:
            allowed.clear()
            allowed.update(str(d.get('key')) for d in dirs)
        mc['Directory'] = dirs
        mc['size'] = len(dirs)
    if 'Metadata' in mc and isinstance(mc['Metadata'], list):
        mc['Metadata'] = [m for m in mc['Metadata'] if shared_title(m)]
        mc['size'] = len(mc['Metadata'])
    if 'Hub' in mc:
        hubs = []
        for hb in mc['Hub']:
            if 'Metadata' in hb:
                hb['Metadata'] = [m for m in hb['Metadata'] if shared_title(m)]
                hb['size'] = len(hb['Metadata'])
                if not hb['Metadata']:
                    continue
            hubs.append(hb)
        mc['Hub'] = hubs
        mc['size'] = len(hubs)
    return mc


def learn_sections(headers):
    """Section ids are needed before the first hub is filtered."""
    if allowed:
        return
    try:
        c = http.client.HTTPConnection(target.hostname, target.port or 32400, timeout=10)
        c.request('GET', '/library/sections', headers={'Accept': 'application/json', 'X-Plex-Token': headers.get('X-Plex-Token', '')})
        r = c.getresponse()
        filter_container('/library/sections', json.loads(r.read()).get('MediaContainer', {}))
    except Exception as e:  # noqa: BLE001 - a dev tool: say it and go on unfiltered
        print('could not read sections:', e, file=sys.stderr)


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *a):
        sys.stderr.write('%s %s\n' % (self.command, self.path.split('?')[0]))

    def cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Expose-Headers', '*')

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def forward(self):
        headers = {k: v for k, v in self.headers.items() if k.lower() not in ('host', 'accept-encoding', 'origin', 'referer', 'connection')}
        token = self.headers.get('X-Plex-Token') or dict(parse_qsl(urlsplit(self.path).query)).get('X-Plex-Token', '')
        learn_sections({'X-Plex-Token': token})
        body = None
        n = int(self.headers.get('Content-Length') or 0)
        if n:
            body = self.rfile.read(n)
        real = self.path if args.mine else to_real(self.path)
        try:
            c = http.client.HTTPConnection(target.hostname, target.port or 32400, timeout=60)
            c.request(self.command, real, body=body, headers=headers)
            r = c.getresponse()
        except Exception as e:  # noqa: BLE001
            self.send_response(502)
            self.cors()
            msg = str(e).encode()
            self.send_header('Content-Length', str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)
            return
        ctype = r.getheader('Content-Type', '')
        if 'json' in ctype:
            data = r.read()
            try:
                j = json.loads(data)
                if isinstance(j, dict) and isinstance(j.get('MediaContainer'), dict):
                    filter_container(urlsplit(real).path, j['MediaContainer'])
                data = json.dumps(j if args.mine else up(j)).encode()
            except ValueError:
                pass
            self.send_response(r.status)
            self.cors()
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        # Pictures, video, playlists: as they come.
        self.send_response(r.status)
        self.cors()
        skip = ('transfer-encoding', 'connection', 'access-control-allow-origin', 'access-control-allow-headers',
                'access-control-allow-methods', 'access-control-expose-headers')
        for k, v in r.getheaders():
            if k.lower() not in skip:
                self.send_header(k, v)
        length = r.getheader('Content-Length')
        if length is None:
            self.send_header('Transfer-Encoding', 'chunked')
        self.end_headers()
        try:
            while True:
                chunk = r.read(65536)
                if not chunk:
                    break
                if length is None:
                    self.wfile.write(b'%x\r\n' % len(chunk) + chunk + b'\r\n')
                else:
                    self.wfile.write(chunk)
            if length is None:
                self.wfile.write(b'0\r\n\r\n')
        except (BrokenPipeError, ConnectionResetError):
            pass

    do_GET = do_POST = do_PUT = do_DELETE = forward


ThreadingHTTPServer.daemon_threads = True
srv = ThreadingHTTPServer(('0.0.0.0', args.port), Handler)
if args.mine:
    print('your server without every %s movie or show on :%d -> %s' % (args.unique, args.port, args.target), flush=True)
else:
    print('fake shared server %s (owner friend) on :%d -> %s, libraries: %s, hiding every %s'
          % (FAKE_NAME, args.port, args.target, ','.join(sorted(TYPES)), args.hide or 'none'), flush=True)
srv.serve_forever()
