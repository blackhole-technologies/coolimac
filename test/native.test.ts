// The seal's text: what a sealed program is refused, and what it is given.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { sealProfile, sealedEnv, toolFolders } from '../src/native.ts';
// The tests decide the same on every Mac: GitTube's desktop-web is taken as not being there.
process.env.COOLIMAC_DESKTOP_WEB = '';


test('the seal refuses the home folder, writes outside the program\'s folder, the Mac\'s services, other programs, and every way out but the proxy', () => {
  const dir = '/private/tmp/example/trial';
  const p = sealProfile(dir, 54321, []);
  assert.match(p, /\(deny file-read\* \(subpath "\/Users"\) \(subpath "\/Volumes"\)/);
  assert.match(p, /\(subpath "\/private\/tmp"\) \(subpath "\/private\/var\/folders"\)/, 'other programs\' temporary files are refused');
  assert.match(p, /\(deny file-write\* \(subpath "\/"\)\)/);
  assert.match(p, /\(allow file-write\* \(subpath "\/private\/tmp\/example\/trial"\)/);
  assert.match(p, /\(deny mach-lookup\)/, 'the Mac\'s own services are refused');
  assert.match(p, /\(deny appleevent-send\)/);
  assert.match(p, /\(deny signal \(target others\)\)/);
  assert.match(p, /\(deny process-info\* \(target others\)\)/);
  assert.match(p, /\(deny network-outbound\)\n\(allow network-outbound \(remote ip "localhost:54321"\)\)/, 'the only way out is the app\'s proxy');
  assert.ok(p.indexOf('(deny file-read*') < p.indexOf(`(allow file-read* (subpath "${dir}")`), 'the allow for its own folder comes after the deny, so it wins');
  assert.ok(!/\(allow file-read\* [^\n]*\(subpath "\/Users"\)/.test(p), 'nothing gives back the whole of /Users');
});

test('a tool kept in the home folder is readable by its own folder only, never the whole of its home', () => {
  for (const f of toolFolders(['cargo', 'bun', 'deno', 'uv', 'go', 'python3'])) {
    assert.notEqual(f, homedir());
    assert.notEqual(f, `${homedir()}/.cargo`, '~/.cargo holds a login token; only ~/.cargo/bin is readable');
  }
});

test('a sealed program gets a home, temp folder and caches inside its own folder, its port, and the proxy', () => {
  const env = sealedEnv('/private/tmp/example/trial', ['python3'], 4444, 5555);
  for (const k of ['HOME', 'TMPDIR', 'XDG_CACHE_HOME', 'npm_config_cache', 'PIP_CACHE_DIR', 'UV_CACHE_DIR', 'GOPATH', 'GOCACHE', 'CARGO_HOME', 'DENO_DIR']) assert.ok(env[k]!.startsWith('/private/tmp/example/trial/'), k);
  assert.equal(env.PORT, '4444');
  assert.equal(env.HOST, '127.0.0.1');
  assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:5555');
  assert.ok(!Object.values(env).some((v) => v === homedir()), 'the real home folder is not handed over');
});
