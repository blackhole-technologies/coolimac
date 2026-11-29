// The three weaknesses the audit of 28 November found in the seal, each attacked the way a hostile repository
// would, through the app's real way of starting a program. Before the fix: a sealed program could put a link where
// its output log was and have the app write into any file of the owner's; it could overwrite the rule file its next
// start was sealed by; and a child it detached outlived Stop. A canary file outside the trial stands for the owner's files.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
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
  assert.match(readFileSync(join(dir, 'seal.sb'), 'utf8'), /^\(version 1\)\n\(deny default\)\n/, 'the seal file is the app\'s own');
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

// ---------- the seal refuses by default, and the limits (src/limits.ts)

test('the seal refuses by default: what is not allowed by name is refused', async () => {
  const dir = trial();
  const run = await startProgram(dir, plan([
    'if sysctl -w kern.maxfiles=999999 >/dev/null 2>&1; then echo "DONE set-a-system-value"; else echo "refused set-a-system-value"; fi',
    'echo still-runs-ordinary-work && node -e "console.log(6*7)"',
  ].join('; ')), 'run');
  assert.equal(await ended(run), 0);
  const log = readFileSync(join(dir, 'output.log'), 'utf8');
  assert.match(log, /refused set-a-system-value/);
  assert.match(log, /still-runs-ordinary-work\n42/);
  assert.match(readFileSync(join(dir, 'seal.sb'), 'utf8'), /^\(version 1\)\n\(deny default\)\n/);
});

test('a program runs at a lower priority than the person\'s own', async () => {
  const dir = trial();
  const run = await startProgram(dir, plan('sleep 5'), 'run');
  await wait(500);
  const nice = spawnSync('/bin/ps', ['-o', 'nice=', '-g', String(run.child.pid)], { encoding: 'utf8' }).stdout.trim().split(/\s+/).map(Number);
  assert.ok(nice.length > 0 && nice.every((n) => n >= 10), `niceness ${nice.join(',')}`);
  stopRun(run);
});

test('a program may not start processes without end, nor write a file larger than the limit', async () => {
  process.env.COOLIMAC_MAX_PROCESSES = '20'; process.env.COOLIMAC_MAX_FILE_MB = '1';
  try {
    // Eighty processes asked for, twenty allowed: the shell is refused the rest (and, as a shell does, gives up).
    const many = trial();
    const run = await startProgram(many, plan('{ for i in $(seq 1 80); do (sleep 2) & done; } 2>refusals.txt; wait'), 'run');
    await ended(run);
    assert.match(readFileSync(join(many, 'src', 'refusals.txt'), 'utf8'), /fork: Resource temporarily unavailable/);
    const big = trial();
    const run2 = await startProgram(big, plan('if head -c 3000000 /dev/zero > big.bin 2>/dev/null; then echo "DONE big-file"; else echo "refused big-file"; fi'), 'run');
    await ended(run2);
    assert.match(readFileSync(join(big, 'output.log'), 'utf8'), /refused big-file/);
  } finally { delete process.env.COOLIMAC_MAX_PROCESSES; delete process.env.COOLIMAC_MAX_FILE_MB; }
});

test('a program whose folder grows past the disk limit is stopped, and says why', async () => {
  process.env.COOLIMAC_MAX_DISK_MB = '5'; process.env.COOLIMAC_LIMIT_CHECK_SECONDS = '0.3';
  try {
    const dir = trial();
    const run = await startProgram(dir, plan('for i in 1 2 3 4 5 6 7 8 9 10; do head -c 1000000 /dev/zero > part$i.bin; done; sleep 30'), 'run');
    const code = await Promise.race([ended(run), wait(15000).then(() => 'still running')]);
    assert.notEqual(code, 'still running');
    assert.match(readFileSync(join(dir, 'output.log'), 'utf8'), /Coolimac stopped it: its folder grew to \d+ MB, more than the 5 MB one trial may use\./);
  } finally { delete process.env.COOLIMAC_MAX_DISK_MB; delete process.env.COOLIMAC_LIMIT_CHECK_SECONDS; }
});

test('a repository cannot reach another repository\'s bridge to the person\'s Claude', async () => {
  const { startBridge } = await import('../src/bridge/index.ts');
  const other = await startBridge(work, { claudeBin: null, workDir: join(work, 'asking') });
  try {
    const dir = trial();
    // Directly, and through the proxy: neither reaches it. (Through the proxy an answer comes back, the proxy's own refusal.)
    const run = await startProgram(dir, plan(`node -e "require('net').connect(${other.port}, '127.0.0.1').on('connect', () => { console.log('DIRECT REACHED'); process.exit(0) }).on('error', (e) => console.log('direct refused ' + e.code))"; node -e "fetch('http://127.0.0.1:${other.port}/v1/models').then(async (r) => console.log('through the proxy: ' + r.status + ' ' + (await r.text())), (e) => console.log('through the proxy refused ' + e.message))"`), 'run');
    await ended(run);
    const log = readFileSync(join(dir, 'output.log'), 'utf8');
    assert.match(log, /direct refused EPERM/, log);
    assert.match(log, /through the proxy: 403 Refused/, log);
    assert.equal(/bridge takes only|DIRECT REACHED/.test(log), false, log);
    assert.equal(other.asked(), 0);
  } finally { await other.close(); }
});

test('a program may talk to a socket file in its own folders, and still not to this Mac\'s network ports', async () => {
  const dir = trial();
  const script = "const net = require('net'), p = process.env.TMPDIR + '/s.sock';\n" +
    "net.createServer((c) => c.end('hi')).listen(p, () => net.connect(p).on('data', (d) => { console.log('unix ' + d);" +
    " const t = net.createServer().listen(0, '127.0.0.1', () => net.connect(t.address().port, '127.0.0.1').on('connect', () => { console.log('tcp REACHED'); process.exit(0); }).on('error', (e) => { console.log('tcp ' + e.code); process.exit(0); })); })" +
    ".on('error', (e) => { console.log('unix ' + e.code); process.exit(0); }));\n";
  writeFileSync(join(dir, 'src', 'self.js'), script);
  const run = await startProgram(dir, plan('node self.js'), 'run');
  await ended(run);
  const log = readFileSync(join(dir, 'output.log'), 'utf8');
  assert.match(log, /unix hi/, log);
  assert.match(log, /tcp EPERM/, log);
});

test('inside the seal, Homebrew is told not to report usage (HOMEBREW_NO_ANALYTICS)', async () => {
  const dir = trial();
  writeFileSync(join(dir, 'src', 'env.js'), "console.log('brew analytics: ' + (process.env.HOMEBREW_NO_ANALYTICS === '1' ? 'off' : 'on'));\n");
  const run = await startProgram(dir, plan('node env.js'), 'run');
  await ended(run);
  assert.match(readFileSync(join(dir, 'output.log'), 'utf8'), /brew analytics: off/);
});
