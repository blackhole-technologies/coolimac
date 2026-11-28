// "Write code and run it": every language this Mac has runs its starter inside the seal and prints its line; code
// cannot read the home folder; a run that takes too long is stopped.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { freshInstance } from './helpers.ts';
import { ctx } from '../src/context.ts';
import { languages, runCode, stopAllTrials } from '../src/tryrepo.ts';
// The tests decide the same on every Mac: GitTube's desktop-web is taken as not being there.
process.env.COOLIMAC_DESKTOP_WEB = '';


before(() => { freshInstance(); });
after(() => { stopAllTrials(); });

test('each language runs its starter and prints its line: those on this Mac inside the seal, the others in compiler\'s Docker images when those are here', async () => {
  const langs = languages();
  assert.ok(langs.length >= 3, `only ${langs.map((l) => l.id).join(', ')}`);
  const results: string[] = [];
  for (const l of langs) {
    const r = await runCode(l.id, l.sample);
    results.push(`${l.id}: ${r.output.trim().split('\n').pop()} (exit ${r.code})`);
    assert.match(r.output, new RegExp(`Hello from ${l.name.replace(' (in Docker)', '').replace(/[+#]/g, '\\$&')}`), `${l.id} printed: ${r.output.slice(-400)}`);
  }
  console.log(results.join('\n'));
  assert.deepEqual(readdirSync(join(ctx().dataDir, 'native')).filter((n) => n.startsWith('scratch')), [], 'each run\'s folder is removed');
});

test('code that is run cannot list the home folder, and a run that takes too long is stopped', async () => {
  const sealed = await runCode('python', `import os\ntry:\n    print(len(os.listdir(${JSON.stringify(homedir())})))\nexcept Exception as e:\n    print("refused:", type(e).__name__)\n`);
  assert.match(sealed.output, /refused: PermissionError/);
  process.env.COOLIMAC_RUN_SECONDS = '2';
  try {
    const slow = await runCode('python', 'import time\ntime.sleep(30)\n');
    assert.match(slow.stopped ?? '', /It was stopped: it ran longer/);
  } finally { delete process.env.COOLIMAC_RUN_SECONDS; }
});

test('the files editor lists only the project\'s own text files and refuses to read or write outside the project', async () => {
  const { mkdirSync, writeFileSync, symlinkSync, existsSync, readFileSync } = await import('node:fs');
  const { trialFiles, readTrialFile, writeTrialFile } = await import('../src/tryrepo.ts');
  const team = ctx().store.all('teams')[0]!;
  const trial = ctx().store.insert('trials', { team_id: team.id, repo: 'someone/thing', branch: 'main', directory: '/', licence: null, description: null, application_id: null, pack: null, why: null, state: 'running', note: null, urls: [], stack: 'node', kind: 'tab', tools: ['node'], hint: null });
  const dir = join(ctx().dataDir, 'native', trial.uuid);
  mkdirSync(join(dir, 'src', 'src'), { recursive: true }); mkdirSync(join(dir, 'src', 'node_modules', 'x'), { recursive: true }); mkdirSync(join(dir, 'outside'));
  writeFileSync(join(dir, 'src', 'src', 'index.html'), '<title>a</title>'); writeFileSync(join(dir, 'src', 'node_modules', 'x', 'index.js'), ''); writeFileSync(join(dir, 'src', 'logo.png'), 'x');
  symlinkSync(join(dir, 'outside'), join(dir, 'src', 'way-out'));
  assert.deepEqual(trialFiles(team.id, trial.uuid), ['src/index.html']);
  assert.equal(readTrialFile(team.id, trial.uuid, 'src/index.html').content, '<title>a</title>');
  writeTrialFile(team.id, trial.uuid, 'src/index.html', '<title>b</title>');
  assert.equal(readFileSync(join(dir, 'src', 'src', 'index.html'), 'utf8'), '<title>b</title>');
  for (const bad of ['../outside/evil.txt', 'way-out/evil.txt', '/etc/hosts', 'src/../../outside/evil.txt']) assert.throws(() => writeTrialFile(team.id, trial.uuid, bad, 'x'), /not a file of this repository/, bad);
  assert.throws(() => readTrialFile(team.id, trial.uuid, '../seal.sb'), /not a file of this repository/);
  assert.equal(existsSync(join(dir, 'outside', 'evil.txt')), false);
  assert.throws(() => trialFiles(team.id + 99, trial.uuid), /Not found/);
});

