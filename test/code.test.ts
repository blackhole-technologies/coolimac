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
