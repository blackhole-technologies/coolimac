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