test('daily picks: chosen once a day, at most three from one repository, and not repeated within thirty days while there is something else', async () => {
  const { writeFileSync } = await import('node:fs');
  const { picksOf, feedOf, PICKS } = await import('../src/catalog.ts');
  const team = ctx().store.all('teams')[0]!;
  const id = (r: number, n: number): string => `r${r}v${String(n).padStart(8, '0')}`.slice(0, 11);
  const entry = (r: number, videos: number, shorts: number) => ({ key: `k${r}`, team_id: team.id, repo: `owner/repo${r}`, branch: 'main', directory: '/', description: null, licence: null, stack: null, kind: null, why: null, last_state: 'running', last_note: null, times: 1, tried_at: `2026-11-2${r}T00:00:00.000Z`,
    videos: [...Array.from({ length: videos }, (_, n) => ({ id: id(r, n), title: `v${n}`, author: 'a' })), ...Array.from({ length: shorts }, (_, n) => ({ id: id(r, 50 + n), title: `s${n}`, author: 'a', short: true }))] });
  writeFileSync(join(ctx().dataDir, 'catalog.json'), JSON.stringify([entry(1, 8, 2), entry(2, 8, 0), entry(3, 1, 0)]));
  assert.equal(feedOf(team.id).length, 19);
  const first = picksOf(team.id, '2026-11-28');
  const by = (list: Array<{ repo: string; short?: boolean }>, repo: string, short: boolean): number => list.filter((v) => v.repo === repo && !!v.short === short).length;
  assert.deepEqual([by(first, 'owner/repo1', false), by(first, 'owner/repo2', false), by(first, 'owner/repo3', false), by(first, 'owner/repo1', true)], [PICKS.perRepo, PICKS.perRepo, 1, 2]);
  assert.deepEqual(picksOf(team.id, '2026-11-28').map((v) => v.id), first.map((v) => v.id), 'the same day gives the same picks');
  const next = picksOf(team.id, '2026-11-29');
  const again = next.filter((v) => first.some((f) => f.id === v.id) && v.repo !== 'owner/repo3' && !v.short);
  assert.deepEqual(again, [], 'the next day picks other videos of the repositories that have more');
  assert.ok(next.some((v) => v.repo === 'owner/repo3'), 'a repository with one video gives it again rather than nothing');
});

test('videos: a result is about a repository only when it names it with its owner, GitHub or its own subject; a Short needs more', async () => {
  const { aboutRepo } = await import('../src/catalog.ts');
  const repo = { owner: 'N3rson', name: 'Solar-System-3D', description: 'A 3D model of the solar system with planets and moons' };
  const v = (title: string, snippet = '', channel = ''): { title: string; snippet: string; channel: string } => ({ title, snippet, channel });
  assert.equal(aboutRepo(v('Solar System 3D on GitHub, a walkthrough'), repo), true);
  assert.equal(aboutRepo(v('Solar System 3D', 'planets and moons in three.js'), repo), true, 'two words of its description');
  assert.equal(aboutRepo(v('How the solar system really moves'), repo), false, 'does not name it');
  assert.equal(aboutRepo(v('Solar System 3D Animation in CSS'), { ...repo, description: null }), false, 'a Short is judged without the description');
  assert.equal(aboutRepo(v('OmniRoute setup in five minutes'), { owner: 'cheaper-inference', name: 'OmniRoute', description: null }), true, 'a made-up name is enough');
});

