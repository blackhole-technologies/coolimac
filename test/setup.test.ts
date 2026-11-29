// A repository's setup read from its files, for each of the five kinds of project, and the space built from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allows, namesOf, readSetup, setupLine } from '../src/setup.ts';
import type { RunPlan } from '../src/detect.ts';

const project = (files: Record<string, string>): string => {
  const d = mkdtempSync(join(tmpdir(), 'setup-'));
  for (const [n, t] of Object.entries(files)) writeFileSync(join(d, n), t);
  return d;
};
const plan = (stack: RunPlan['stack'], tools: string[], install: string | null = 'x'): RunPlan => ({ stack, kind: 'server', why: '', install, start: 'y', pageFolders: [], tools, hint: null });

test('Node: its version is read, npm is let through, and git hosts only when it names a package by repository', () => {
  const plain = readSetup(project({ 'package.json': JSON.stringify({ engines: { node: '>=20' }, dependencies: { express: '^4' } }) }), plan('node', ['node', 'pnpm']), ['api.example.org']);
  assert.equal(plain.versions.node, '>=20');
  assert.ok(allows(plain, 'registry.npmjs.org'));
  assert.ok(allows(plain, 'api.example.org') && allows(plain, 'eu.api.example.org'), 'a name read covers the names under it');
  assert.ok(!allows(plain, 'github.com'), 'no package is named by repository');
  assert.ok(!allows(plain, 'collect.evil-example.net'));
  const git = readSetup(project({ 'package.json': JSON.stringify({ dependencies: { core: 'github:someone/core' } }), '.nvmrc': 'v16\n' }), plan('node', ['node']), []);
  assert.equal(git.versions.node, '16');
  assert.ok(allows(git, 'codeload.github.com') && allows(git, 'objects.githubusercontent.com'));
});

test('Python: its version is read from .python-version or pyproject, and only its package sites are let through', () => {
  const s = readSetup(project({ 'pyproject.toml': '[project]\nrequires-python = ">=3.11"\n', 'requirements.txt': 'flask\n' }), plan('python', ['python3']), []);
  assert.equal(s.versions.python, '>=3.11');
  assert.ok(allows(s, 'pypi.org') && allows(s, 'files.pythonhosted.org'));
  assert.ok(!allows(s, 'registry.npmjs.org'), 'not Node\'s');
  assert.ok(!allows(s, 'github.com'));
  const uv = readSetup(project({ '.python-version': '3.12\n' }), plan('python', ['python3', 'uv'], 'uv venv -q --python 3.12 .venv'), []);
  assert.equal(uv.versions.python, '3.12');
  assert.ok(allows(uv, 'github.com'), 'uv fetches its Python builds from GitHub');
});

test('Go: its version and toolchain are read, and its module proxy and git hosts are let through', () => {
  const s = readSetup(project({ 'go.mod': 'module x\n\ngo 1.22\ntoolchain go1.22.4\n' }), plan('go', ['go']), []);
  assert.equal(s.versions.go, '1.22.4');
  assert.ok(allows(s, 'proxy.golang.org') && allows(s, 'sum.golang.org') && allows(s, 'github.com'));
  assert.ok(!allows(s, 'pypi.org'));
});

test('Rust: its toolchain is read, crates.io is let through, and git hosts only when Cargo.toml names a git package', () => {
  const s = readSetup(project({ 'Cargo.toml': '[package]\nname = "x"\nrust-version = "1.75"\n[dependencies]\nserde = "1"\n', 'rust-toolchain.toml': '[toolchain]\nchannel = "1.79.0"\n' }), plan('rust', ['cargo']), []);
  assert.equal(s.versions.rust, '1.79.0');
  assert.ok(allows(s, 'static.crates.io') && allows(s, 'index.crates.io'));
  assert.ok(!allows(s, 'github.com'));
  const git = readSetup(project({ 'Cargo.toml': '[dependencies]\nfoo = { git = "https://github.com/a/foo" }\n' }), plan('rust', ['cargo']), []);
  assert.ok(allows(git, 'github.com'));
});

test('A plain page fetches nothing; a Go project that builds a web front with Node is let reach npm as well', () => {
  const page = readSetup(project({ 'index.html': '<p>hi</p>' }), plan('page', [], null), []);
  assert.deepEqual(page.installFrom, []);
  assert.deepEqual(namesOf(page), []);
  const both = readSetup(project({ 'go.mod': 'module x\ngo 1.21\n' }), plan('go', ['go', 'node']), []);
  assert.ok(allows(both, 'registry.npmjs.org') && allows(both, 'proxy.golang.org'));
});

test('Names a person allowed are let through, junk names from a reading are dropped, and the card says it plainly', () => {
  const s = readSetup(project({}), plan('node', ['node']), ['api.example.org', 'not a name', 'javascript:alert(1)', 'localhost'], ['cdn.example.net']);
  assert.deepEqual(s.reaches, ['api.example.org']);
  assert.ok(allows(s, 'cdn.example.net'));
  assert.match(setupLine(s), /^Built for its setup: it may fetch packages from registry\.npmjs\.org.*its code contacts api\.example\.org; you allowed cdn\.example\.net\. Any other name is held back and you are asked\.$/);
});

test('a framework that fetches while it is built has that in its setup: Next.js and its fonts', () => {
  const s = readSetup(project({ 'package.json': JSON.stringify({ dependencies: { next: '15.0.0', react: '19' } }) }), plan('node', ['node']), []);
  assert.ok(allows(s, 'fonts.googleapis.com') && allows(s, 'fonts.gstatic.com'));
  const plain = readSetup(project({ 'package.json': JSON.stringify({ dependencies: { react: '19' } }) }), plan('node', ['node']), []);
  assert.ok(!allows(plain, 'fonts.googleapis.com'), 'not without Next.js');
});
