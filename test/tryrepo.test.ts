// Sealed-engine plan, step E: reading a GitHub address and choosing how to run a repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choosePlan, exposedPort, parseRepoUrl } from '../src/tryrepo.ts';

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

test('the way to run a repository is chosen from the files at its top', () => {
  const pack = (files: string[]) => { const p = choosePlan(files); return 'cannot' in p ? 'cannot' : p.pack; };
  assert.equal(pack(['README.md', 'Dockerfile', 'package.json', 'docker-compose.yml']), 'dockerfile');
  assert.equal(pack(['README.md', 'compose.yaml', 'package.json']), 'dockercompose');
  assert.equal(pack(['index.html', 'style.css']), 'static');
  assert.equal(pack(['index.html', 'package.json', 'vite.config.ts']), 'railpack');
  assert.equal(pack(['go.mod', 'main.go']), 'railpack');
  assert.equal(pack(['pyproject.toml']), 'railpack');
  assert.equal(pack(['README.md', 'LICENSE']), 'cannot');
  assert.equal(pack([]), 'cannot');
  const compose = choosePlan(['docker-compose.yaml']);
  assert.ok(!('cannot' in compose) && compose.composeFile === '/docker-compose.yaml');
});

test('a Dockerfile\'s first EXPOSE is its port', () => {
  assert.equal(exposedPort('FROM node:22\nWORKDIR /app\nEXPOSE 8080 9090\nCMD ["node","x"]'), 8080);
  assert.equal(exposedPort('FROM nginx\n  expose 80/tcp\n'), 80);
  assert.equal(exposedPort('FROM alpine\n# EXPOSE 1234\nCMD ["sh"]'), null);
});