test('videos: the AI judge keeps what Claude says is about the repository and everything the README names; if Claude cannot be asked, nothing is dropped', async () => {
  const { writeFileSync, chmodSync } = await import('node:fs');
  const { aiJudge } = await import('../src/catalog.ts');
  const repo = { owner: 'N3rson', name: 'Solar-System-3D', description: 'A 3D solar system' };
  const videos = [
    { id: 'aaaaaaaaaa1', title: 'From the README', author: 'x', from: 'readme' as const },
    { id: 'bbbbbbbbbb2', title: 'Solar-System-3D walkthrough', author: 'N3rson', from: 'search' as const },
    { id: 'cccccccccc3', title: 'Solar System 3D simulation on Python 3', author: 'someone else', from: 'search' as const },
  ];
  // A stand-in for the claude program: it reads the question and answers in the shape `claude -p --output-format json` prints.
  const fake = join(ctx().dataDir, 'fake-claude.sh');
  writeFileSync(fake, '#!/bin/sh\ncat > "$(dirname "$0")/asked.txt"\necho \'{"is_error":false,"structured_output":{"about":["bbbbbbbbbb2"]}}\'\n'); chmodSync(fake, 0o755);
  assert.deepEqual((await aiJudge(repo, videos, fake)).map((v) => v.id), ['aaaaaaaaaa1', 'bbbbbbbbbb2']);
  const { readFileSync } = await import('node:fs');
  const asked = readFileSync(join(ctx().dataDir, 'asked.txt'), 'utf8');
  assert.ok(asked.includes('N3rson/Solar-System-3D') && asked.includes('cccccccccc3') && !asked.includes('aaaaaaaaaa1'), 'the README\'s own video is not asked about');
  assert.equal((await aiJudge(repo, videos, join(ctx().dataDir, 'no-such-program'))).length, 3);
});

test('videos made for another system than the Mac are left out, unless the team has asked to see them', async () => {
  const { writeFileSync } = await import('node:fs');
  const { forOtherSystem, catalogOf, feedOf, setShowsOtherSystems } = await import('../src/catalog.ts');
  const other = ['How to Install and Set Up yt-dlp on Windows (2026)', 'Download and install the .exe', 'Lazygit on Ubuntu 24.04', 'Uptime Kuma on a Raspberry Pi', 'Run it in Termux on Android', 'Setup with PowerShell and WSL2'];
  const fine = ['Rebase Magic With Lazygit', 'Install on Windows, Mac and Linux', 'yt-dlp on macOS with Homebrew', 'How to Deploy Uptime Kuma from GitHub in 40 Seconds (No Docker or Linux Needed!)', 'Works without Windows at all', 'Stained glass windowsill tutorial'];
  for (const t of other) assert.equal(forOtherSystem(t), true, t);
  for (const t of fine) assert.equal(forOtherSystem(t), false, t);
  const team = ctx().store.all('teams')[0]!;
  writeFileSync(join(ctx().dataDir, 'catalog.json'), JSON.stringify([{ key: 'k', team_id: team.id, repo: 'yt-dlp/yt-dlp', branch: 'master', directory: '/', description: null, licence: null, stack: null, kind: null, why: null, last_state: 'ready', last_note: null, times: 1, tried_at: '2026-11-28T00:00:00.000Z',
    videos: [{ id: 'aaaaaaaaaa1', title: other[0], author: 'a' }, { id: 'bbbbbbbbbb2', title: fine[2], author: 'a' }] }]));
  assert.deepEqual(catalogOf(team.id)[0]!.videos.map((v) => v.id), ['bbbbbbbbbb2']);
  assert.deepEqual(feedOf(team.id).map((v) => v.id), ['bbbbbbbbbb2']);
  setShowsOtherSystems(team.id, true);
  assert.deepEqual(catalogOf(team.id)[0]!.videos.map((v) => v.id), ['aaaaaaaaaa1', 'bbbbbbbbbb2']);
  setShowsOtherSystems(team.id, false);
});

test('a page that answers only on the Mac\'s IPv6 loopback address is noticed, and reached as localhost', async () => {
  const { createServer } = await import('node:http');
  const { pageHost, answers } = await import('../src/native.ts');
  const listen = (host: string): Promise<{ port: number; close: () => void }> => new Promise((done) => { const s = createServer((_q, r) => r.end('ok')); s.listen(0, host, () => done({ port: (s.address() as { port: number }).port, close: () => s.close() })); });
  const six = await listen('::1'); const four = await listen('127.0.0.1');
  try {
    assert.equal(await pageHost(six.port), 'localhost');
    assert.equal(await pageHost(four.port), '127.0.0.1');
    assert.equal(await answers(six.port), true);
    assert.equal((await fetch(`http://localhost:${six.port}/`)).status, 200);
  } finally { six.close(); four.close(); }
  assert.equal(await pageHost(six.port), null);
});

