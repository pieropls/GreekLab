"""Serve GreekLab locally: python3 scripts/serve.py [port] (default 8000), from any directory.
Every response carries Cache-Control: no-store, so a browser never mixes cached modules with
new ones after an update. Serves the repo root on 127.0.0.1 only; dotfiles (.env, .git) are refused.
A missing file answers 404 with 404.html, as GitHub Pages does."""
import functools, http.server, pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def send_error(self, code, message=None, explain=None):
        # A missing page gets 404.html, as on GitHub Pages.
        page = ROOT / '404.html'
        if code != 404 or not page.exists():
            return super().send_error(code, message, explain)
        body = page.read_bytes()
        self.send_response(404)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def send_head(self):
        if any(p.startswith('.') for p in pathlib.Path(self.translate_path(self.path)).relative_to(ROOT).parts):
            return self.send_error(404)
        return super().send_head()


http.server.ThreadingHTTPServer.request_queue_size = 128  # a page asks for dozens of files at once
print(f'GreekLab at http://localhost:{PORT}/ (Ctrl-C to stop)', flush=True)
http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Handler, directory=str(ROOT))).serve_forever()
