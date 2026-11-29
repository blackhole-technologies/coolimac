// A repository's setup, read from its own files and from the reading of its code, before anything of it runs; and
// the isolated space built from that setup. The owner, 29 November 2026: "before a repo is run, the code should be
// read for its setup. once its setup is established, the isolated environment is built for that setup", for all
// five kinds of project at once ("when the body grows something … it builds them all at once").
//
// What the setup decides today:
//   - which programs the seal lets it read (the plan's tools: native.ts, toolFolders);
//   - which internet names its door on the proxy passes, while it installs and while it runs: the package sites its
//     kind of project fetches from, the names the reading of its code says it contacts, and names the person has
//     allowed for it since. Any other name is held back (egress.ts), and the person is asked (guard.ts);
//   - the versions its files ask for, said on its card.
// What it does not decide: the seal's other rules, which are the same for every repository (its own folder only,
// nothing of the person's, nothing on this Mac's network).
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { RunPlan, Stack } from './detect.ts';

export interface Setup {
  stack: Stack;
  /** The programs it is run with (the plan's). */
  tools: string[];
  /** The versions its own files ask for, where they say: node, python, go, rust. */
  versions: Record<string, string>;
  /** The names packages are fetched from for its kind of project. */
  installFrom: string[];
  /** The names the reading of its code says it contacts. */
  reaches: string[];
  /** Names the person has allowed for this repository after it was refused them. */
  granted: string[];
  /** The files the setup was read from. */
  readFrom: string[];
}

/** Where each kind of project fetches its packages and tools from. A leading `*.` means any name under it. */
export const FETCH: Record<string, string[]> = {
  node: ['registry.npmjs.org', 'registry.yarnpkg.com', 'npm.pkg.github.com', 'nodejs.org', 'bun.sh', 'jsr.io', 'npm.jsr.io'],
  python: ['pypi.org', 'files.pythonhosted.org', 'astral.sh', '*.astral.sh'],
  go: ['proxy.golang.org', 'sum.golang.org', 'go.dev', 'dl.google.com', 'golang.org', 'gopkg.in', 'storage.googleapis.com'],
  rust: ['crates.io', 'static.crates.io', 'index.crates.io', 'static.rust-lang.org'],
  // Code fetched straight from a git host: packages named by repository, Go modules, Trunk and Python's own builds.
  git: ['github.com', 'api.github.com', 'codeload.github.com', '*.githubusercontent.com', 'gitlab.com'],
};
/**
 * What a package it uses fetches while it is built, beyond packages: a framework's own downloads. Each is read from
 * that package's own code, not remembered. next: next/font/google downloads fonts at build time (Next.js's font
 * page, 29 November 2026: "downloaded at build time"); its downloader (next/dist/compiled/@next/font/dist/google/
 * fetch-css-from-google-fonts.js) names fonts.googleapis.com and fonts.gstatic.com. Found when Hermes3D and
 * principle-app were refused fonts.googleapis.com.
 */
export const BUILDS_FETCH: Record<string, string[]> = {
  next: ['fonts.googleapis.com', 'fonts.gstatic.com'],
};

/** Which tools mean which kind of fetching. */
const TOOL_KIND: Record<string, string> = { node: 'node', npm: 'node', npx: 'node', pnpm: 'node', yarn: 'node', bun: 'node', deno: 'node', python3: 'python', uv: 'python', go: 'go', cargo: 'rust' };

/** A file of the project, at most a megabyte, never through a link; null when it is not there. */
function file(project: string, name: string): string | null {
  try {
    const fd = openSync(join(project, name), constants.O_RDONLY | constants.O_NOFOLLOW);
    try { const buf = Buffer.alloc(Math.min(fstatSync(fd).size, 1_000_000)); readSync(fd, buf, 0, buf.length, 0); return buf.toString('utf8'); } finally { closeSync(fd); }
  } catch { return null; }
}

