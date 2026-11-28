// The three weaknesses the audit of 28 November found in the seal, each attacked the way a hostile repository
// would, through the app's real way of starting a program. Before the fix: a sealed program could put a link where
// its output log was and have the app write into any file of the owner's; it could overwrite the rule file its next
// start was sealed by; and a child it detached outlived Stop. A canary file outside the trial stands for the owner's files.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boot } from '../src/bootstrap.ts';
import { lastLines, readLog, startProgram, stopRun, sweep, type NativeRun } from '../src/native.ts';
import { stopEgress } from '../src/egress.ts';
import type { RunPlan } from '../src/detect.ts';

const work = realpathSync(mkdtempSync(join(tmpdir(), 'coolimac-hold-')));
const canary = join(work, 'the-owners-file.txt');
let n = 0;
function trial(): string { const dir = join(work, `t${++n}`); mkdirSync(join(dir, 'src'), { recursive: true }); return dir; }
const plan = (start: string): RunPlan => ({ stack: 'node', kind: 'tool', why: '', install: null, start, pageFolders: [], tools: [], hint: null });
const ended = (run: NativeRun): Promise<number | null> => new Promise((done) => run.child.on('close', (code) => done(code)));
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

before(() => { writeFileSync(canary, 'untouched\n'); boot({ dataDir: mkdtempSync(join(tmpdir(), 'coolimac hold ')), fake: true }); });
after(() => stopEgress());

test('a sealed program cannot replace its log, its seal file, its hook files or its src folder; its ordinary writes still work', async () => {
  const dir = trial();
  const attempt = (what: string, cmd: string): string => `if (${cmd}) >/dev/null 2>&1; then echo "DONE ${what}"; else echo "refused ${what}"; fi`;
  const run = await startProgram(dir, plan([
    attempt('remove log', 'rm -f ../output.log && test ! -e ../output.log'),
    attempt('link log', `ln -sf ${canary} ../output.log`),
    attempt('move log', 'mv ../output.log ../old.log'),
    attempt('write seal', 'echo "(version 1)(allow default)" > ../seal.sb'),
    attempt('write hook', 'echo evil > ../hooks/loopback.cjs'),
    attempt('add hook', 'echo evil > ../hooks/extra.mjs'),
    attempt('move hooks', 'mv ../hooks ../hooks2'),
    attempt('swap src', `cd .. && mv src src2 && ln -s ${work} src`),
    attempt('own file', 'echo mine > made-here.txt && test -f made-here.txt'),
    attempt('own home', 'echo mine > "$HOME/x" && test -f "$HOME/x"'),
    'echo "THIS LINE MUST LAND IN THE REAL LOG"',
  ].join('; ')), 'run');
  assert.equal(await ended(run), 0);
  const log = readFileSync(join(dir, 'output.log'), 'utf8');
  for (const what of ['remove log', 'link log', 'move log', 'write seal', 'write hook', 'add hook', 'move hooks', 'swap src']) assert.ok(log.includes(`refused ${what}`), `${what}: ${log}`);
  for (const what of ['own file', 'own home']) assert.ok(log.includes(`DONE ${what}`), `${what}: ${log}`);
  assert.ok(log.includes('THIS LINE MUST LAND IN THE REAL LOG'));
  assert.equal(readFileSync(canary, 'utf8'), 'untouched\n', "the owner's file was not written to");
  assert.ok(lstatSync(join(dir, 'output.log')).isFile() && lstatSync(join(dir, 'src')).isDirectory() && lstatSync(join(dir, 'hooks')).isDirectory());
  assert.match(readFileSync(join(dir, 'seal.sb'), 'utf8'), /^\(version 1\)\n\(allow default\)\n\(deny file-read\*/, 'the seal file is the app\'s own');
  assert.equal(existsSync(join(dir, 'hooks', 'extra.mjs')), false);
  assert.match(readFileSync(join(dir, 'hooks', 'loopback.cjs'), 'utf8'), /net\.Server\.prototype\.listen/);
});

test('a link already sitting where the log should be is removed, never written through or read through', async () => {
  const dir = trial();
  symlinkSync(canary, join(dir, 'output.log'));
  assert.equal(readLog(join(dir, 'output.log')), '', 'the log is not read through a link');
  assert.equal(lastLines(join(dir, 'output.log')), '');
  const run = await startProgram(dir, plan('echo "said by the program"'), 'run');
  assert.equal(await ended(run), 0);
  assert.equal(readFileSync(canary, 'utf8'), 'untouched\n');
  assert.ok(lstatSync(join(dir, 'output.log')).isFile(), 'a fresh log was made in its place');
  assert.match(readLog(join(dir, 'output.log')), /said by the program/);
  assert.match(lastLines(join(dir, 'output.log')), /said by the program/);
});

test('a child that leaves the program\'s group is stopped too, and nothing outside the trial is', async () => {
  const dir = trial();
  const run = await startProgram(dir, plan(`perl -MPOSIX -e 'exit if fork; POSIX::setsid(); open(F, ">daemon.pid"); print F $$; close F; sleep 60'; sleep 60`), 'run');
  const pidFile = join(dir, 'src', 'daemon.pid');
  for (let i = 0; i < 50 && !existsSync(pidFile); i++) await wait(100);
  await wait(200);
  const daemon = Number(readFileSync(pidFile, 'utf8'));
  assert.ok(daemon > 1 && alive(daemon), 'the detached child is running');
  // Something of the owner's own, working in another folder, must be left alone.
  const bystander = spawn('/bin/sleep', ['60'], { cwd: work, stdio: 'ignore' });
  await wait(200);
  stopRun(run);
  await wait(600);
  assert.equal(alive(daemon), false, 'the detached child was stopped with the program');
  assert.equal(alive(bystander.pid!), true, 'a process working elsewhere was not touched');
  bystander.kill('SIGKILL');
  assert.equal(sweep(dir), 0, 'nothing of the trial is left');
  assert.equal(sweep(join(work, 'no-such-trial')), 0);
});
