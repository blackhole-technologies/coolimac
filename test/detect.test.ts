// How a repository is run, chosen from its files. Each case is a small folder written here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { detect, type RunPlan } from '../src/detect.ts';
// The tests decide the same on every Mac: GitTube's desktop-web is taken as not being there.
process.env.COOLIMAC_DESKTOP_WEB = '';


function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'coolify-detect-'));
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
  return dir;
}
const all = (): boolean => true;
const only = (...have: string[]) => (t: string): boolean => have.includes(t);
const plan = (files: Record<string, string>, installed: (t: string) => boolean = all): RunPlan => { const p = detect(repo(files), installed); assert.ok(!('cannot' in p), 'cannot' in p ? p.cannot : ''); return p as RunPlan; };
const cannot = (files: Record<string, string>, installed: (t: string) => boolean = all): string => { const p = detect(repo(files), installed); assert.ok('cannot' in p); return (p as { cannot: string }).cannot; };
const pkg = (o: object): string => JSON.stringify(o);

test('Node: the start script, with the package manager the repository uses when this Mac has it', () => {
  const npm = plan({ 'package.json': pkg({ scripts: { start: 'node server.js', build: 'tsc' } }) });
  assert.deepEqual([npm.kind, npm.install, npm.start, npm.tools], ['server', '(npm install --include=dev --no-audit --no-fund || npm install --include=dev --no-audit --no-fund --legacy-peer-deps) && npm run build', 'npm run start', ['node']]);
  const pnpm = plan({ 'package.json': pkg({ scripts: { start: 'node .' } }), 'pnpm-lock.yaml': '' });
  assert.deepEqual([pnpm.install, pnpm.start, pnpm.tools], ['pnpm install --config.dangerously-allow-all-builds=true --config.strict-dep-builds=false', 'pnpm --config.verify-deps-before-run=false run start', ['node', 'pnpm']]);
  const noPnpm = plan({ 'package.json': pkg({ scripts: { start: 'node .' } }), 'pnpm-lock.yaml': '' }, only('node'));
  assert.equal(noPnpm.install, 'npm install -g --prefix "$HOME/.tools" --no-audit --no-fund pnpm && export PATH="$HOME/.tools/bin:$PATH" && pnpm install --config.dangerously-allow-all-builds=true --config.strict-dep-builds=false', 'pnpm is fetched into the trial when this Mac has none');
  assert.equal(plan({ 'package.json': pkg({ scripts: { start: 'node .' } }), 'bun.lock': '' }).start, 'bun run start');
});