/** Whether its files name code fetched straight from a git host. */
function fromGit(project: string, stack: Stack, plan: RunPlan, seen: Record<string, string>): boolean {
  if (stack === 'go') return true; // a Go module not on Go's proxy is fetched from where it lives
  if (/github\.com|trunk|uv python install|uv venv/.test(`${plan.install ?? ''} ${plan.start ?? ''}`)) return true;
  const pkg = seen['package.json'];
  if (pkg) {
    try {
      const p = JSON.parse(pkg) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
      if (Object.values({ ...p.dependencies, ...p.devDependencies, ...p.optionalDependencies }).some((v) => typeof v === 'string' && /^(?:github:|gitlab:|bitbucket:|git\+|git:\/\/|https?:\/\/|[\w.-]+\/[\w.-]+(?:#.*)?$)/.test(v))) return true;
    } catch { /* not JSON: nothing named */ }
  }
  if (/git\+https?:|github\.com|gitlab\.com/.test(`${seen['requirements.txt'] ?? ''}${seen['pyproject.toml'] ?? ''}`)) return true;
  if (/\bgit\s*=\s*["']/.test(seen['Cargo.toml'] ?? '')) return true;
  return false;
}

/** Reads a repository's setup from its files, its plan and the reading of its code. */
export function readSetup(project: string, plan: RunPlan, reaches: string[], granted: string[] = []): Setup {
  const names = ['package.json', '.nvmrc', '.node-version', 'pyproject.toml', 'requirements.txt', '.python-version', 'runtime.txt', 'go.mod', 'Cargo.toml', 'rust-toolchain', 'rust-toolchain.toml'];
  const seen: Record<string, string> = {};
  for (const n of names) { const t = file(project, n); if (t !== null) seen[n] = t; }
  const versions: Record<string, string> = {};
  const nodeNamed = /^\s*v?(\d[\w.]*)/.exec(seen['.nvmrc'] ?? seen['.node-version'] ?? '')?.[1];
  let engines: string | undefined;
  try { engines = (JSON.parse(seen['package.json'] ?? '{}') as { engines?: { node?: string } }).engines?.node; } catch { /* not JSON */ }
  if (nodeNamed ?? engines) versions.node = String(nodeNamed ?? engines).slice(0, 40);
  const py = /^\s*(\d+\.\d+[\w.]*)/.exec(seen['.python-version'] ?? '')?.[1] ?? /python-(\d+\.\d+[\w.]*)/.exec(seen['runtime.txt'] ?? '')?.[1] ?? /requires-python\s*=\s*["']([^"']+)["']/.exec(seen['pyproject.toml'] ?? '')?.[1];
  if (py) versions.python = py.slice(0, 40);
  const go = /^toolchain\s+go(\S+)/m.exec(seen['go.mod'] ?? '')?.[1] ?? /^go\s+(\d[\w.]*)/m.exec(seen['go.mod'] ?? '')?.[1];
  if (go) versions.go = go;
  const rust = /channel\s*=\s*["']([^"']+)["']/.exec(seen['rust-toolchain.toml'] ?? '')?.[1] ?? /^\s*([\w.-]+)\s*$/.exec(seen['rust-toolchain'] ?? '')?.[1] ?? /rust-version\s*=\s*["']([^"']+)["']/.exec(seen['Cargo.toml'] ?? '')?.[1];
  if (rust) versions.rust = rust;

  const kinds = new Set<string>();
  if (plan.stack !== 'page') kinds.add(plan.stack);
  for (const t of plan.tools) { const k = TOOL_KIND[t]; if (k) kinds.add(k); }
  // A plan that fetches an older Node fetches it from nodejs.org.
  if (/nodejs\.org/.test(`${plan.install ?? ''} ${plan.start ?? ''}`)) kinds.add('node');
  if (plan.stack !== 'page' && plan.install && fromGit(project, plan.stack, plan, seen)) kinds.add('git');
  const uses = ((): string[] => { try { const p = JSON.parse(seen['package.json'] ?? '{}') as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }; return Object.keys({ ...p.dependencies, ...p.devDependencies }); } catch { return []; } })();
  const builds = uses.flatMap((u) => BUILDS_FETCH[u] ?? []);
  const installFrom = plan.install ? [...new Set([...[...kinds].flatMap((k) => FETCH[k] ?? []), ...builds])] : [];
  const clean = (list: string[]): string[] => [...new Set(list.map((h) => h.toLowerCase().trim().replace(/\.$/, '')).filter((h) => /^(\*\.)?[a-z0-9.-]+\.[a-z]{2,}$/.test(h)))].sort();
  return { stack: plan.stack, tools: plan.tools, versions, installFrom, reaches: clean(reaches), granted: clean(granted), readFrom: Object.keys(seen) };
}

const under = (host: string, pattern: string): boolean => (pattern.startsWith('*.') ? host === pattern.slice(2) || host.endsWith(pattern.slice(1)) : host === pattern);

/** Every name the setup lets through, as patterns (`*.` for any name under one). The Mac app's proxy is given this list. */
export function namesOf(s: Setup): string[] {
  // A name the reading gave covers the names under it too: api.example.org is let through when example.org was read.
  return [...new Set([...s.installFrom, ...[...s.reaches, ...s.granted].flatMap((h) => (h.startsWith('*.') ? [h] : [h, `*.${h}`]))])];
}

/** Whether the setup lets a name through. */
export function allows(s: Setup, host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return namesOf(s).some((p) => under(h, p));
}

/** The setup as one plain sentence for the card. */
export function setupLine(s: Setup): string {
  const v = Object.entries(s.versions).map(([k, x]) => `${k === 'node' ? 'Node' : k === 'python' ? 'Python' : k === 'go' ? 'Go' : 'Rust'} ${x}`);
  const kinds = s.installFrom.length ? `it may fetch packages from ${s.installFrom.filter((h) => !h.startsWith('*.')).slice(0, 4).join(', ')}${s.installFrom.length > 4 ? ' and the like' : ''}` : 'it fetches no packages';
  const reach = s.reaches.length ? `; its code contacts ${s.reaches.slice(0, 4).join(', ')}${s.reaches.length > 4 ? ` and ${s.reaches.length - 4} more` : ''}` : '; its code was not found to contact anything';
  const granted = s.granted.length ? `; you allowed ${s.granted.join(', ')}` : '';
  return `Built for its setup${v.length ? ` (its files ask for ${v.join(', ')})` : ''}: ${kinds}${reach}${granted}. Any other name is held back and you are asked.`;
}
