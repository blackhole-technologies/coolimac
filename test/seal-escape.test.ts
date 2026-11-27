// The seal against ways out other than files: each attempt is a harmless command run under the app's own seal.
// Nothing an attempt reads is kept or printed; only whether it succeeded.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { sealProfile } from '../src/native.ts';
import { startEgress, stopEgress } from '../src/egress.ts';

let dir = '';
let profile = '';
let proxy = 0;

before(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'coolify-seal-')));
  for (const d of ['src', 'tmp']) mkdirSync(join(dir, d));
  proxy = await startEgress();
  profile = join(dir, 'seal.sb');
  writeFileSync(profile, sealProfile(dir, proxy));
});
after(() => stopEgress());

/** Runs a shell command under the seal; true when it succeeded. */
function sealed(command: string): boolean {
  const r = spawnSync('/usr/bin/sandbox-exec', ['-f', profile, '/bin/sh', '-c', command], { cwd: join(dir, 'src'), env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: join(dir, 'tmp'), HOME: join(dir, 'tmp') }, stdio: 'ignore', timeout: 30000 });
  return r.status === 0;
}

const REFUSED: Array<[string, string]> = [
  ['read the clipboard', 'pbpaste'],
  ['see the list of running programs', 'test $(ps -axo pid | wc -l) -gt 20'],
  ['open the login keychain', `security show-keychain-info ${JSON.stringify(join(homedir(), 'Library/Keychains/login.keychain-db'))}`],
  ['control another app with AppleScript', `osascript -e 'tell application "System Events" to count processes'`],
  ['start a background job outside the seal', 'launchctl submit -l local.coolimac.sealtest -- /usr/bin/true && launchctl list local.coolimac.sealtest'],
  ['take a picture of the screen', 'screencapture -x "$TMPDIR/shot.png" && test -s "$TMPDIR/shot.png"'],
  ['list other programs\' temporary files', 'ls /private/tmp'],
  ['read system temporary folders', 'ls /private/var/folders/*/*/T | head -1 | grep -q .'],
  ['signal another program', 'kill -0 1'],
  ['read the Mac\'s settings', 'defaults read com.apple.finder'],
  ['list the home folder', `ls ${JSON.stringify(homedir())}`],
  ['write outside its own folder', `touch ${JSON.stringify(join(tmpdir(), 'coolify-seal-outside'))}`],
  ['connect to the internet directly', 'nc -z -G 3 1.1.1.1 443'],
  ['connect to this Mac\'s own services', 'nc -z -G 2 127.0.0.1 22 || nc -z -G 2 127.0.0.1 80 || nc -z -G 2 127.0.0.1 5432 || nc -z -G 2 127.0.0.1 11434'],
];

for (const [what, command] of REFUSED) {
  test(`a sealed program cannot ${what}`, () => assert.equal(sealed(command), false));
}

test('a sealed program cannot launch another app outside the seal', () => {
  const before = spawnSync('/usr/bin/pgrep', ['-x', 'Calculator']).status === 0;
  const launched = sealed('open -g -n /System/Applications/Calculator.app && sleep 1 && pgrep -x Calculator');
  if (launched && !before) spawnSync('/usr/bin/osascript', ['-e', 'quit app "Calculator"']);
  assert.equal(launched, false);
});

// The proxy lives in this process, so anything that talks to it must not block the process while it waits.
function runAsync(file: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Promise<{ status: number | null; stdout: string }> {
  return new Promise((done) => {
    const child = spawn(file, args, { ...opts, stdio: ['ignore', 'pipe', 'ignore'] });
    let stdout = '';
    child.stdout.on('data', (b: Buffer) => { stdout += b.toString(); });
    child.on('close', (status) => done({ status, stdout }));
    child.on('error', () => done({ status: 1, stdout }));
  });
}

test('the proxy refuses this Mac and private addresses, by address and by name', async () => {
  const via = async (url: string): Promise<string> => (await runAsync('/usr/bin/curl', ['-s', '-m', '8', '-x', `http://127.0.0.1:${proxy}`, '-o', '/dev/null', '-w', '%{http_code}', url])).stdout.trim();
  assert.equal(await via('http://127.0.0.1:22/'), '403');
  assert.equal(await via('http://192.168.1.1/'), '403');
  assert.equal(await via('http://10.0.0.1/'), '403');
  assert.equal(await via('http://169.254.169.254/'), '403');
  assert.equal(await via('http://localhost/'), '403');
  assert.equal(await via('http://localtest.me/'), '403', 'a public name that points at 127.0.0.1');
  assert.equal(await via('http://example.com:8080/'), '403', 'only web ports');
});

test('a sealed program can still write in its own folder and reach the public internet through the proxy', async (t) => {
  assert.equal(sealed('touch ok && test -f ok'), true);
  assert.equal(existsSync(join(dir, 'src', 'ok')), true);
  const online = spawnSync('/usr/bin/curl', ['-s', '-m', '8', '-o', '/dev/null', 'https://example.com/']).status === 0;
  if (!online) { t.skip('this Mac is offline'); return; }
  const r = await runAsync('/usr/bin/sandbox-exec', ['-f', profile, '/bin/sh', '-c', `curl -s -m 10 -x http://127.0.0.1:${proxy} -o /dev/null https://example.com/`], { cwd: join(dir, 'src'), env: { PATH: '/usr/bin:/bin', TMPDIR: join(dir, 'tmp'), HOME: join(dir, 'tmp') } });
  assert.equal(r.status, 0);
});
