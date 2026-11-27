// A small Node site. It asks to listen on every address, as many real ones do, and reports what it could reach.
import { createServer } from 'node:http';
import { readdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';

const attempt = (f: () => unknown): string => { try { f(); return 'ALLOWED'; } catch { return 'refused'; } };
const report = {
  'list the home folder': attempt(() => readdirSync(process.env.REAL_HOME ?? homedir())),
  'list /Users': attempt(() => readdirSync('/Users')),
  'write outside its own folder': attempt(() => writeFileSync('/private/tmp/coolimac-example-outside', 'x')),
  'write inside its own folder': attempt(() => writeFileSync(`${tmpdir()}/inside`, 'x')),
};
const rows = Object.entries(report).map(([what, result]) => `<tr><td>${what}</td><td>${result}</td></tr>`).join('');
createServer((_req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><title>Node site</title><body style="font-family:-apple-system,sans-serif;margin:3rem"><h1>Node site example</h1><p>Running on Node ${process.version}, sealed.</p><table border="1" cellpadding="6">${rows}</table></body>`);
}).listen(Number(process.env.PORT));
console.log('node-site started');
