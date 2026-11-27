// "Try a repo" end to end with no Linux machine: a stand-in for GitHub hands over two small repositories written
// here (a sealed Node program that reports what it could reach, and a plain web page). The real flow runs:
// read the facts, download, unpack, choose, seal, start, serve, show output, remove.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { boot } from '../src/bootstrap.ts';
import { registerRootUser, rootTeam } from '../src/teams.ts';
import { nativeDir } from '../src/native.ts';
import { removeTrial, startTrial, stopAllTrials, trialOutput, trialsOf } from '../src/tryrepo.ts';

const realFetch = globalThis.fetch;
const work = mkdtempSync(join(tmpdir(), 'coolify-try-'));
const outside = join(work, 'outside');
const tarballs: Record<string, Buffer> = {};

function makeRepo(name: string, files: Record<string, string>, link?: { name: string; target: string }): void {
  const dir = join(work, `${name}-main`);
  mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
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
  makeRepo('page', { 'index.html': '<!doctype html><title>page</title><h1>hello from a plain page</h1>', 'style.css': 'h1{color:teal}' }, { name: 'leak.txt', target: join(work, 'secret.txt') });

  // GitHub's stand-in. Requests to anything else (the programs under test on 127.0.0.1) go out for real.
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input instanceof Request ? input.url : input);
    const api = /^https:\/\/api\.github\.com\/repos\/me\/(\w+)(\/contents[^?]*)?/.exec(url);
    if (api) {
      const name = api[1]!;
      if (!tarballs[name]) return new Response('{}', { status: 404 });
      if (api[2]) return Response.json(name === 'probe' ? [{ name: 'package.json', type: 'file' }, { name: 'server.js', type: 'file' }] : name === 'docker' ? [{ name: 'Dockerfile', type: 'file' }] : [{ name: 'index.html', type: 'file' }, { name: 'style.css', type: 'file' }]);
      return Response.json({ default_branch: 'main', description: null, license: { spdx_id: 'MIT' } });
    }
    const dl = /^https:\/\/codeload\.github\.com\/me\/(\w+)\//.exec(url);
    if (dl) return new Response(new Uint8Array(tarballs[dl[1]!]!), { status: 200 });
    return realFetch(input, init);
  }) as typeof fetch;
  tarballs.docker = Buffer.alloc(0);

  boot({ dataDir: mkdtempSync(join(tmpdir(), 'coolify-test-')), fake: true });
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
  assert.match(trialOutput(rootTeam().id, t.uuid), /\[starting on port \d+\][\s\S]*probe started/);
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

test('a repository that only runs in Docker is turned away with the reason, and nothing is downloaded', async () => {
  const t = await startTrial(rootTeam().id, 'me/docker');
  assert.equal(t.state, 'cannot');
  assert.match(t.note ?? '', /Docker, which needs a Linux machine/);
  assert.equal(existsSync(nativeDir(t.uuid)), false);
});