test('Node: Vite, Next and Astro are given the port they ignore otherwise', () => {
  assert.equal(plan({ 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6' } }) }).start, 'npm run dev -- --host $HOST --port $PORT');
  assert.equal(plan({ 'package.json': pkg({ scripts: { dev: 'vite' } }), 'pnpm-lock.yaml': '' }).start, 'pnpm --config.verify-deps-before-run=false run dev --host $HOST --port $PORT');
  assert.equal(plan({ 'package.json': pkg({ scripts: { dev: 'next dev' }, dependencies: { next: '15' } }) }).start, 'npm run dev -- -H $HOST -p $PORT');
  assert.equal(plan({ 'package.json': pkg({ scripts: { dev: 'astro dev' } }) }).start, 'npm run dev -- --host $HOST --port $PORT');
  assert.equal(plan({ 'package.json': pkg({ scripts: { start: 'node server.js' } }) }).start, 'npm run start', 'an ordinary server reads $PORT itself');
});

test('Node: a project that only builds a page is built and its page shown; a tool gets a terminal; no scripts runs its main file', () => {
  const page = plan({ 'package.json': pkg({ scripts: { build: 'vite build' } }) });
  assert.deepEqual([page.kind, page.install, page.start, page.pageFolders], ['page', '(npm install --include=dev --no-audit --no-fund || npm install --include=dev --no-audit --no-fund --legacy-peer-deps) && npm run build', null, ['dist', 'build', 'out', '_site', 'public']]);
  const tool = plan({ 'package.json': pkg({ name: '@me/greet', bin: { greet: 'cli.js' } }), 'cli.js': '' });
  assert.deepEqual([tool.kind, tool.start, tool.hint], ['tool', null, 'node cli.js --help   (the tool is "greet")']);
  const main = plan({ 'package.json': pkg({ main: 'app/server.js' }), 'app/server.js': '' });
  assert.deepEqual([main.kind, main.start], ['server', 'node app/server.js']);
  assert.equal(plan({ 'package.json': pkg({}), 'index.html': '<h1>hi</h1>' }).stack, 'page', 'a page that only happens to carry a package.json');
});

test('Python: Django, Streamlit, FastAPI and Flask are started the way each expects; uv when this Mac has it', () => {
  const django = plan({ 'manage.py': '', 'requirements.txt': 'django' });
  assert.equal(django.start, '.venv/bin/python manage.py runserver $HOST:$PORT');
  assert.equal(django.install, 'uv venv -q --python 3.12 .venv && uv pip install -q --python .venv/bin/python -r requirements.txt');
  assert.equal(plan({ 'manage.py': '', 'requirements.txt': 'django' }, only('python3')).install, 'python3 -m venv .venv && .venv/bin/python -m pip install -q -r requirements.txt');
  assert.equal(plan({ 'app.py': 'import streamlit as st', 'requirements.txt': 'streamlit==1.40' }).start, '.venv/bin/streamlit run app.py --server.address $HOST --server.port $PORT --server.headless true');
  assert.equal(plan({ 'main.py': 'from fastapi import FastAPI\napi = FastAPI()', 'requirements.txt': 'fastapi\nuvicorn' }).start, '.venv/bin/python -m uvicorn main:api --host $HOST --port $PORT');
  assert.equal(plan({ 'app.py': 'from flask import Flask\napp = Flask(__name__)', 'requirements.txt': 'flask' }).start, '.venv/bin/python -m flask --app app run --host $HOST --port $PORT');
});

test('Python: a program that serves is started; a script or a command-line tool gets a terminal', () => {
  const serves = plan({ 'server.py': 'from http.server import HTTPServer' });
  assert.deepEqual([serves.kind, serves.start, serves.install], ['server', '.venv/bin/python server.py', 'uv venv -q --python 3.12 .venv']);
  const script = plan({ 'main.py': 'print("hi")' });
  assert.deepEqual([script.kind, script.hint], ['tool', '.venv/bin/python main.py']);
  const cli = plan({ 'pyproject.toml': '[project]\nname = "greet"\n\n[project.scripts]\ngreet = "greet:main"\n' });
  assert.deepEqual([cli.kind, cli.hint], ['tool', '.venv/bin/greet --help']);
  assert.match(cli.install!, /uv pip install -q --python \.venv\/bin\/python -e \./);
});

test('Go: a program that serves is built and started; a tool is built and gets a terminal; cmd/<name> is found', () => {
  const web = plan({ 'go.mod': 'module x', 'main.go': 'package main\nfunc main() { http.ListenAndServe(":8080", nil) }' });
  assert.deepEqual([web.kind, web.install, web.start], ['server', 'go build -o .coolimac-app .', './.coolimac-app']);
  const tool = plan({ 'go.mod': 'module x', 'main.go': 'package main\nfunc main() { println("hi") }' });
  assert.deepEqual([tool.kind, tool.hint], ['tool', './.coolimac-app --help']);
  assert.equal(plan({ 'go.mod': 'module x', 'lib.go': 'package x', 'cmd/zed/main.go': 'package main', 'cmd/alpha/main.go': 'package main' }).install, 'go build -o .coolimac-app ./cmd/alpha');
});

test('Rust: a web program is started, a tool gets a terminal, a desktop app is turned away', () => {
  assert.deepEqual([plan({ 'Cargo.toml': '[package]\nname="x"\n[dependencies]\naxum = "0.8"\n' }).kind, plan({ 'Cargo.toml': '[package]\nname="x"\n[dependencies]\naxum = "0.8"\n' }).start], ['server', 'cargo run --release']);
  assert.equal(plan({ 'Cargo.toml': '[package]\nname="x"\n[dependencies]\nclap = "4"\n' }).kind, 'tool');
  assert.match(cannot({ 'Cargo.toml': '[package]\nname="x"\n[dependencies]\neframe = "0.29"\n' }), /desktop app that opens its own window \(eframe\)/);
});

test('a plain page is shown as it is, at the top or in a usual folder', () => {
  assert.deepEqual(plan({ 'index.html': '<h1>hi</h1>' }).pageFolders, ['']);
  assert.deepEqual(plan({ 'docs/index.html': '<h1>hi</h1>', 'README.md': '' }).pageFolders, ['docs']);
});

test('what cannot run says why: Docker only, a missing program, nothing recognisable', () => {
  assert.match(cannot({ 'Dockerfile': 'FROM alpine' }), /Docker, which needs a Linux machine/);
  assert.match(cannot({ 'compose.yaml': 'services: {}' }), /Docker, which needs a Linux machine/);
  assert.match(cannot({ 'Cargo.toml': '[package]\nname="x"\n' }, only('node')), /needs Rust, which is not installed on this Mac/);
  assert.match(cannot({ 'go.mod': 'module x', 'main.go': 'package main' }, only('node')), /needs Go, which is not installed/);
  assert.match(cannot({ 'README.md': 'hello' }), /no known way to run it/);
});

test('a project with its own way to run is run that way even when it also ships a Dockerfile', () => {
  assert.equal(plan({ 'Dockerfile': 'FROM node', 'package.json': pkg({ scripts: { start: 'node .' } }) }).stack, 'node');
});

test('a small Vite front-end runs in the browser tab; what needs more runs on the Mac; gittube.json wins', () => {
  const small = plan({ 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6' }, dependencies: { react: '^19' } }), 'index.html': '<div id=root></div>' });
  assert.deepEqual([small.kind, small.install, small.start, small.tools], ['tab', null, 'node "$COOLIMAC_TAB_SERVER" --store "$COOLIMAC_TAB_STORE"', ['node']]);
  const styled = plan({ 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6', tailwindcss: '^4' } }), 'index.html': '' });
  assert.deepEqual([styled.kind, styled.start], ['server', 'npm run dev -- --host $HOST --port $PORT'], 'Tailwind needs its build step');
  const said = plan({ 'gittube.json': JSON.stringify({ install: 'npm ci', start: 'node serve.js' }), 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6' } }), 'index.html': '' });
  assert.deepEqual([said.kind, said.install, said.start], ['server', 'npm ci', 'node serve.js']);
});

test('videos: the YouTube ids a README names are found once each, in order, whatever the link form', async () => {
  const { videoIds } = await import('../src/catalog.ts');
  const dir = repo({ 'README.md': 'Watch https://www.youtube.com/watch?v=aaaaaaaaaa1 and [this](https://youtu.be/bbbbbbbbbb2?t=4), again https://youtube.com/watch?list=x&v=aaaaaaaaaa1, a short https://www.youtube.com/shorts/cccccccccc3 and not https://example.com/watch?v=dddddddddd4', 'notes.md': 'https://youtu.be/eeeeeeeeee5' });
  assert.deepEqual(videoIds(dir), ['aaaaaaaaaa1', 'bbbbbbbbbb2', 'cccccccccc3']);
});
