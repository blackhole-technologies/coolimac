// A stand-in for GitHub on this Mac, for the proof scripts. It serves the projects in examples/ the way GitHub
// would: the facts about `examples/<name>` and a .tar.gz of its files. It prints the port it listens on.
//   node scripts/fake-github.ts
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const examples = fileURLToPath(new URL('../examples/', import.meta.url));
const known = (name: string): boolean => /^[a-z0-9-]+$/.test(name) && existsSync(join(examples, name));

export function startFakeGitHub(): Promise<{ port: number; close: () => void }> {
  const server = createServer((req, res) => {
    const facts = /^\/repos\/examples\/([a-z0-9-]+)$/.exec(req.url ?? '');
    if (facts) {
      if (!known(facts[1]!)) { res.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"Not Found"}'); return; }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ default_branch: 'main', description: `The ${facts[1]} example`, license: { spdx_id: 'MIT' } }));
      return;
    }
    const tarball = /^\/examples\/([a-z0-9-]+)\/tar\.gz\/refs\/heads\/main$/.exec(req.url ?? '');
    if (tarball && known(tarball[1]!)) {
      const name = tarball[1]!;
      res.writeHead(200, { 'content-type': 'application/gzip' });
      // As GitHub does: every file sits under one top folder named <repo>-<branch>.
      spawn('/usr/bin/tar', ['-czf', '-', '-C', examples, '-s', `,^${name},${name}-main,`, name], { stdio: ['ignore', 'pipe', 'ignore'] }).stdout.pipe(res);
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ port: (server.address() as { port: number }).port, close: () => server.close() })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { port } = await startFakeGitHub();
  console.log(port);
}
