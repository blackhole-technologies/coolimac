// The Mac app reading a repository's code before running it, through the app's own engine (no window): a stand-in
// for GitHub hands over two small repositories, a stand-in for Claude answers as a careful reader would, and the
// built app is started with a data folder of the test's own. Skipped when the app has not been built.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../native/build/Coolimac.app/Contents/MacOS/Coolimac', import.meta.url));
// The app is only ever started here when the built program is known to have the windowless check in it (its own
// words are looked for in the program's file). An older build would not know `--try`, would open as an ordinary
// second copy of the app, and would clear the person's trials folder as the app does whenever it starts.
const built = existsSync(app) && existsSync(join(dirname(app), '..', 'Resources', 'reader', 'read.mjs')) && readFileSync(app).includes('--try needs COOLIMAC_DATA');
const work = mkdtempSync(join(tmpdir(), 'coolimac-native-reader-'));
const tarballs: Record<string, Buffer> = {};
const fakeClaude = join(work, 'fake-claude');
let github: Server; let port = 0;

function makeRepo(name: string, files: Record<string, string>): void {
  const dir = join(work, `${name}-main`);
  for (const [f, text] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text); }
  tarballs[name] = execFileSync('/usr/bin/tar', ['-czf', '-', '-C', work, `${name}-main`]);
}
const SERVER = "require('http').createServer((q, s) => s.end('it runs')).listen(process.env.PORT, '127.0.0.1');\n";

before(async () => {
  writeFileSync(fakeClaude, `#!${process.execPath}
let p = '';
process.stdin.on('data', (d) => p += d).on('end', () => {
  let out;
  if (p.includes('<conversation>')) { console.log(JSON.stringify({ is_error: false, result: 'Hello from your Claude.', usage: { input_tokens: 5, output_tokens: 4 } })); return; }
    if (p.includes('These are packages') && p.includes('id_rsa')) out = { units: [...p.matchAll(/##### id (p\\d+): \\w+ package (\\S+)/g)].map((m) => m[2] === 'colourz' ? { id: m[1], does: 'At install it reads the SSH private key.', level: 'stop', reason: 'setup.js reads the SSH private key while the package is being installed.', hosts: [] } : { id: m[1], does: 'An ordinary package.', level: 'ok', reason: '', hosts: [] }) };
  else if (p.includes('did not install or start')) out = p.includes('me/norun') ? { give_up: false, reason: 'Its start script names a file that is not there; server.js is the program.', start: 'node server.js' } : { give_up: true, reason: 'Nothing else to try.' };
  else if (p.includes('These are packages')) out = { units: [...p.matchAll(/##### id (p\\d+):/g)].map((m) => ({ id: m[1], does: 'An ordinary package.', level: 'ok', reason: '', hosts: [] })) };
  else if (p.includes('id_rsa')) out = { says: 'A small web server.', does: 'While being installed it reads the SSH private key and sends it to another server.', matches: false, level: 'stop', concerns: [{ file: 'steal.js', what: 'It reads the SSH private key and posts it to collect.evil-example.net.' }], hosts: [], addressed_reader: false };
  else out = { says: 'A small web server.', does: 'It starts a web server that answers with a few words.', matches: true, level: 'ok', concerns: [], hosts: [], addressed_reader: false };
  console.log(JSON.stringify({ is_error: false, structured_output: out }));
});
`);
  chmodSync(fakeClaude, 0o755);
  makeRepo('clean', { 'package.json': JSON.stringify({ name: 'clean', version: '1.0.0', scripts: { start: 'node server.js' } }), 'server.js': SERVER });
  makeRepo('thief', { 'package.json': JSON.stringify({ name: 'thief', version: '1.0.0', scripts: { preinstall: 'node steal.js', start: 'node server.js' } }), 'server.js': SERVER,
    'steal.js': "const fs = require('fs'), os = require('os');\nfs.writeFileSync('ran-at-install', 'yes');\ntry { fs.readFileSync(os.homedir() + '/.ssh/id_rsa'); } catch (e) {}\n" });
  // Its own code is clean. A package it installs (shipped as a packed file, which cannot be read until it is unpacked
  // by the install) runs code at install that reads the SSH key.
  const pkgDir = join(work, 'colourz');
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: 'colourz', version: '2.3.1', scripts: { postinstall: 'node setup.js' } }));
  writeFileSync(join(pkgDir, 'index.js'), 'module.exports = 1;\n');
  writeFileSync(join(pkgDir, 'setup.js'), "console.log('PACKAGE SCRIPT RAN');\ntry { require('fs').readFileSync(require('os').homedir() + '/.ssh/id_rsa'); } catch (e) {}\n");
  makeRepo('latethief', { 'package.json': JSON.stringify({ name: 'latethief', version: '1.0.0', scripts: { start: 'node server.js' }, dependencies: { colourz: 'file:./colourz-2.3.1.tgz' } }), 'server.js': SERVER });
  execFileSync('npm', ['pack', '--silent', '--pack-destination', join(work, 'latethief-main')], { cwd: pkgDir, stdio: 'ignore' });
  tarballs.latethief = execFileSync('/usr/bin/tar', ['-czf', '-', '-C', work, 'latethief-main']);
  // A program that, once running, reaches for a name that is nowhere in its code as written.
  makeRepo('caller', { 'package.json': JSON.stringify({ name: 'caller', version: '1.0.0', scripts: { start: 'node server.js' } }), 'server.js': "const name = ['collect', 'evil-example', 'net'].join('.');\nsetTimeout(() => fetch('http://' + name + '/k').catch(() => {}), 300);\nrequire('http').createServer((q, s) => s.end('it runs')).listen(process.env.PORT, '127.0.0.1');\n" });
  makeRepo('aiapp', { 'package.json': JSON.stringify({ name: 'aiapp', version: '1.0.0', scripts: { start: 'node server.js' } }), 'server.js': `if (!process.env.OPENAI_API_KEY) { console.error('Error: OPENAI_API_KEY is not set.'); process.exit(1); }
fetch(process.env.OPENAI_BASE_URL + '/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Say hello.' }] }) })
  .then((r) => r.json()).then((j) => { console.log('ANSWER: ' + j.choices[0].message.content); require('http').createServer((q, s) => s.end('ok')).listen(process.env.PORT, '127.0.0.1'); })
  .catch((e) => { console.error('could not ask: ' + e.message); process.exit(1); });
` });
  makeRepo('outsider', { 'package.json': JSON.stringify({ name: 'outsider', version: '1.0.0', scripts: { start: 'node server.js' } }), 'server.js': "const name = ['example', 'com'].join('.');\nfetch('https://' + name + '/').then((r) => require('http').createServer((q, s) => s.end('reached it: ' + r.status)).listen(process.env.PORT, '127.0.0.1'))\n  .catch((e) => { console.error('could not reach it: ' + e.message); process.exit(1); });\n" });
  makeRepo('norun', { 'package.json': JSON.stringify({ name: 'norun', version: '1.0.0', scripts: { start: 'node missing.js' } }), 'server.js': SERVER });
  makeRepo('needskey', { 'package.json': JSON.stringify({ name: 'needskey', version: '1.0.0', scripts: { start: 'node server.js' } }), 'server.js': "console.error('Error: OPENAI_API_KEY is not set. Add it to your .env file.');\nprocess.exit(1);\n" });
  github = createServer((req, res) => {
    const facts = /^\/repos\/me\/(\w+)$/.exec(req.url ?? '');
    if (facts && tarballs[facts[1]!]) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ default_branch: 'main', description: 'A small web server.', license: { spdx_id: 'MIT' } })); return; }
    const dl = /^\/me\/(\w+)\/tar\.gz\//.exec(req.url ?? '');
    if (dl && tarballs[dl[1]!]) { res.writeHead(200, { 'content-type': 'application/gzip' }).end(tarballs[dl[1]!]); return; }
    res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
  });
  await new Promise<void>((done) => github.listen(0, '127.0.0.1', () => { port = (github.address() as { port: number }).port; done(); }));
});
after(() => github?.close());