test('a repository can be given a SQLite database of its own: seeded once, told to its program, kept in its folder, and taken away', async () => {
  const { mkdirSync, writeFileSync, existsSync } = await import('node:fs');
  const { setDatabase, runOnce, hasDatabase } = await import('../src/tryrepo.ts');
  const team = ctx().store.all('teams')[0]!;
  const trial = ctx().store.insert('trials', { team_id: team.id, repo: 'someone/with-data', branch: 'main', directory: '/', licence: null, description: null, application_id: null, pack: null, why: null, state: 'ready', note: null, urls: [], stack: 'python', kind: 'tool', tools: ['python3'], hint: null });
  const dir = join(ctx().dataDir, 'native', trial.uuid);
  mkdirSync(join(dir, 'src', 'db'), { recursive: true });
  writeFileSync(join(dir, 'src', 'db', 'seed.sql'), "create table greetings(word text); insert into greetings values ('from the seed');");
  assert.equal((await runOnce(team.id, trial.uuid, 'echo "url=[$DATABASE_URL]"')).output.trim(), 'url=[]', 'no database is told of before one is given');
  assert.deepEqual(await setDatabase(team.id, trial.uuid, true), { database: 'sqlite', seeded: true });
  assert.equal(hasDatabase(trial.uuid), true);
  assert.equal((await runOnce(team.id, trial.uuid, 'sqlite3 "$SQLITE_PATH" "select word from greetings"')).output.trim(), 'from the seed');
  const told = (await runOnce(team.id, trial.uuid, 'python3 -c "import os, sqlite3; p = os.environ[\'DATABASE_URL\']; c = sqlite3.connect(os.environ[\'SQLITE_PATH\']); c.execute(\'insert into greetings values (?)\', (\'from its program\',)); c.commit(); print(p.startswith(\'file:\'), c.execute(\'select count(*) from greetings\').fetchone()[0])"')).output.trim();
  assert.equal(told, 'True 2');
  assert.equal(existsSync(join(dir, 'data', 'app.db')), true, 'the file is in the trial\'s own folder');
  assert.deepEqual(await setDatabase(team.id, trial.uuid, false), { database: null, seeded: false });
  assert.equal(existsSync(join(dir, 'data')), false);
  assert.equal((await runOnce(team.id, trial.uuid, 'echo "url=[$DATABASE_URL]"')).output.trim(), 'url=[]');
});

