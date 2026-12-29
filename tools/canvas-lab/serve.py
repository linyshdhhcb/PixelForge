"""Loopback only. Serve an explicit allowlist, never the workspace or user database."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zipfile import ZipFile
from urllib.parse import urlsplit

here = Path(__file__).resolve().parent
root = here.parents[1]
public = root / 'web/public'
files = {'/': here/'index.html', '/style.css':here/'style.css','/lab.js':here/'lab.js',
         '/mark.svg':public/'home/mark.svg','/icons.svg':public/'icons/home-ui.svg',
         '/scene.webp':public/'studio/project-workspace/river-workshop.webp'}
with ZipFile(root/'starter/media.zip') as archive:
    allowed = 'edb9dee0ff63 dac675224036 50391cc04493 83ffad10ad6e d6c5251d4f29 0464c2cc061c 5c824cafc6fc 8b3461ce1c0a 3ba69f4a1da4 b55129eab545 ac68bfabdde6'.split()
    media = {'/'+key[:12]: archive.read(key) for key in archive.namelist() if key[:12] in allowed}

class Preview(SimpleHTTPRequestHandler):
    def do_GET(self):
        key = urlsplit(self.path).path
        if key in files:
            data = files[key].read_bytes()
            mime = self.guess_type(str(files[key]))
        elif key in media:
            data = media[key]
            mime = 'image/png' if data.startswith(b'\x89PNG') else 'application/octet-stream'
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Security-Policy',"default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'")
        self.end_headers()
        self.wfile.write(data)
    def do_HEAD(self):
        self.send_error(405)

ThreadingHTTPServer(('127.0.0.1',4179), Preview).serve_forever()