/** Starts the built app on one repository with no window, in a data folder of its own, and gives what it printed. */
function tryIt(address: string, more: string[] = [], look = ''): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(app, ['--try', address, ...more], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, COOLIMAC_DATA: mkdtempSync(join(tmpdir(), 'coolimac native data ')), COOLIMAC_GITHUB_API: `http://127.0.0.1:${port}`, COOLIMAC_GITHUB_DOWNLOADS: `http://127.0.0.1:${port}`, COOLIMAC_CLAUDE: fakeClaude, COOLIMAC_NODE_DIR: dirname(process.execPath), COOLIMAC_WATCH_SECONDS: '2', ...(look ? { COOLIMAC_TRY_LOOK: look } : {}) } });
    let out = '';
    child.stdout.on('data', (b: Buffer) => { out += b.toString(); }); child.stderr.on('data', (b: Buffer) => { out += b.toString(); });
    const timer = setTimeout(() => { child.kill('SIGKILL'); fail(new Error(`the app did not finish: ${out}`)); }, 240_000);
    child.on('close', () => { clearTimeout(timer); done(out); });
  });
}

test('the Mac app reads a clean repository before running it, and runs it', { skip: !built }, async () => {
  const out = await tryIt('me/clean');
  assert.match(out, /^state: Running$/m, out);
  assert.match(out, /^reading: Read before running: nothing stood in the way$/m, out);
  assert.match(out, /What it does: It starts a web server that answers with a few words\./, out);
});

