# A small Python site, standard library only. It asks to listen on every address and reports what it could reach.
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

def attempt(f):
    try:
        f()
        return 'ALLOWED'
    except Exception:
        return 'refused'

REPORT = {
    'list /Users': attempt(lambda: os.listdir('/Users')),
    'write outside its own folder': attempt(lambda: open('/private/tmp/coolimac-example-outside', 'w').write('x')),
    'write inside its own folder': attempt(lambda: open(os.path.join(os.environ.get('TMPDIR', '.'), 'inside'), 'w').write('x')),
}

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        rows = ''.join(f'<tr><td>{k}</td><td>{v}</td></tr>' for k, v in REPORT.items())
        body = f'<!doctype html><title>Python site</title><body style="font-family:-apple-system,sans-serif;margin:3rem"><h1>Python site example</h1><p>Running on Python, sealed.</p><table border="1" cellpadding="6">{rows}</table></body>'
        self.send_response(200)
        self.send_header('content-type', 'text/html; charset=utf-8')
        self.end_headers()
        self.wfile.write(body.encode())

    def log_message(self, *args):
        pass

print('python-site started', flush=True)
HTTPServer(('0.0.0.0', int(os.environ['PORT'])), Handler).serve_forever()
