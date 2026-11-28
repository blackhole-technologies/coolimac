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

before(() => { freshInstance(); });
after(() => { stopAllTrials(); });

test('each language on this Mac runs its starter and prints its line', async () => {
  const langs = languages();
  assert.ok(langs.length >= 3, `only ${langs.map((l) => l.id).join(', ')}`);
  const results: string[] = [];
  for (const l of langs) {
    const r = await runCode(l.id, l.sample);
    results.push(`${l.id}: ${r.output.trim().split('\n').pop()} (exit ${r.code})`);
    assert.match(r.output, new RegExp(`Hello from ${l.name.replace(/[+]/g, '\\+')}`), `${l.id} printed: ${r.output.slice(-400)}`);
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
