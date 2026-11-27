// Running a repo directly on the Mac: which repos can run, and what the seal allows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseNativePlan, sealProfile } from '../src/native.ts';

test('what runs directly on a Mac is chosen from the files at the top of the repository', () => {
  const kind = (files: string[]) => { const p = chooseNativePlan(files); return 'cannot' in p ? 'cannot' : p.kind; };
  assert.equal(kind(['package.json', 'index.js']), 'node');
  assert.equal(kind(['package.json', 'Dockerfile', 'index.html']), 'node', 'a Node project runs as a Mac program even when it also ships a Dockerfile');
  assert.equal(kind(['index.html', 'style.css']), 'page');
  assert.equal(kind(['Dockerfile']), 'cannot');
  assert.equal(kind(['compose.yaml', 'README.md']), 'cannot');
  assert.equal(kind(['requirements.txt', 'app.py']), 'cannot');
  assert.equal(kind(['README.md']), 'cannot');
  const docker = chooseNativePlan(['Dockerfile']);
  assert.ok('cannot' in docker && /Linux machine/.test(docker.cannot), 'a Docker-only repo is turned away with the reason');
});

test('the seal refuses the home folder, refuses writes outside the program\'s folder, and refuses this Mac\'s own services', () => {
  const dir = '/private/tmp/example/trial';
  const p = sealProfile(dir, 54321);
  assert.match(p, /\(deny file-read\* \(subpath "\/Users"\) \(subpath "\/Volumes"\)/);
  assert.match(p, /\(deny file-write\* \(subpath "\/"\)\)/);
  assert.match(p, /\(allow file-write\* \(subpath "\/private\/tmp\/example\/trial"\)/);
  assert.match(p, /\(deny network-outbound\)\n\(allow network-outbound \(remote ip "localhost:54321"\)\)/, 'the only way out is the app\'s proxy');
  assert.match(p, /\(deny mach-lookup\)/, 'the Mac\'s own services are refused');
  assert.match(p, /\(deny signal \(target others\)\)/);
  assert.match(p, /\(subpath "\/private\/tmp"\) \(subpath "\/private\/var\/folders"\)/, 'other programs\' temporary files are refused');
  assert.ok(p.indexOf('(deny file-read*') < p.indexOf(`(allow file-read* (subpath "${dir}")`), 'the allow for its own folder comes after the deny, so it wins');
  assert.ok(!/\(allow file-read\* [^\n]*\(subpath "\/Users"\)/.test(p), 'nothing gives back the whole of /Users');
});