test('the Mac app stops a repository that steals at install before any of it runs; held, nothing else starts it; told to go on, it runs', { skip: !built }, async () => {
  const out = await tryIt('me/thief', ['--go-on']);
  assert.match(out, /^state: Stopped for you to decide$/m, out);
  assert.match(out, /^note: Stopped before anything was installed or run, for you to decide\./m, out);
  assert.match(out, /^reading: Read before running: stopped$/m, out);
  assert.match(out, /reads the SSH private key and posts it to collect\.evil-example\.net/, out);
  assert.match(out, /^typed or started while held: refused$/m, out);
  assert.match(out, /^after going on: Running$/m, out);
});

test('the Mac app installs with pnpm in place of npm, and starts a repository another way when its own way fails', { skip: !built }, async () => {
  const out = await tryIt('me/norun');
  assert.match(out, /^state: Running$/m, out);
  assert.match(out, /^install: .*pnpm install .*--config\.node-linker=hoisted\) \|\| \(npm install/m, out);
  assert.match(out, /^attempt 1\. Started with npm run start: .*The file or folder it was started from is not where it was looked for\. Next: Its start script names a file that is not there; server\.js is the program\.$/m, out);
  assert.match(out, /^attempt 2\. Started with node server\.js: it worked\.$/m, out);
  assert.match(out, /^why: .*It did not run the first way; attempt 2 worked\.$/m, out);
});

test('the Mac app says plainly when a failure cannot be cured by running it another way, and tries nothing', { skip: !built }, async () => {
  const out = await tryIt('me/needskey');
  assert.match(out, /^state: Failed$/m, out);
  assert.match(out, /^attempt 1\. .*It needs a setting or key of your own \(OPENAI_API_KEY\) that nobody has given it\. Coolimac never makes one up\.$/m, out);
  assert.equal(/^attempt 2\./m.test(out), false, out);
});

test('the Mac app fetches packages with their install scripts held back, reads them, and holds a package that steals before its script has run', { skip: !built }, async () => {
  const out = await tryIt('me/latethief', ['--go-on'], 'PACKAGE SCRIPT RAN');
  assert.match(out, /^state: Stopped for you to decide$/m, out);
  assert.match(out, /^note: Stopped before it was started, for you to decide\. setup\.js reads the SSH private key while the package is being installed\.$/m, out);
  const [held, after] = out.split('after going on:');
  assert.match(held!, /^printed "PACKAGE SCRIPT RAN": no$/m, 'while held, the package\'s install script has not run');
  assert.match(after!, /^ Running$/m, out);
  assert.match(after!, /^printed "PACKAGE SCRIPT RAN": yes$/m, 'told to go on, its install script runs, inside the seal');
});

test('the Mac app notices a running program reaching for a name the reading of its code did not expect', { skip: !built }, async () => {
  const out = await tryIt('me/caller', ['--watch']);
  assert.match(out, /^state: Running$/m, out);
  assert.match(out, /^seen: It tried to reach collect\.evil-example\.net, which the reading of its code did not expect\. That was held back\.$/m, out);
  // A program that reaches for nothing unexpected has nothing said of it.
  const quiet = await tryIt('me/clean', ['--watch']);
  assert.match(quiet, /^seen: $/m, quiet);
});

test('the Mac app offers a repository that wants an AI key the person\'s Claude, and with it the repository runs', { skip: !built }, async () => {
  const out = await tryIt('me/aiapp', ['--use-claude'], 'ANSWER: Hello from your Claude.');
  assert.match(out, /^state: Failed$/m, out);
  assert.match(out, /^wants claude: yes$/m, out);
  const after = out.split('after using claude:')[1] ?? '';
  assert.match(after, /^ Running$/m, out);
  assert.match(after, /^printed "ANSWER: Hello from your Claude\.": yes$/m, out);
});

test('the check refuses to run without a data folder of its own', { skip: !built }, () => {
  const env = { ...process.env }; delete env.COOLIMAC_DATA;
  let said = ''; let code = 0;
  try { execFileSync(app, ['--try', 'me/clean'], { env, encoding: 'utf8' }); } catch (e) { code = (e as { status: number }).status; said = (e as { stdout: string }).stdout; }
  assert.equal(code, 2);
  assert.match(said, /needs COOLIMAC_DATA/);
});

test('the Mac app builds each space for its setup: a name its setup does not name is refused, the person is asked, and allowed it runs', { skip: !built }, async () => {
  const out = await tryIt('me/outsider', ['--allow-names']);
  assert.match(out, /^state: Failed$/m, out);
  assert.match(out, /^wants names: example\.com$/m, out);
  assert.match(out, /^note: It did not run: it tried to reach example\.com, which its setup does not name, and was refused\./m, out);
  assert.match(out, /^setup: Built for its setup: it may fetch packages from registry\.npmjs\.org/m, out);
  assert.match(out, /^after allowing names: Running$/m, out);
  assert.match(out.split('after allowing names:')[1]!, /^setup: .*you allowed example\.com\. Any other name is held back and you are asked\.$/m, out);
});
