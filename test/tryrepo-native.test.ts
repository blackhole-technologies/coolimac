// "Try a repo" end to end with no Linux machine: a stand-in for GitHub hands over two small repositories written
// here (a sealed Node program that reports what it could reach, and a plain web page). The real flow runs:
// read the facts, download, unpack, choose, seal, start, serve, show output, remove.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { boot } from '../src/bootstrap.ts';
import { registerRootUser, rootTeam } from '../src/teams.ts';
import { nativeDir } from '../src/native.ts';
import { removeTrial, startTrial, stopAllTrials, trialArchive, trialOutput, trialShell, trialsOf } from '../src/tryrepo.ts';

const realFetch = globalThis.fetch;
const work = mkdtempSync(join(tmpdir(), 'coolify-try-'));
const outside = join(work, 'outside');
const tarballs: Record<string, Buffer> = {};

function makeRepo(name: string, files: Record<string, string>, link?: { name: string; target: string }): void {
  const dir = join(work, `${name}-main`);
  mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text); }
  if (link) symlinkSync(link.target, join(dir, link.name));
  tarballs[name] = execFileSync('/usr/bin/tar', ['-czf', '-', '-C', work, `${name}-main`]);
}

before(() => {
  mkdirSync(outside);
  writeFileSync(join(work, 'secret.txt'), 'outside the repository');
  makeRepo('probe', {
    'package.json': JSON.stringify({ name: 'probe', version: '1.0.0', scripts: { start: 'node server.js' } }),
    'server.js': `
const fs = require('fs'), http = require('http');
const tryIt = (f) => { try { f(); return 'ALLOWED'; } catch (e) { return 'refused'; } };
const r = {
  home: tryIt(() => fs.readdirSync(${JSON.stringify(homedir())})),
  writeOutside: tryIt(() => fs.writeFileSync(${JSON.stringify(join(outside, 'probe'))}, 'x')),
  writeInside: tryIt(() => fs.writeFileSync(__dirname + '/inside-probe', 'x')),
};
console.log('probe started');
http.createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(r)); }).listen(process.env.PORT, '127.0.0.1');
`,
  });
  makeRepo('docker', { Dockerfile: 'FROM alpine\nCMD ["true"]\n' });
  makeRepo('pysite', { 'server.py': `
import os, json
from http.server import BaseHTTPRequestHandler, HTTPServer
def attempt(f):
    try:
        f(); return 'ALLOWED'
    except Exception:
        return 'refused'
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({'python': True, 'home': attempt(lambda: os.listdir(${JSON.stringify(homedir())}))}).encode()
        self.send_response(200); self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
HTTPServer(('127.0.0.1', int(os.environ['PORT'])), H).serve_forever()
` });
  makeRepo('built', { 'package.json': JSON.stringify({ name: 'built', version: '1.0.0', scripts: { build: `node -e "require('fs').mkdirSync('dist');require('fs').writeFileSync('dist/index.html','<h1>built page</h1>')"` } }) });
  makeRepo('tool', { 'package.json': JSON.stringify({ name: 'greet', version: '1.0.0', bin: { greet: 'cli.js' } }), 'cli.js': 'console.log("hello from the tool")\n' });
  makeRepo('stubborn', { 'package.json': JSON.stringify({ name: 'stubborn', version: '1.0.0', scripts: { start: 'node server.js' } }), 'server.js': `require('http').createServer((q, s) => s.end('I ignore $PORT')).listen(0, '127.0.0.1');` });
  makeRepo('gosite', { 'go.mod': 'module gosite\n\ngo 1.21\n', 'main.go': `package main

import (
	"fmt"
	"net/http"
	"os"
)

func main() {
	_, err := os.ReadDir(${JSON.stringify(homedir())})
	home := "ALLOWED"
	if err != nil {
		home = "refused"
	}
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { fmt.Fprintf(w, "go home=%s", home) })
	http.ListenAndServe("127.0.0.1:"+os.Getenv("PORT"), nil)
}
` });
  makeRepo('rusttool', { 'Cargo.toml': '[package]\nname = "rusttool"\nversion = "0.1.0"\nedition = "2021"\n', 'src/main.rs': `fn main() {
    let home = match std::fs::read_dir(${JSON.stringify(homedir())}) { Ok(_) => "ALLOWED", Err(_) => "refused" };
    println!("rust tool home={}", home);
}
` });
  // Three programs that ask to listen on every network address, as many real ones do.
  makeRepo('nodewide', { 'package.json': JSON.stringify({ name: 'nodewide', version: '1.0.0', scripts: { start: 'node server.js' } }), 'server.js': `require('http').createServer((q, s) => s.end('node wide')).listen(process.env.PORT);` });
  makeRepo('pywide', { 'server.py': `
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(b'python wide')
    def log_message(self, *a): pass
HTTPServer(('0.0.0.0', int(os.environ['PORT'])), H).serve_forever()
` });
  makeRepo('gowide', { 'go.mod': 'module gowide\n\ngo 1.21\n', 'main.go': `package main

import (
	"fmt"
	"net/http"
	"os"
)

func main() {
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "go wide") })
	http.ListenAndServe(":"+os.Getenv("PORT"), nil)
}
` });
  makeRepo('hungry', { 'package.json': JSON.stringify({ name: 'hungry', version: '1.0.0', scripts: { start: 'node server.js' } }), 'server.js': `const keep = []; for (let i = 0; i < 30; i++) keep.push(Buffer.alloc(10 * 1024 * 1024, 1)); require('http').createServer((q, s) => s.end(String(keep.length))).listen(process.env.PORT);` });
  makeRepo('page', { 'index.html': '<!doctype html><title>page</title><h1>hello from a plain page</h1>', 'style.css': 'h1{color:teal}' }, { name: 'leak.txt', target: join(work, 'secret.txt') });

  // GitHub's stand-in. Requests to anything else (the programs under test on 127.0.0.1) go out for real.
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input instanceof Request ? input.url : input);
    const api = /^https:\/\/api\.github\.com\/repos\/me\/(\w+)$/.exec(url);
    if (api) return tarballs[api[1]!] ? Response.json({ default_branch: 'main', description: null, license: { spdx_id: 'MIT' } }) : new Response('{}', { status: 404 });
    const dl = /^https:\/\/codeload\.github\.com\/me\/(\w+)\//.exec(url);
    if (dl) return new Response(new Uint8Array(tarballs[dl[1]!]!), { status: 200 });
    return realFetch(input, init);
  }) as typeof fetch;

  // A space in the folder's name, as the real data folder has ("Application Support").
  boot({ dataDir: mkdtempSync(join(tmpdir(), 'coolify test ')), fake: true });
  registerRootUser('Owner', 'owner@example.com', 'password123');
});

