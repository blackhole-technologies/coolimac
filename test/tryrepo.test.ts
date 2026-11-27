// Reading a GitHub address. How a repository is run is tested in detect.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRepoUrl } from '../src/tryrepo.ts';

test('a GitHub address is read in its usual shapes', () => {
  const plain = { owner: 'coollabsio', repo: 'coolify-examples', branch: null, directory: '/' };
  for (const a of ['coollabsio/coolify-examples', 'https://github.com/coollabsio/coolify-examples', 'github.com/coollabsio/coolify-examples/', 'https://www.github.com/coollabsio/coolify-examples.git', ' https://github.com/coollabsio/coolify-examples?tab=readme-ov-file#x '])
    assert.deepEqual(parseRepoUrl(a), plain, a);
  assert.deepEqual(parseRepoUrl('https://github.com/coollabsio/coolify-examples/tree/main/go/gin'), { owner: 'coollabsio', repo: 'coolify-examples', branch: 'main', directory: '/go/gin' });
  assert.deepEqual(parseRepoUrl('https://github.com/o/r.js/tree/v2'), { owner: 'o', repo: 'r.js', branch: 'v2', directory: '/' });
});

test('anything that is not a GitHub repository address is refused', () => {
  for (const a of ['', 'hello', 'https://gitlab.com/o/r', 'https://github.com/o', 'https://evil.example/github.com/o/r', 'o/r; rm -rf /', 'https://github.com/o/r/tree/main/../../etc', 'o/..', '-o/r', 'https://github.com/o/r/blob/main/x.md'])
    assert.throws(() => parseRepoUrl(a), /GitHub repository|not inside/, a);
});