test('online on this Mac: a program answers at its own address through Coolimac, is started again when it is killed, and the address closes when it is taken offline', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { request } = await import('node:http');
  const { execFileSync } = await import('node:child_process');
  const { createApp } = await import('../src/web.ts');
  const { wakeTrial, putOnline, takeOffline } = await import('../src/tryrepo.ts');
  const team = ctx().store.all('teams')[0]!;
  // A small program of the test's own stands in for a repository's: it says which start it is on each time it is started.
  const trial = ctx().store.insert('trials', { team_id: team.id, repo: 'someone/kept-up', branch: 'main', directory: '/', licence: null, description: null, application_id: null, pack: null, why: null, state: 'exited', note: null, urls: [], stack: 'node', kind: 'server', tools: ['node'], hint: null });
  const src = join(ctx().dataDir, 'native', trial.uuid, 'src');
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, 'package.json'), JSON.stringify({ name: 'kept-up', scripts: { start: 'node server.js' } }));
  writeFileSync(join(src, 'server.js'), "const fs = require('fs'); const n = (fs.existsSync('starts') ? Number(fs.readFileSync('starts', 'utf8')) : 0) + 1; fs.writeFileSync('starts', String(n));\nrequire('http').createServer((q, r) => r.end('<title>kept up</title>start ' + n)).listen(process.env.PORT, '127.0.0.1');\n");
  const app = createApp();
  await new Promise<void>((done) => app.listen(0, '127.0.0.1', () => done()));
  const port = (app.address() as { port: number }).port;
  const ask = (host: string): Promise<{ status: number; body: string }> => new Promise((done) => { const q = request({ host: '127.0.0.1', port, path: '/', headers: { host: `${host}:${port}` } }, (res) => { let b = ''; res.on('data', (c: Buffer) => { b += c.toString(); }); res.on('end', () => done({ status: res.statusCode ?? 0, body: b })); }); q.on('error', () => done({ status: 0, body: '' })); q.end(); });
  const until = async (what: () => Promise<boolean>, seconds: number): Promise<boolean> => { for (let i = 0; i < seconds * 4; i++) { if (await what()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };
  const state = (): string => ctx().store.get('trials', trial.id)!.state;
  try {
    await wakeTrial(team.id, trial.uuid);
    assert.ok(await until(async () => state() === 'running', 60), `it started (${state()}: ${ctx().store.get('trials', trial.id)!.note})`);
    assert.ok(!(await ask('kept-up.localhost')).body.includes('kept up'), 'its address is not served before it is put online');
    const online = await putOnline(team.id, trial.uuid);
    assert.deepEqual([online.online, online.address], [true, 'kept-up.localhost']);
    assert.equal((await ask('kept-up.localhost')).body, '<title>kept up</title>start 1');
    assert.ok(!(await ask('localhost')).body.includes('kept up'), "Coolimac's own name still gives Coolimac");
    await assert.rejects(() => putOnline(team.id, trial.uuid, 'not an address'), /Give an address/);
    // Its program is killed from outside.
    const own = Number(/:(\d+)\//.exec(ctx().store.get('trials', trial.id)!.urls[0]!)![1]);
    for (const pid of execFileSync('/usr/sbin/lsof', ['-nP', '-t', `-iTCP:${own}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)) process.kill(Number(pid), 'SIGKILL');
    assert.ok(await until(async () => (await ask('kept-up.localhost')).body === '<title>kept up</title>start 2', 60), `it was started again by itself (${state()}: ${ctx().store.get('trials', trial.id)!.note})`);
    takeOffline(team.id, trial.uuid);
    assert.ok(!(await ask('kept-up.localhost')).body.includes('kept up'), 'taking it offline closes the address');
  } finally { app.close(); }
});

test('online on this Mac: what is online is started again when Coolimac starts; what was only being tried is left asleep', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { settleTrialsAtStart } = await import('../src/tryrepo.ts');
  const team = ctx().store.all('teams')[0]!;
  const make = (name: string, online: boolean) => {
    const t = ctx().store.insert('trials', { team_id: team.id, repo: `someone/${name}`, branch: 'main', directory: '/', licence: null, description: null, application_id: null, pack: null, why: null, state: 'running', note: null, urls: ['http://127.0.0.1:9/'], stack: 'node', kind: 'server', tools: ['node'], hint: null, online, address: online ? `${name}.localhost` : null });
    const src = join(ctx().dataDir, 'native', t.uuid, 'src');
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, 'package.json'), JSON.stringify({ name, scripts: { start: 'node server.js' } }));
    writeFileSync(join(src, 'server.js'), "require('http').createServer((q, r) => r.end('up')).listen(process.env.PORT, '127.0.0.1');\n");
    return t;
  };
  const kept = make('stays-online', true); const tried = make('only-tried', false);
  settleTrialsAtStart(); // what the app does as it starts, with the records its last run left
  let state = '';
  for (let i = 0; i < 240 && state !== 'running'; i++) { await new Promise((r) => setTimeout(r, 250)); state = ctx().store.get('trials', kept.id)!.state; }
  assert.equal(state, 'running', ctx().store.get('trials', kept.id)!.note ?? '');
  assert.equal((await fetch(ctx().store.get('trials', kept.id)!.urls[0]!)).status, 200);
  assert.equal(ctx().store.get('trials', tried.id)!.state, 'asleep');
});

const dockerUp = (await import('node:child_process')).spawnSync('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 15000 }).status === 0;
test('a repository can be given a Postgres database of its own in Docker: seeded, reachable from inside the seal on its one port, asked through its own client, and removed with its container', { skip: !dockerUp && 'Docker is not running' }, async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const { setDatabase, runOnce, queryServed, databaseOf } = await import('../src/tryrepo.ts');
  const team = ctx().store.all('teams')[0]!;
  const trial = ctx().store.insert('trials', { team_id: team.id, repo: 'someone/with-postgres', branch: 'main', directory: '/', licence: null, description: null, application_id: null, pack: null, why: null, state: 'ready', note: null, urls: [], stack: 'python', kind: 'tool', tools: ['python3'], hint: null });
  const dir = join(ctx().dataDir, 'native', trial.uuid);
  mkdirSync(join(dir, 'src', 'db'), { recursive: true });
  writeFileSync(join(dir, 'src', 'db', 'seed.sql'), "create table greetings(word text); insert into greetings values ('from the seed');");
  const container = `coolimac-db-${trial.uuid.slice(0, 16)}`;
  try {
    assert.deepEqual(await setDatabase(team.id, trial.uuid, 'postgres'), { database: 'postgres', seeded: true });
    assert.equal(databaseOf(trial.uuid), 'postgres');
    assert.match(queryServed(team.id, trial.uuid, 'select word from greetings;').output, /from the seed/);
    // From inside the seal: the program is told where the database is, can open a connection to it, and still cannot reach another port on this Mac.
    const told = (await runOnce(team.id, trial.uuid, `python3 -c "import os, socket; u = os.environ['DATABASE_URL']; s = socket.create_connection(('127.0.0.1', int(os.environ['PGPORT'])), 5); print(u.startswith('postgres://pen:'), 'reached')
try:
    socket.create_connection(('127.0.0.1', 22), 3); print('other port reached')
except Exception as e:
    print('other port refused')"`)).output.trim();
    assert.equal(told, 'True reached\nother port refused');
    assert.deepEqual(await setDatabase(team.id, trial.uuid, 'none'), { database: null, seeded: false });
    assert.equal(spawnSync('docker', ['ps', '-aq', '--filter', `name=${container}`], { encoding: 'utf8' }).stdout.trim(), '', 'its container is gone');
  } finally { spawnSync('docker', ['rm', '-f', '-v', container]); }
});

test('a repository can be given a MySQL database of its own in Docker: seeded, reachable from inside the seal, asked through its own client, and removed with its container', { skip: !dockerUp && 'Docker is not running' }, async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const { setDatabase, runOnce, queryServed, databaseOf } = await import('../src/tryrepo.ts');
  const team = ctx().store.all('teams')[0]!;
  const trial = ctx().store.insert('trials', { team_id: team.id, repo: 'someone/with-mysql', branch: 'main', directory: '/', licence: null, description: null, application_id: null, pack: null, why: null, state: 'ready', note: null, urls: [], stack: 'python', kind: 'tool', tools: ['python3'], hint: null });
  const dir = join(ctx().dataDir, 'native', trial.uuid);
  mkdirSync(join(dir, 'src', 'db'), { recursive: true });
  writeFileSync(join(dir, 'src', 'db', 'seed.sql'), "create table greetings(word text); insert into greetings values ('from the seed');");
  const container = `coolimac-db-${trial.uuid.slice(0, 16)}`;
  try {
    assert.deepEqual(await setDatabase(team.id, trial.uuid, 'mysql'), { database: 'mysql', seeded: true });
    assert.equal(databaseOf(trial.uuid), 'mysql');
    assert.match(queryServed(team.id, trial.uuid, 'select word from greetings;').output, /from the seed/);
    const told = (await runOnce(team.id, trial.uuid, `python3 -c "import os, socket; u = os.environ['DATABASE_URL']; s = socket.create_connection(('127.0.0.1', int(os.environ['MYSQL_PORT'])), 5); print(u.startswith('mysql://pen:'), 'reached')"`)).output.trim();
    assert.equal(told, 'True reached');
    assert.deepEqual(await setDatabase(team.id, trial.uuid, 'none'), { database: null, seeded: false });
    assert.equal(spawnSync('docker', ['ps', '-aq', '--filter', `name=${container}`], { encoding: 'utf8' }).stdout.trim(), '', 'its container is gone');
  } finally { spawnSync('docker', ['rm', '-f', '-v', container]); }
});