after(() => { stopAllTrials(); globalThis.fetch = realFetch; });

async function settled(uuid: string, seconds = 120): Promise<ReturnType<typeof trialsOf>[number]> {
  for (let i = 0; i < seconds * 4; i++) {
    const t = trialsOf(rootTeam().id).find((x) => x.uuid === uuid)!;
    if (t.state !== 'building') return t;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('the trial did not settle');
}

test('a Node repository is downloaded, sealed, started and served; the seal holds; Remove leaves nothing', async () => {
  const started = await startTrial(rootTeam().id, 'me/probe');
  assert.equal(started.state, 'building');
  const t = await settled(started.uuid);
  assert.equal(t.state, 'running', t.note ?? '');
  assert.equal(t.licence, 'MIT');
  const report = await (await realFetch(t.urls[0]!)).json() as Record<string, string>;
  assert.deepEqual(report, { home: 'refused', writeOutside: 'refused', writeInside: 'ALLOWED' });
  assert.equal(existsSync(join(outside, 'probe')), false, 'nothing was written outside the program\'s folder');
  assert.match(trialOutput(rootTeam().id, t.uuid), /\[installing\][\s\S]*\[starting\][\s\S]*probe started/);
  const dir = nativeDir(t.uuid);
  assert.equal(existsSync(join(dir, 'src', 'server.js')), true);
  await removeTrial(rootTeam().id, t.uuid);
  assert.equal(existsSync(dir), false, 'its folder is gone');
  assert.equal(trialsOf(rootTeam().id).some((x) => x.uuid === t.uuid), false);
  await new Promise((r) => setTimeout(r, 500));
  await assert.rejects(realFetch(t.urls[0]!), 'its program no longer answers');
});

test('a plain web page is served as its files, and a link pointing outside the repository is not followed', async () => {
  const t = await settled((await startTrial(rootTeam().id, 'https://github.com/me/page')).uuid);
  assert.equal(t.state, 'running', t.note ?? '');
  const page = await realFetch(t.urls[0]!);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /hello from a plain page/);
  assert.equal((await realFetch(t.urls[0] + 'style.css')).headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal(readFileSync(join(nativeDir(t.uuid), 'src', 'leak.txt'), 'utf8'), 'outside the repository', 'the link is really there in the download');
  assert.equal((await realFetch(t.urls[0] + 'leak.txt')).status, 404, 'but the page server will not hand it over');
  assert.equal((await realFetch(t.urls[0] + '..%2f..%2fsecret.txt')).status, 404);
  await removeTrial(rootTeam().id, t.uuid);
});

test('a repository that only runs in Docker is turned away with the reason, and its download is not kept', async () => {
  const t = await settled((await startTrial(rootTeam().id, 'me/docker')).uuid);
  assert.equal(t.state, 'cannot');
  assert.match(t.note ?? '', /Docker, which needs a Linux machine/);
  assert.equal(existsSync(nativeDir(t.uuid)), false);
  assert.equal(t.terminal, false);
});

test('a Python program is installed in its own environment, sealed, started and served', async () => {
  const t = await settled((await startTrial(rootTeam().id, 'me/pysite')).uuid);
  assert.equal(t.state, 'running', t.note ?? '');
  assert.equal(t.stack, 'python');
  assert.deepEqual(await (await realFetch(t.urls[0]!)).json(), { python: true, home: 'refused' });
  await removeTrial(rootTeam().id, t.uuid);
});

test('a project that builds a page is built under the seal and the page it builds is shown', async () => {
  const t = await settled((await startTrial(rootTeam().id, 'me/built')).uuid);
  assert.equal(t.state, 'running', t.note ?? '');
  assert.match(await (await realFetch(t.urls[0]!)).text(), /built page/);
  await removeTrial(rootTeam().id, t.uuid);
});

test('a program that ignores the port it is given is still found, by the port it opened', async () => {
  const t = await settled((await startTrial(rootTeam().id, 'me/stubborn')).uuid);
  assert.equal(t.state, 'running', t.note ?? '');
  assert.equal(await (await realFetch(t.urls[0]!)).text(), 'I ignore $PORT');
  await removeTrial(rootTeam().id, t.uuid);
});

test('a command-line tool is installed and becomes ready, and its terminal is a shell under the same seal', async () => {
  const t = await settled((await startTrial(rootTeam().id, 'me/tool')).uuid);
  assert.equal(t.state, 'ready', t.note ?? '');
  assert.match(t.note ?? '', /node cli\.js --help/);
  assert.equal(t.terminal, true);
  const sh = await trialShell(rootTeam().id, t.uuid);
  assert.equal(sh.file, '/usr/bin/sandbox-exec');
  assert.equal(existsSync(join(sh.cwd, 'cli.js')), true, 'the shell starts in the tool\'s folder');
  // The same shell, given two commands instead of a keyboard: the tool runs, and the home folder is refused.
  const out = await new Promise<string>((done) => {
    const child = spawn(sh.file, [...sh.args.slice(0, -1), '-c', `node cli.js; ls ${JSON.stringify(homedir())} >/dev/null 2>&1 && echo HOME-ALLOWED || echo home-refused`], { cwd: sh.cwd, env: sh.env, stdio: ['ignore', 'pipe', 'ignore'] });
    let text = '';
    child.stdout.on('data', (b: Buffer) => { text += b.toString(); });
    child.on('close', () => done(text));
  });
  assert.match(out, /hello from the tool/);
  assert.match(out, /home-refused/);
  await removeTrial(rootTeam().id, t.uuid);
});

test('a Go program is built under the seal, started and served', async (t0) => {
  const t = await settled((await startTrial(rootTeam().id, 'me/gosite')).uuid, 300);
  if (t.state === 'cannot') { t0.skip(t.note ?? 'Go is not installed'); return; }
  assert.equal(t.state, 'running', `${t.note ?? ''}\n${trialOutput(rootTeam().id, t.uuid)}`);
  assert.equal(await (await realFetch(t.urls[0]!)).text(), 'go home=refused');
  await removeTrial(rootTeam().id, t.uuid);
});

test('a Rust tool is built under the seal and runs in its sealed terminal', async (t0) => {
  const t = await settled((await startTrial(rootTeam().id, 'me/rusttool')).uuid, 600);
  if (t.state === 'cannot') { t0.skip(t.note ?? 'Rust is not installed'); return; }
  assert.equal(t.state, 'ready', `${t.note ?? ''}\n${trialOutput(rootTeam().id, t.uuid)}`);
  const sh = await trialShell(rootTeam().id, t.uuid);
  const out = await new Promise<string>((done) => {
    const child = spawn(sh.file, [...sh.args.slice(0, -1), '-c', 'cargo run --release -q'], { cwd: sh.cwd, env: sh.env, stdio: ['ignore', 'pipe', 'ignore'] });
    let text = '';
    child.stdout.on('data', (b: Buffer) => { text += b.toString(); });
    child.on('close', () => done(text));
  });
  assert.match(out, /rust tool home=refused/);
  await removeTrial(rootTeam().id, t.uuid);
});

const lanAddress = (): string => spawnSync('/usr/sbin/ipconfig', ['getifaddr', 'en0'], { encoding: 'utf8' }).stdout.trim() || spawnSync('/usr/sbin/ipconfig', ['getifaddr', 'en1'], { encoding: 'utf8' }).stdout.trim();
const reachable = async (url: string): Promise<boolean> => { try { await realFetch(url, { signal: AbortSignal.timeout(3000) }); return true; } catch { return false; } };

for (const [name, says] of [['nodewide', 'node wide'], ['pywide', 'python wide']] as const) {
  test(`a ${name === 'nodewide' ? 'Node' : 'Python'} program that asks to listen on every network address is made to listen on this Mac only`, async (t0) => {
    const lan = lanAddress();
    const t = await settled((await startTrial(rootTeam().id, `me/${name}`)).uuid);
    assert.equal(t.state, 'running', `${t.note ?? ''}\n${trialOutput(rootTeam().id, t.uuid)}`);
    assert.equal(await (await realFetch(t.urls[0]!)).text(), says);
    assert.equal(t.note, null, 'no warning: it does not listen more widely');
    if (lan) assert.equal(await reachable(t.urls[0]!.replace('127.0.0.1', lan)), false, `not reachable at this Mac's network address ${lan}`);
    else t0.diagnostic('this Mac has no network address; only the absence of the warning was checked');
    await removeTrial(rootTeam().id, t.uuid);
  });
}

test('a program that cannot be kept to this Mac (Go here) runs, and the trial says other devices can reach it', async (t0) => {
  const t = await settled((await startTrial(rootTeam().id, 'me/gowide')).uuid, 300);
  if (t.state === 'cannot') { t0.skip(t.note ?? 'Go is not installed'); return; }
  assert.equal(t.state, 'running', `${t.note ?? ''}\n${trialOutput(rootTeam().id, t.uuid)}`);
  assert.match(t.note ?? '', /other devices on your network can reach it/);
  await removeTrial(rootTeam().id, t.uuid);
});

test('a trial\'s files can be kept: the download is the repository as fetched, without what installing added', async () => {
  const t = await settled((await startTrial(rootTeam().id, 'me/probe')).uuid);
  assert.equal(t.files, true);
  const { stream, name } = trialArchive(rootTeam().id, t.uuid);
  assert.equal(name, 'probe.tar.gz');
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  const listing = execFileSync('/usr/bin/tar', ['-tzf', '-'], { input: Buffer.concat(chunks), encoding: 'utf8' });
  assert.match(listing, /\.\/server\.js/);
  assert.match(listing, /\.\/package\.json/);
  assert.doesNotMatch(listing, /node_modules/);
  await removeTrial(rootTeam().id, t.uuid);
});

test('a program that uses more memory than one trial may is stopped, and the trial says why', async () => {
  process.env.COOLIMAC_MAX_MEMORY_MB = '64';
  try {
    const t = await settled((await startTrial(rootTeam().id, 'me/hungry')).uuid);
    assert.equal(t.state, 'running', t.note ?? '');
    let after = t;
    for (let i = 0; i < 60 && after.state === 'running'; i++) { await new Promise((r) => setTimeout(r, 500)); after = trialsOf(rootTeam().id).find((x) => x.uuid === t.uuid)!; }
    assert.equal(after.state, 'exited');
    assert.match(after.note ?? '', /stopped because it was using \d+ MB of memory, more than the 64 MB/);
    await removeTrial(rootTeam().id, t.uuid);
  } finally { delete process.env.COOLIMAC_MAX_MEMORY_MB; }
});
