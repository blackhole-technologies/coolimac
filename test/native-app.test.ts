// The native Mac app (native/, Swift) held to the web app: for the same folder both must decide the same way to
// run it and write the same seal, and the Swift engine must run the same stand-in projects with the same results.
// Skipped when the app has not been built (`node scripts/build-native.ts`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detect } from '../src/detect.ts';
import { sealProfile, toolFolders } from '../src/native.ts';
// The tests decide the same on every Mac: GitTube's desktop-web is taken as not being there.
process.env.COOLIMAC_DESKTOP_WEB = '';

const app = fileURLToPath(new URL('../native/.build/release/Coolimac', import.meta.url));
const built = existsSync(app);
const nodeDir = dirname(process.execPath);

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'coolimac-parity-'));
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
  return dir;
}
const pkg = (o: object): string => JSON.stringify(o, null, 2);
const swift = (args: string[], env: Record<string, string> = {}): string => execFileSync(app, args, { encoding: 'utf8', env: { ...process.env, COOLIMAC_NODE_DIR: nodeDir, ...env }, timeout: 600000 });

const CASES: Record<string, Record<string, string>> = {
  'node start + build': { 'package.json': pkg({ scripts: { start: 'node server.js', build: 'tsc' } }) },
  'node start, prepare builds': { 'package.json': pkg({ scripts: { start: 'node .', build: 'tsc', prepare: 'npm run build' } }) },
  'node pnpm': { 'package.json': pkg({ scripts: { start: 'node .' } }), 'pnpm-lock.yaml': '' },
  'node bun': { 'package.json': pkg({ scripts: { dev: 'bun run index.ts' } }), 'bun.lock': '' },
  'node yarn': { 'package.json': pkg({ scripts: { start: 'node .' } }), 'yarn.lock': '' },
  'node vite dev': { 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6' } }) },
  // The browser-tab lane, and what keeps a project out of it.
  'tab: vite with a page': { 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6' }, dependencies: { react: '^19' } }), 'index.html': '<div id=root></div>' },
  'tab: page in the folder vite names': { 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^4.5.0' } }), 'vite.config.js': "export default { root: 'src/', publicDir: '../static/' }", 'src/index.html': '<canvas></canvas>' },
  'not tab: tailwind': { 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6', tailwindcss: '^4' } }), 'index.html': '<div id=root></div>' },
  'not tab: a vite plugin': { 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6', 'vite-plugin-glsl': '^1' } }), 'index.html': '<div id=root></div>' },
  'tab: svelte': { 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6', svelte: '^5', '@sveltejs/vite-plugin-svelte': '^5' } }), 'index.html': '<div id=app></div>' },
  'gittube.json says how': { 'gittube.json': JSON.stringify({ install: 'npm ci', start: 'node serve.js', port: 3000 }), 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6' } }), 'index.html': '' },
  'go: embeds web files that must be built first': { 'go.mod': 'module example.com/panel\n\ngo 1.22\n', 'main.go': 'package main\nimport (\n\t"embed"\n\t"net/http"\n)\n//go:embed web/dist\nvar files embed.FS\nfunc main() { http.ListenAndServe(":8080", http.FileServer(http.FS(files))) }\n', 'web/package.json': pkg({ scripts: { build: 'vite build' }, devDependencies: { vite: '^6' } }) },
  'node: pnpm with its own list of build scripts': { 'package.json': JSON.stringify({ name: 'x', scripts: { dev: 'vite' }, devDependencies: { vite: '^6', tailwindcss: '^4' }, pnpm: { onlyBuiltDependencies: ['esbuild'] } }), 'pnpm-lock.yaml': '' },
  'node: a Tauri desktop app': { 'package.json': JSON.stringify({ name: 'x', scripts: { dev: 'pnpm tauri dev', build: 'vite build' }, devDependencies: { vite: '^6', '@tauri-apps/cli': '^2' } }) },
  'php: a Laravel app with a package.json for its assets': { 'artisan': '#!/usr/bin/env php\n', 'composer.json': '{}', 'package.json': pkg({ scripts: { dev: 'vite', build: 'vite build' }, devDependencies: { vite: '^6' } }) },
  'ruby: a Rails app with a package.json for its assets': { 'Gemfile': "source 'https://rubygems.org'\ngem 'rails'\n", 'config.ru': 'run Rails.application\n', 'package.json': pkg({ scripts: { build: 'webpack' } }) },
  'node: a webpack dev server is given the host and port': { 'package.json': JSON.stringify({ name: 'wds', scripts: { start: 'webpack-dev-server -w' }, dependencies: { webpack: '^5.0.0' } }) },
  'node: an old webpack 3 project gets an older Node': { 'package.json': JSON.stringify({ name: 'old', scripts: { start: 'webpack-dev-server -w' }, dependencies: { webpack: '^3.3.0', 'webpack-dev-server': '^2.5.1' } }) },
  'node: a project that names Node 14 gets the oldest for this Mac': { 'package.json': JSON.stringify({ name: 'named', scripts: { start: 'node server.js' } }), '.nvmrc': 'v14.17.0\n', 'server.js': '' },
  'node: engines with an upper limit': { 'package.json': JSON.stringify({ name: 'capped', scripts: { start: 'node server.js' }, engines: { node: '>=14 <19' } }), 'server.js': '' },
  'node: engines with only a lower limit keeps this Mac\'s Node': { 'package.json': JSON.stringify({ name: 'open', scripts: { start: 'node server.js' }, engines: { node: '>=14' }, dependencies: { webpack: '^5.0.0' } }), 'server.js': '' },
  'rust: pins a Rust this Mac lacks, says an older one is enough': { 'Cargo.toml': '[package]\nname = "pinned"\nversion = "0.1.0"\nrust-version = "1.95"\n', 'rust-toolchain.toml': '[toolchain]\nchannel = "1.100.0"\n', 'src/main.rs': 'fn main() {}\n' },
  'rust: pins a Rust and says nothing more': { 'Cargo.toml': '[package]\nname = "strict"\nversion = "0.1.0"\n', 'rust-toolchain.toml': '[toolchain]\nchannel = "1.100.0"\n', 'src/main.rs': 'fn main() {}\n' },
  'rust: a desktop app with a browser build made by Trunk': { 'Cargo.toml': '[workspace]\nmembers = ["apps/sheet", "apps/sheet-web"]\n', 'apps/sheet/Cargo.toml': '[package]\nname = "sheet"\nversion = "0.1.0"\n\n[dependencies]\neframe = "0.29"\n', 'apps/sheet/src/main.rs': 'fn main() {}\n', 'apps/sheet-web/Cargo.toml': '[package]\nname = "sheet-web"\nversion = "0.1.0"\n\n[dependencies]\neframe = "0.29"\n', 'apps/sheet-web/src/main.rs': 'fn main() {}\n', 'apps/sheet-web/index.html': '<html><head><link data-trunk rel="rust" /></head></html>\n', 'apps/sheet-web/Trunk.toml': '[build]\ndist = "../../dist/web"\n' },
  'rust: an eframe desktop app, with no desktop-web on this Mac': { 'Cargo.toml': '[package]\nname = "sheet"\nversion = "0.1.0"\n\n[dependencies]\neframe = "0.29"\n', 'src/main.rs': 'fn main() {}\n' },
  'node: names its package tool': { 'package.json': JSON.stringify({ name: 'x', packageManager: 'bun@1.2.0', scripts: { dev: 'vite' }, devDependencies: { vite: '^6', tailwindcss: '^4' } }) },
  'node: a workspace written the workspace: way': { 'package.json': JSON.stringify({ name: 'x', scripts: { dev: 'node server.js' }, dependencies: { '@x/core': 'workspace:^' } }) },
  'node: yarn.lock': { 'package.json': pkg({ scripts: { start: 'yarn --cwd ./app start' } }), 'yarn.lock': '' },
  'go: the program named after the module': { 'go.mod': 'module github.com/someone/podinfo\n\ngo 1.22\n', 'cmd/podcli/main.go': 'package main\nfunc main() {}\n', 'cmd/podinfo/main.go': 'package main\nimport "net/http"\nfunc main() { http.ListenAndServe(":9898", nil) }\n' },
  'python: the version it names': { 'requirements.txt': 'flask\n', 'app.py': 'from flask import Flask\napp = Flask(__name__)\n', '.python-version': '3.11.9\n' },
  'node: ships its own node_modules': { 'package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '^4', tailwindcss: '^3' } }), 'node_modules/.bin/vite': '#!/bin/sh\n' },
  'node vite by dependency': { 'package.json': pkg({ scripts: { dev: 'node dev.js' }, devDependencies: { vite: '^6' } }) },
  'node next': { 'package.json': pkg({ scripts: { dev: 'next dev' }, dependencies: { next: '15', vite: '6' } }) },
  'node astro': { 'package.json': pkg({ scripts: { dev: 'astro dev' } }) },
  'node angular': { 'package.json': pkg({ scripts: { serve: 'ng serve' } }) },
  'node preview': { 'package.json': pkg({ scripts: { build: 'vite build', preview: 'vite preview' } }) },
  'node build only': { 'package.json': pkg({ scripts: { build: 'eleventy' } }) },
  'node bin object': { 'package.json': pkg({ name: '@me/greet', bin: { zeta: 'z.js', alpha: 'a.js' } }) },
  'node bin string': { 'package.json': pkg({ name: '@me/greet', bin: 'cli.js' }) },
  'node main': { 'package.json': pkg({ main: 'app/server.js' }), 'app/server.js': '' },
  'node index.js': { 'package.json': pkg({}), 'index.js': '' },
  'node nothing': { 'package.json': pkg({}) },
  'node broken json': { 'package.json': '{ not json', 'server.js': '' },
  'page with package.json': { 'package.json': pkg({}), 'index.html': '<h1>hi</h1>' },
  'python django': { 'manage.py': '', 'requirements.txt': 'django' },
  'python streamlit': { 'app.py': 'import streamlit', 'requirements.txt': 'streamlit==1.40' },
  'python gradio': { 'demo.py': 'import gradio', 'pyproject.toml': '[project]\nname="x"\ndependencies=["gradio"]\n' },
  'python fastapi': { 'main.py': 'from fastapi import FastAPI\napi = FastAPI()', 'requirements.txt': 'fastapi\nuvicorn' },
  'python flask': { 'app.py': 'from flask import Flask\napp = Flask(__name__)', 'requirements.txt': 'flask' },
  'python serves': { 'server.py': 'from http.server import HTTPServer' },
  'python script': { 'main.py': 'print("hi")' },
  'python cli': { 'pyproject.toml': '[project]\nname = "greet"\n\n[project.scripts]\ngreet = "greet:main"\n' },
  'python setup.py': { 'setup.py': 'from setuptools import setup; setup()' },
  'go web': { 'go.mod': 'module x', 'main.go': 'package main\nfunc main() { http.ListenAndServe(":8080", nil) }' },
  'go tool': { 'go.mod': 'module x', 'main.go': 'package main\nfunc main() {}' },
  'go cmd': { 'go.mod': 'module x', 'lib.go': 'package x', 'cmd/zed/main.go': 'package main', 'cmd/alpha/main.go': 'package main' },
  'go library': { 'go.mod': 'module x', 'lib.go': 'package x' },
  'rust web': { 'Cargo.toml': '[package]\nname="x"\n[dependencies]\naxum = "0.8"\n' },
  'rust tool': { 'Cargo.toml': '[package]\nname="x"\n[dependencies]\nclap = "4"\n' },
  'rust desktop': { 'Cargo.toml': '[package]\nname="x"\n[dependencies]\neframe = "0.29"\n' },
  'rust workspace table': { 'Cargo.toml': '[workspace]\nmembers=["a"]\n', 'a/Cargo.toml': '[package]\nname="a"\n[dependencies.actix-web]\nversion = "4"\n' },
  'page': { 'index.html': '<h1>hi</h1>' },
  'page in docs': { 'docs/index.html': '<h1>hi</h1>', 'README.md': '' },
  'docker only': { Dockerfile: 'FROM alpine' },
  'compose only': { 'compose.yaml': 'services: {}' },
  'nothing': { 'README.md': 'hello' },
};
const TOOLSETS = [['node', 'pnpm', 'bun', 'yarn', 'python3', 'uv', 'go', 'cargo'], ['node', 'python3'], ['node'], []];

test('the native app and the web app decide the same way to run every kind of repository', { skip: !built && 'the native app is not built' }, () => {
  let compared = 0;
  for (const [name, files] of Object.entries(CASES)) {
    const dir = folder(files);
    for (const tools of TOOLSETS) {
      const web = detect(dir, (t) => tools.includes(t));
      const native = JSON.parse(swift(['--plan', dir], { COOLIMAC_TOOLS: tools.join(',') })) as object;
      assert.deepEqual(native, JSON.parse(JSON.stringify(web)), `${name}, with ${tools.join(', ') || 'nothing'} installed`);
      compared++;
    }
  }
  assert.equal(compared, Object.keys(CASES).length * TOOLSETS.length);
});

test('the native app and the web app write the same seal, character for character', { skip: !built && 'the native app is not built' }, () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'coolimac-seal-')));
  for (const tools of [[], ['python3', 'uv'], ['go'], ['cargo'], ['node', 'pnpm', 'bun']]) {
    assert.equal(swift(['--print-seal', dir, '54321', tools.join(',') || 'node']), sealProfile(dir, 54321, toolFolders(tools)), `tools: ${tools.join(', ') || 'none'}`);
  }
});

// ---------- the Swift engine, run through the same stand-in projects as the web app's end-to-end test

const reports = (lang: 'js' | 'py' | 'go' | 'rs'): string => ({
  js: `const fs = require('fs'), http = require('http');
const tryIt = (f) => { try { f(); return 'ALLOWED'; } catch (e) { return 'refused'; } };
const r = { home: tryIt(() => fs.readdirSync(${JSON.stringify(homedir())})), writeOutside: tryIt(() => fs.writeFileSync(${JSON.stringify(join(tmpdir(), 'coolimac-outside'))}, 'x')), writeInside: tryIt(() => fs.writeFileSync(__dirname + '/inside-probe', 'x')) };
http.createServer((q, s) => s.end(JSON.stringify(r))).listen(process.env.PORT);
`,
  py: `import os, json
from http.server import BaseHTTPRequestHandler, HTTPServer
def attempt(f):
    try:
        f(); return 'ALLOWED'
    except Exception:
        return 'refused'
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(json.dumps({'python': True, 'home': attempt(lambda: os.listdir(${JSON.stringify(homedir())}))}).encode())
    def log_message(self, *a): pass
HTTPServer(('0.0.0.0', int(os.environ['PORT'])), H).serve_forever()
`,
  go: `package main

import (

	"fmt"
	"net/http"
	"os"
)

func main() {
	_, err := os.ReadDir(${JSON.stringify(homedir())})
	home := "ALLOWED"
	if err != nil {
		home = "refused"
	}
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { fmt.Fprintf(w, "go home=%s", home) })
	http.ListenAndServe(":"+os.Getenv("PORT"), nil)
}
`,
  rs: `fn main() {
    let home = match std::fs::read_dir(${JSON.stringify(homedir())}) { Ok(_) => "ALLOWED", Err(_) => "refused" };
    println!("rust tool home={}", home);
}
`,
})[lang];
const has = (tool: string): boolean => spawnSync('/bin/zsh', ['-lic', `command -v ${tool}`], { stdio: 'ignore' }).status === 0;

test('native app: a Node program is sealed, started and served, and is kept to this Mac', { skip: !built && 'the native app is not built' }, () => {
  const out = swift(['--selftest', folder({ 'package.json': pkg({ name: 'probe', version: '1.0.0', scripts: { start: 'node server.js' } }), 'server.js': reports('js') })]);
  assert.match(out, /plan: node, server\./);
  assert.match(out, /listens more widely than this Mac: false/);
  assert.match(out, /\{"home":"refused","writeOutside":"refused","writeInside":"ALLOWED"\}/);
  assert.equal(existsSync(join(tmpdir(), 'coolimac-outside')), false);
});

test('native app: a Python program that asks for every address is sealed, served, and kept to this Mac', { skip: !built && 'the native app is not built' }, () => {
  const out = swift(['--selftest', folder({ 'server.py': reports('py') })]);
  assert.match(out, /plan: python, server\./);
  assert.match(out, /listens more widely than this Mac: false/);
  assert.match(out, /"home": "refused"/);
});

test('native app: a Go program is built and served under the seal, and is reported when it listens more widely', { skip: (!built && 'the native app is not built') || (!has('go') && 'Go is not installed') }, () => {
  const out = swift(['--selftest', folder({ 'go.mod': 'module gosite\n\ngo 1.21\n', 'main.go': reports('go') })]);
  assert.match(out, /plan: go, server\./);
  assert.match(out, /listens more widely than this Mac: true/);
  assert.match(out, /go home=refused/);
});

test('native app: a Rust tool is built under the seal, and a command typed to it runs under the seal', { skip: (!built && 'the native app is not built') || (!has('cargo') && 'Rust is not installed') }, () => {
  const out = swift(['--selftest', folder({ 'Cargo.toml': '[package]\nname = "rusttool"\nversion = "0.1.0"\nedition = "2021"\n', 'src/main.rs': reports('rs') }), '--run', 'cargo run --release -q']);
  assert.match(out, /plan: rust, tool\./);
  assert.match(out, /ready\. hint: cargo run --release -- --help/);
  assert.match(out, /rust tool home=refused/);
});

test('native app: a page that has to be built is built under the seal; a plain page is shown; a link pointing outside is not served', { skip: !built && 'the native app is not built' }, () => {
  const builtPage = swift(['--selftest', folder({ 'package.json': pkg({ name: 'built', version: '1.0.0', scripts: { build: `node -e "require('fs').mkdirSync('dist');require('fs').writeFileSync('dist/index.html','<h1>built page</h1>')"` } }) })]);
  assert.match(builtPage, /plan: node, page\.[\s\S]*<h1>built page<\/h1>/);
  const dir = folder({ 'index.html': '<h1>plain page</h1>' });
  const secret = join(mkdtempSync(join(tmpdir(), 'coolimac-secret-')), 'secret.txt');
  writeFileSync(secret, 'outside the repository');
  symlinkSync(secret, join(dir, 'leak.txt'));
  const plain = swift(['--selftest', dir]);
  assert.match(plain, /<h1>plain page<\/h1>/);
  assert.match(plain, /outside link served: false/);
});

test('native app: its proxy refuses this Mac and private addresses and passes the public internet', { skip: !built && 'the native app is not built' }, async (t) => {
  const { spawn } = await import('node:child_process');
  const proxy = spawn(app, ['--proxy-only'], { stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const port = await new Promise<string>((done) => proxy.stdout.once('data', (b: Buffer) => done(b.toString().trim())));
    const via = (url: string): string => spawnSync('/usr/bin/curl', ['-s', '-m', '8', '-x', `http://127.0.0.1:${port}`, '-o', '/dev/null', '-w', '%{http_code}', url], { encoding: 'utf8' }).stdout.trim();
    for (const url of ['http://127.0.0.1:22/', 'http://192.168.1.1/', 'http://10.0.0.1/', 'http://169.254.169.254/', 'http://localhost/', 'http://localtest.me/', 'http://example.com:8080/']) assert.equal(via(url), '403', url);
    if (spawnSync('/usr/bin/curl', ['-s', '-m', '8', '-o', '/dev/null', 'https://example.com/']).status !== 0) { t.diagnostic('this Mac is offline; the public internet was not checked'); return; }
    assert.equal(via('https://example.com/'), '200');
  } finally { proxy.kill('SIGKILL'); }
});

test('native app: every language "Write code" offers runs its starter inside the seal and prints its line', { skip: !built && 'the native app is not built' }, () => {
  const out = swift(['--languages']);
  const lines = out.trim().split('\n');
  assert.ok(lines.length >= 3, out);
  assert.deepEqual(lines.filter((l) => !l.startsWith('PASS ')), [], out);
});

test('native app: the files editor lists only the project\'s own text files and refuses to write outside the project', { skip: !built && 'the native app is not built' }, async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, existsSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const base = mkdtempSync(join(tmpdir(), 'coolimac-files-'));
  const project = join(base, 'project');
  mkdirSync(join(project, 'src'), { recursive: true }); mkdirSync(join(project, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(project, 'src', 'index.html'), '<title>a</title>'); writeFileSync(join(project, 'node_modules', 'x', 'index.js'), ''); writeFileSync(join(project, 'logo.png'), 'x');
  mkdirSync(join(base, 'outside')); symlinkSync(join(base, 'outside'), join(project, 'way-out'));
  assert.deepEqual(swift(['--files', project]).trim().split('\n'), ['src/index.html']);
  assert.match(swift(['--files', project, 'src/index.html', '<title>b</title>']), /written/);
  assert.equal(readFileSync(join(project, 'src', 'index.html'), 'utf8'), '<title>b</title>');
  assert.match(swift(['--files', project, '../outside/evil.txt', 'x']), /refused/);
  assert.match(swift(['--files', project, 'way-out/evil.txt', 'x']), /refused/);
  assert.equal(existsSync(join(base, 'outside', 'evil.txt')), false);
});

test('native app: videos made for another system than the Mac are left out, by the same rule as the web app', { skip: !built && 'the native app is not built' }, async () => {
  const { forOtherSystem } = await import('../src/catalog.ts');
  const titles = ['How to Install and Set Up yt-dlp on Windows (2026)', 'Download and install the .exe', 'Lazygit on Ubuntu 24.04', 'Uptime Kuma on a Raspberry Pi', 'Run it in Termux on Android', 'Setup with PowerShell and WSL2', 'Rebase Magic With Lazygit', 'Install on Windows, Mac and Linux', 'yt-dlp on macOS with Homebrew', 'How to Deploy Uptime Kuma from GitHub in 40 Seconds (No Docker or Linux Needed!)', 'Works without Windows at all', 'Stained glass windowsill tutorial'];
  const said = swift(['--other-system', ...titles]).trim().split('\n');
  assert.deepEqual(said, titles.map((t) => `${forOtherSystem(t) ? 'left out' : 'kept'}: ${t}`));
  assert.equal(said.filter((l) => l.startsWith('left out')).length, 6);
});

test('native app: a program is told of a SQLite database only once the trial has one, and can use it', { skip: !built && 'the native app is not built' }, () => {
  assert.equal(swift(['--database-check']).trim(), 'before: url=[]\nafter: 42\nurl kind=file');
});
