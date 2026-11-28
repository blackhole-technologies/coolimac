// Works out how to run a repository directly on a Mac from its files: what kind of thing it is, how to install
// it, how to start it, and whether it shows a page or is a tool you type to. Nothing here runs anything.
// The native app's Detect.swift follows this file rule for rule; `test/plan-parity.test.ts` holds them together.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export type Stack = 'page' | 'node' | 'python' | 'go' | 'rust';

export interface RunPlan {
  stack: Stack;
  /** page: files are shown as they are. server: a program that opens a page on $PORT. tool: a program you type to. */
  /** tab: a small front-end project run in the browser tab; nothing is installed into it and none of its code is started on the Mac. */
  kind: 'page' | 'server' | 'tool' | 'tab';
  why: string;
  /** Shell run once, sealed, in the project's folder. */
  install: string | null;
  /** Shell that starts the program, sealed. It is given $PORT and $HOST. Null for a page and for a tool with nothing to start. */
  start: string | null;
  /** For a page: the folders (inside the project) to look in for index.html, first match wins. '' is the project folder itself. */
  pageFolders: string[];
  /** The programs it needs on this Mac. */
  tools: string[];
  /** For a tool: the command to suggest in its terminal. */
  hint: string | null;
}
export interface NoPlan { cannot: string; }

const read = (dir: string, f: string): string | null => { try { return readFileSync(join(dir, f), 'utf8'); } catch { return null; } };
const has = (dir: string, f: string): boolean => existsSync(join(dir, f));
const isFile = (dir: string, f: string): boolean => { try { return statSync(join(dir, f)).isFile(); } catch { return false; } };
const firstOf = (dir: string, names: string[]): string | null => names.find((n) => isFile(dir, n)) ?? null;

const PAGE_OUTPUT = ['dist', 'build', 'out', '_site', 'public'];
const COMPOSE = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];

// ---------- Node

interface Pkg { name?: string; scripts?: Record<string, string>; main?: string; bin?: string | Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; }

/** npm's install, tried again the way npm did before it was strict about versions when the first try cannot agree on them. */
export const NPM_INSTALL = 'npm install --include=dev --no-audit --no-fund || npm install --include=dev --no-audit --no-fund --legacy-peer-deps';

/** pnpm's install: told not to stop over build scripts nobody approved, and to run them all unless the project lists its own. */
export const PNPM_INSTALL = (ownBuilds: boolean): string => `pnpm install ${ownBuilds ? '' : '--config.dangerously-allow-all-builds=true '}--config.strict-dep-builds=false`;

/** What is started for a project that runs in the browser tab: the app's own small server (src/tab/server.ts), sealed. */
export const TAB_START = 'node "$COOLIMAC_TAB_SERVER" --store "$COOLIMAC_TAB_STORE"';
// Packages that mean a project needs more than the browser tab can do: a server of its own, a build step with
// plugins, or a desktop shell.
const TAB_BLOCK = /^(next|nuxt|astro|@sveltejs\/kit|@remix-run\/.*|@react-router\/dev|express|fastify|koa|hono|electron.*|@electron.*|@tauri-apps\/.*|tailwindcss|@tailwindcss\/.*|postcss|autoprefixer|solid-js|@angular\/.*|vite-plugin-.*|@[^/]+\/vite-plugin-.*|unplugin.*|vitepress|@builder\.io\/qwik.*|@vitejs\/plugin-legacy)$/;
/** Whether a Node project is a small Vite front-end the browser tab can run as it is. */
function fitsTab(dir: string, pkg: Pkg & { workspaces?: unknown }, deps: Record<string, string>): boolean {
  if (!('vite' in deps) || pkg.workspaces) return false;
  if (Object.keys(deps).some((d) => d !== '@sveltejs/vite-plugin-svelte' && TAB_BLOCK.test(d))) return false;
  const config = ['vite.config.ts', 'vite.config.js', 'vite.config.mjs', 'vite.config.mts'].map((f) => { try { return readFileSync(join(dir, f), 'utf8'); } catch { return null; } }).find((t) => t !== null) ?? '';
  const root = /\broot\s*:\s*['"`]([^'"`]+)['"`]/.exec(config)?.[1] ?? '.';
  return !root.startsWith('/') && !root.includes('..') && isFile(join(dir, root), 'index.html');
}

/**
 * The older Node an old project needs, or null. This Mac's Node is far newer than what a project from some years
 * ago was written for, and such a project stops inside its own old packages (Doodle3D-Transform: webpack 3's server
 * asks Node for a part that newer Nodes no longer have). A project is taken as old when it uses webpack 4 or older,
 * its old dev server, Babel 6 or node-sass, or when it names a Node of 18 or older itself (.nvmrc, .node-version,
 * or `engines.node` with an upper limit). Node 16 is the oldest made for Apple silicon.
 */
export function olderNode(dir: string): number | null {
  let pkg: Pkg & { engines?: { node?: string } } = {};
  try { pkg = JSON.parse(read(dir, 'package.json') ?? '{}') as typeof pkg; } catch { return null; }
  const deps: Record<string, string> = { ...pkg.dependencies, ...pkg.devDependencies };
  const major = (v: string | undefined): number | null => { const m = /(\d+)/.exec(v ?? ''); return m ? Number(m[1]) : null; };
  const fit = (m: number | null): number | null => (m === null || m > 18 ? null : Math.max(16, m));
  const named = /^\s*v?(\d+)/.exec(read(dir, '.nvmrc') ?? read(dir, '.node-version') ?? '');
  if (named) return fit(Number(named[1]));
  const engine = String(pkg.engines?.node ?? '').trim();
  const below = /<\s*(=?)\s*(\d+)/.exec(engine);
  if (below) return fit(Number(below[2]) - (below[1] ? 0 : 1));
  if (/^[~^]?\s*\d+(\.(\d+|x|\*))*$/.test(engine)) return fit(major(engine));
  const old = (name: string, upTo: number): boolean => { const m = major(deps[name]); return m !== null && m <= upTo && !/^(github:|git|https?:|file:|\*|latest)/.test(deps[name] ?? ''); };
  return old('webpack', 4) || old('webpack-dev-server', 3) || 'babel-core' in deps || 'node-sass' in deps ? 16 : null;
}
/**
 * Fetches that Node once into the shared tools folder (from nodejs.org) and puts it in front of this Mac's. For Node 16
 * the Intel build is taken when this Mac can run Intel programs (Rosetta): the packages of that time with a part in C
 * ship that part ready-made for Intel Macs only, and do not compile for Apple silicon (Doodle3D-Transform's leveldown).
 */
export const olderNodeGet = (m: number): string => `A=arm64; ${m <= 16 ? 'arch -x86_64 /usr/bin/true 2>/dev/null && A=x64; ' : ''}N="$COOLIMAC_TOOLS_STORE/node-${m}-$A"; [ -x "$N/bin/node" ] || { F=$(curl -fsSL https://nodejs.org/dist/latest-v${m}.x/SHASUMS256.txt | grep -o "node-v[0-9.]*-darwin-$A.tar.gz" | head -1); [ -n "$F" ] && mkdir -p "$N" && curl -fsSL "https://nodejs.org/dist/latest-v${m}.x/$F" | tar -xz -C "$N" --strip-components 1; }; export PATH="$N/bin:$PATH"`;
/**
 * What a command needs fetched into the stores every trial shares (Trunk and its helpers, an older Node, a Python),
 * as one command of Coolimac's own that runs nothing of the repository's; null when it needs nothing. The stores
 * can only be read by a repository's own commands, so that no repository can change a tool a later one will run
 * (found by the audit of 28 November 2026). The engine runs this first, by itself, with the stores open to it.
 */
export function storeFetch(command: string): { tools: string | null; python: string | null } | null {
  const tools: string[] = [];
  if (command.includes(TRUNK_GET)) tools.push(`${TRUNK_GET} && ${BINDGEN_GET}`);
  const node = olderNodePart(command.slice(Math.max(0, command.indexOf('A=arm64; '))));
  if (node) tools.push(node.replace(/; $/, ''));
  const python = /uv venv -q --python (\d+\.\d+)\b/.exec(command)?.[1];
  return tools.length || python ? { tools: tools.length ? tools.join('; ') : null, python: python ? `uv python install --no-config ${python}` : null } : null;
}
/**
 * What Coolimac put in front of a plan's own command to make it run here (a Rust pin set aside, an older Node), so
 * that a start command the person gives instead keeps it (paperclip, started with its dev script, lost the Rust pin).
 */
export function keptPrefix(planned: string | null | undefined): string {
  const c = planned ?? '';
  const pin = c.indexOf(RUST_PIN);
  const ok = pin >= 0 && c.slice(0, pin).endsWith('RUST_OLDER_OK=1; ') ? 'RUST_OLDER_OK=1; ' : '';
  return `${pin >= 0 ? `${ok}${RUST_PIN}; ` : ''}${olderNodePart(pin >= 0 ? c.slice(pin + RUST_PIN.length + 2) : c)}`;
}
/** The part of an install or start command that fetches an older Node, or '' when it has none. */
export const olderNodePart = (command: string | null | undefined): string => /^A=arm64; .*?export PATH="\$N\/bin:\$PATH"; /.exec(command ?? '')?.[0] ?? '';
/** A Node plan, changed to use the older Node its project needs. A project run in the browser tab is left alone: nothing of it runs on Node. */
function withOlderNode(dir: string, plan: RunPlan | NoPlan | null): RunPlan | NoPlan | null {
  if (!plan || 'cannot' in plan || plan.stack !== 'node' || plan.kind === 'tab') return plan;
  const m = olderNode(dir);
  if (m === null) return plan;
  const get = olderNodeGet(m);
  return { ...plan, why: `${plan.why} It is an old project, so Node ${m} is fetched for it and used instead of this Mac's.`, install: plan.install ? `${get}; { ${plan.install}; }` : null, start: plan.start ? `${get}; ${plan.start}` : null };
}

const ELECTRON_TOOLS = ['electron', 'electron-vite', 'electron-forge', '@electron-forge/cli', 'electron-builder'];
/**
 * The package of a Node repository that Electron runs (GitTube's rule, apps/server/src/detect/index.ts, read): the
 * folder a script hands to `electron` (genoffice's `electron apps/shell`), else the top when it has a main script and
 * Electron, else a workspace package that has both, the one with a product name first. Null when it is not Electron's.
 */
export function electronAppDir(dir: string, pkg: Pkg): string | null {
  type P = Pkg & { productName?: string; workspaces?: string[] | { packages?: string[] } };
  const p = pkg as P;
  const readP = (rel: string): P | null => { try { return JSON.parse(read(join(dir, rel), 'package.json') ?? 'null') as P | null; } catch { return null; } };
  const usesElectron = (x: P): boolean => ELECTRON_TOOLS.some((t) => t in { ...x.dependencies, ...x.devDependencies });
  for (const body of Object.values(p.scripts ?? {}).sort()) {
    const m = /(?:^|[\s&|;(])electron\s+(?!-)([^\s&|;)]+)/.exec(body);
    if (!m) continue;
    const target = m[1]!.replace(/^\.\//, '').replace(/\/$/, '') || '.';
    if (readP(target)?.main) return target;
  }
  if (p.main && usesElectron(p)) return '.';
  const globs = Array.isArray(p.workspaces) ? p.workspaces : p.workspaces?.packages ?? [];
  const found: Array<{ rel: string; named: boolean }> = [];
  for (const g of globs) {
    const parent = /^([^*]+)\/\*$/.exec(g)?.[1];
    if (!parent) continue;
    let names: string[] = [];
    try { names = readdirSync(join(dir, parent)).sort(); } catch { /* a workspace folder that is not there */ }
    for (const name of names) {
      const rel = `${parent}/${name}`;
      const app = readP(rel);
      let viteConfig = false;
      try { viteConfig = readdirSync(join(dir, rel)).some((f) => /^electron\.vite\.config\./.test(f)); } catch { /* not a folder */ }
      if (app?.main && (usesElectron(app) || viteConfig)) found.push({ rel, named: !!app.productName });
    }
  }
  found.sort((a, b) => Number(b.named) - Number(a.named)); // stable: among equals, the first by name
  return found[0]?.rel ?? null;
}

function detectNode(dir: string, installed: (tool: string) => boolean, tab: boolean): RunPlan | NoPlan | null {
  const raw = read(dir, 'package.json');
  if (raw === null) return null;
  let pkg: Pkg = {};
  try { pkg = JSON.parse(raw) as Pkg; } catch { /* a broken package.json still installs or fails with npm's own message */ }
  const scripts = pkg.scripts ?? {};
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };

  // The package manager the repository itself uses, when this Mac has it; npm otherwise.
  let pm = 'npm';
  if (has(dir, 'pnpm-lock.yaml') && installed('pnpm')) pm = 'pnpm';
  else if ((has(dir, 'bun.lockb') || has(dir, 'bun.lock')) && installed('bun')) pm = 'bun';
  else if (has(dir, 'yarn.lock') && installed('yarn')) pm = 'yarn';
  // A repository whose scripts expect yarn or pnpm, on a Mac that has neither: the tool is fetched with npm into
  // the trial's own folder and used from there (excalidraw's scripts call yarn by name).
  let borrowed = false;
  // The tool is the one its lock file names, else the one its package.json names ("packageManager"), else pnpm
  // for a workspace written in the `workspace:` way, which npm cannot install (dsh-browser, opencode).
  if (pm === 'npm') {
    const named = /"packageManager"\s*:\s*"(pnpm|yarn|bun)@/.exec(raw)?.[1] ?? null;
    const want = has(dir, 'pnpm-lock.yaml') ? 'pnpm' : has(dir, 'yarn.lock') ? 'yarn' : (has(dir, 'bun.lockb') || has(dir, 'bun.lock')) ? 'bun' : named ?? (raw.includes('"workspace:') ? 'pnpm' : null);
    if (want) { pm = want; borrowed = !installed(want); }
  }
  const PRE = borrowed ? 'export PATH="$HOME/.tools/bin:$PATH" && ' : '';
  const fetched = borrowed ? `npm install -g --prefix "$HOME/.tools" --no-audit --no-fund ${pm} && ` : '';
  // A repository that ships its own node_modules (often committed from Windows) has launchers that are not
  // runnable on a Mac; `npm rebuild` makes them again after installing.
  const shipped = has(dir, 'node_modules') ? ' && npm rebuild --no-audit --no-fund' : '';
  // pnpm stops with an error when packages have build scripts nobody approved; it is told not to stop. (Telling it
  // to run them all clashed with projects that list their own, as cc-switch does.)
  // A project that lists which packages may run build scripts keeps its own list; forcing them all clashes with it
  // (cc-switch). One that lists none has them all allowed, since everything runs inside the seal (shadcn-admin).
  const ownBuilds = /onlyBuiltDependencies|neverBuiltDependencies|ignoredBuiltDependencies|allowBuilds/.test(`${raw}\n${read(dir, 'pnpm-workspace.yaml') ?? ''}\n${read(dir, '.npmrc') ?? ''}`);
  // An old project whose packages no longer agree on versions is installed the way npm did before it was strict.
  const install = fetched + PRE + (pm === 'npm' ? `(${NPM_INSTALL})${shipped}` : pm === 'pnpm' ? PNPM_INSTALL(ownBuilds) : `${pm} install`);
  // pnpm checks the packages again each time a script is run, and fails where a build script was left out; the
  // install has just been done, so that check is switched off.
  const run = (s: string): string => `${PRE}${pm === 'pnpm' ? 'pnpm --config.verify-deps-before-run=false' : pm} run ${s}`;
  // npm hands a script only the arguments after `--`; the others pass them straight on.
  const runWith = (s: string, args: string): string => `${run(s)} ${pm === 'npm' ? '-- ' : ''}${args}`;
  // A Node project with a part written in Rust (genoffice's Sheets) builds that part with cargo, which the seal
  // must then let it find.
  const rustPart = installed('cargo') && sources(dir, (n) => n === 'Cargo.toml', 5).length > 0;
  const tools = [...(pm === 'npm' || borrowed ? ['node'] : ['node', pm]), ...(rustPart ? ['cargo'] : [])];
  const base = { stack: 'node' as const, pageFolders: [], tools, hint: null };
  if (tab && fitsTab(dir, pkg, deps)) return { ...base, tools: ['node'], kind: 'tab', why: 'A small front-end project (Vite). It runs in the browser tab: its files are prepared as the browser asks for them, nothing is installed into it, and the packages it uses come from one store shared by every repository.', install: null, start: TAB_START };

  const body = (s: string): string => scripts[s] ?? '';
  // A project whose way of starting launches Tauri is a desktop app with a window of its own (cc-switch).
  const first = ['start', 'dev', 'serve', 'preview'].find((s) => scripts[s]);
  if (first && /(^|[\s&|;/])tauri(\s|$)/.test(body(first))) return { cannot: 'It is a desktop app that opens its own window (Tauri), not a page or a tool you type to. It needs to be installed on your own machine.' };
  // An Electron desktop app is run the way GitTube runs it: its own main code under GitTube's desktop-web, which
  // stands in for Electron, and its windows as a page (genoffice: its page alone stopped on `window.desktop`,
  // which Electron's part supplies). It is built first: its main script and its pages are build output.
  const electron = desktopWeb() ? electronAppDir(dir, pkg) : null;
  if (electron !== null && /^[\w./-]+$/.test(electron)) {
    const build = scripts['build:all'] ? 'build:all' : scripts.build ? 'build' : null;
    const own = electron !== '.' ? (JSON.parse(read(join(dir, electron), 'package.json') ?? '{}') as Pkg).scripts?.build : undefined;
    const built = build ? ` && ${run(build)}` : own ? ` && (cd ${electron} && ${run('build')})` : '';
    return { ...base, kind: 'server', why: "A desktop app built on Electron. Its windows are shown as a page: its own main code runs under GitTube's desktop-web, which stands in for Electron.", install: `${install}${built}`, start: `node "$COOLIMAC_DESKTOP_WEB" --app ${electron}` };
  }
  const uses = (name: string, s: string): boolean => new RegExp(`(^|[\\s&|;/])${name}(\\s|$)`).test(body(s)) || name in deps;
  const flags = (s: string): string | null => {
    // Only a script that itself runs Vite takes Vite's options: a project can list Vite and still start with a
    // server of its own (uptime-kuma), which would refuse them.
    if (new RegExp('(^|[\\s&|;/])vite(\\s|$)').test(body(s)) && !/\bvite\s+build\b/.test(body(s)) && !('next' in deps)) return '--host $HOST --port $PORT';
    if (/(^|[\s&|;/])next(\s|$)/.test(body(s))) return '-H $HOST -p $PORT';
    if (/(^|[\s&|;/])astro(\s|$)/.test(body(s))) return '--host $HOST --port $PORT';
    if (/(^|[\s&|;/])(nuxt|nuxi)(\s|$)/.test(body(s))) return '--host $HOST --port $PORT';
    if (/\bng\s+serve\b/.test(body(s))) return '--host $HOST --port $PORT';
    if (/(^|[\s&|;/])webpack-dev-server(\s|$)|\bwebpack\s+serve\b/.test(body(s))) return '--host $HOST --port $PORT';
    return null; // most servers read $PORT themselves
  };
  const server = (s: string, why: string, build: boolean): RunPlan => {
    const f = flags(s);
    return { ...base, kind: 'server', why, install: build && scripts.build ? `${install} && ${run('build')}` : install, start: f ? runWith(s, f) : run(s) };
  };

  if (scripts.start) return server('start', `A Node project. It is started with its own "start" script, using ${pm}.`, !/\bbuild\b/.test(`${scripts.prestart ?? ''} ${scripts.postinstall ?? ''} ${scripts.prepare ?? ''}`));
  if (scripts.dev) return server('dev', `A Node project with no "start" script. It is started with its "dev" script, using ${pm}.`, false);
  if (scripts.serve) return server('serve', `A Node project. It is started with its "serve" script, using ${pm}.`, false);
  if (scripts.preview && scripts.build) return server('preview', `A Node project. It is built, then started with its "preview" script, using ${pm}.`, true);
  if (scripts.build) return { ...base, kind: 'page', why: `A Node project that builds a web page. It is built with ${pm}, and the page it builds is shown.`, install: `${install} && ${run('build')}`, start: null, pageFolders: PAGE_OUTPUT };
  if (pkg.bin) {
    const name = typeof pkg.bin === 'string' ? (pkg.name ?? 'tool').split('/').pop()! : Object.keys(pkg.bin)[0] ?? 'tool';
    const file = typeof pkg.bin === 'string' ? pkg.bin : Object.values(pkg.bin)[0] ?? '';
    return { ...base, kind: 'tool', why: 'A Node command-line tool. It is installed, and you type to it in its terminal.', install, start: null, hint: `node ${file} --help   (the tool is "${name}")` };
  }
  const entry = pkg.main && isFile(dir, pkg.main) ? pkg.main : firstOf(dir, ['server.js', 'index.js', 'app.js', 'main.js']);
  if (entry) return { ...base, kind: 'server', why: `A Node project with no scripts. It is started by running ${entry}.`, install, start: `node ${entry}` };
  if (isFile(dir, 'index.html')) return null; // a page that only happens to carry a package.json
  return { ...base, kind: 'tool', why: 'A Node project with nothing to start. It is installed, and you can look around in its terminal.', install, start: null, hint: 'ls' };
}

// ---------- Python

/**
 * The Python a project should run on: the one it names, else 3.12, which older pinned packages still support
 * (the newest Python often breaks them). Used when `uv` is on this Mac, which fetches that Python once.
 */
function pythonFor(dir: string): string {
  const said = /^\s*(\d+\.\d+)/.exec(read(dir, '.python-version') ?? '')?.[1] ?? /python-(\d+\.\d+)/.exec(read(dir, 'runtime.txt') ?? '')?.[1];
  if (said) return said;
  const upper = /requires-python\s*=\s*["'][^"']*<(=?)\s*3\.(\d+)/.exec(read(dir, 'pyproject.toml') ?? '');
  return upper ? `3.${Number(upper[2]) - (upper[1] ? 0 : 1)}` : '3.12';
}

function detectPython(dir: string, installed: (tool: string) => boolean): RunPlan | null {
  const pyproject = read(dir, 'pyproject.toml');
  const requirements = read(dir, 'requirements.txt');
  const scriptFile = firstOf(dir, ['manage.py', 'app.py', 'main.py', 'server.py', 'run.py']);
  if (pyproject === null && requirements === null && !isFile(dir, 'setup.py') && !scriptFile) return null;
  const uv = installed('uv');
  const tools = uv ? ['python3', 'uv'] : ['python3'];
  const venv = uv ? `uv venv -q --python ${pythonFor(dir)} .venv` : 'python3 -m venv .venv';
  const pip = uv ? 'uv pip install -q --python .venv/bin/python' : '.venv/bin/python -m pip install -q';
  const steps = [venv];
  if (requirements !== null) steps.push(`${pip} -r requirements.txt`);
  if (pyproject !== null || isFile(dir, 'setup.py')) steps.push(`${pip} -e . || ${pip} .`);
  const install = steps.join(' && ');
  const py = '.venv/bin/python';
  const wants = `${pyproject ?? ''}\n${requirements ?? ''}`.toLowerCase();
  const base = { stack: 'python' as const, install, pageFolders: [], tools, hint: null };
  const server = (start: string, why: string): RunPlan => ({ ...base, kind: 'server', why, start });
  const module = (f: string): string => f.replace(/\.py$/, '');
  const source = (f: string): string => read(dir, f) ?? '';
  const candidates = ['main.py', 'app.py', 'server.py', 'api.py', 'run.py', 'wsgi.py', 'asgi.py'].filter((f) => isFile(dir, f));

  if (isFile(dir, 'manage.py')) return server(`${py} manage.py runserver $HOST:$PORT`, 'A Django project. It is started with its manage.py.');
  if (/\bstreamlit\b/.test(wants)) {
    const f = firstOf(dir, ['streamlit_app.py', 'app.py', 'main.py']);
    if (f) return server(`.venv/bin/streamlit run ${f} --server.address $HOST --server.port $PORT --server.headless true`, 'A Streamlit app.');
  }
  if (/\bgradio\b/.test(wants)) {
    const f = firstOf(dir, ['app.py', 'main.py', 'demo.py']);
    if (f) return server(`GRADIO_SERVER_NAME=$HOST GRADIO_SERVER_PORT=$PORT ${py} ${f}`, 'A Gradio app.');
  }
  const asgi = candidates.find((f) => /\b(\w+)\s*=\s*(FastAPI|Starlette|Litestar|Quart)\s*\(/.test(source(f)));
  if (asgi) {
    const name = /\b(\w+)\s*=\s*(?:FastAPI|Starlette|Litestar|Quart)\s*\(/.exec(source(asgi))![1]!;
    return server(`${py} -m uvicorn ${module(asgi)}:${name} --host $HOST --port $PORT`, `A Python web app (${asgi}). It is started with uvicorn.`);
  }
  const flask = candidates.find((f) => /\b(\w+)\s*=\s*Flask\s*\(/.test(source(f)));
  if (flask) return server(`${py} -m flask --app ${module(flask)} run --host $HOST --port $PORT`, `A Flask app (${flask}).`);
  const console = /\[project\.scripts\]\s*\n\s*([A-Za-z0-9_.-]+)\s*=/.exec(pyproject ?? '')?.[1];
  if (console) return { ...base, kind: 'tool', why: 'A Python command-line tool. It is installed, and you type to it in its terminal.', start: null, hint: `.venv/bin/${console} --help` };
  const serves = candidates.find((f) => /\b(http\.server|HTTPServer|socketserver|aiohttp|tornado|bottle|\.run\s*\(\s*host|uvicorn\.run|serve_forever)\b/.test(source(f)));
  if (serves) return server(`${py} ${serves}`, `A Python program that serves a page (${serves}).`);
  const script = candidates[0] ?? scriptFile;
  if (script) return { ...base, kind: 'tool', why: `A Python program (${script}). It is installed, and you run it in its terminal.`, start: null, hint: `.venv/bin/python ${script}` };
  return { ...base, kind: 'tool', why: 'A Python package. It is installed, and you can use it in its terminal.', start: null, hint: '.venv/bin/python' };
}

// ---------- Go and Rust

/** Source files named by `match`, down to `depth` folders, outside dependencies and build output. */
function sources(dir: string, match: (name: string) => boolean, depth: number, limit = 400): string[] {
  const skip = new Set(['node_modules', 'vendor', 'target', 'dist', 'build', 'testdata', '.git']);
  const found: string[] = [];
  const walk = (d: string, left: number): void => {
    let entries: import('node:fs').Dirent[];
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (found.length >= limit) return;
      if (e.isFile() && match(e.name)) found.push(join(d, e.name));
      else if (e.isDirectory() && left > 0 && !skip.has(e.name) && !e.name.startsWith('.')) walk(join(d, e.name), left - 1);
    }
  };
  walk(dir, depth);
  return found;
}
const anySource = (files: string[], pattern: RegExp): boolean => files.some((f) => { try { return pattern.test(readFileSync(f, 'utf8')); } catch { return false; } });

function detectGo(dir: string, installed: (tool: string) => boolean = () => false): RunPlan | null {
  if (!isFile(dir, 'go.mod')) return null;
  // The program is at the top, or under cmd/<name> (the usual place when the top is a library).
  let pkg = '.';
  if (!sources(dir, (n) => n.endsWith('.go') && !n.endsWith('_test.go'), 0).some((f) => /^\s*package\s+main\b/m.test(read(dir, f.slice(dir.length + 1)) ?? ''))) {
    const cmds = (() => { try { return readdirSync(join(dir, 'cmd'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch { return []; } })();
    if (!cmds.length) return { stack: 'go', kind: 'tool', why: 'A Go library with no program of its own. Its code is fetched, and you can look around in its terminal.', install: 'go mod download', start: null, pageFolders: [], tools: ['go'], hint: 'go test ./...' };
    // With several programs, the one named after the module itself is the main one (podinfo, beside its podcli).
    const named = /^module\s+\S*?([^/\s]+)\s*$/m.exec(read(dir, 'go.mod') ?? '')?.[1];
    pkg = `./cmd/${named && cmds.includes(named) ? named : cmds[0]}`;
  }
  // Web files a Go program embeds (`//go:embed dist`) that are not in the repository have to be built first, by the
  // front-end project they belong to (frp, new-api).
  const builds: string[] = [];
  const webTools: string[] = [];
  for (const f of sources(dir, (n) => n.endsWith('.go') && !n.endsWith('_test.go'), 4)) {
    for (const m of (read(dir, f.slice(dir.length + 1)) ?? '').matchAll(/^\/\/go:embed\s+(.+)$/gm)) for (const token of m[1]!.trim().split(/\s+/)) {
      const wanted = token.replace(/^all:/, '').replace(/["`]/g, '').split(/[*?[]/)[0]!.replace(/\/+$/, '');
      if (!wanted || wanted.includes('..')) continue;
      const target = join(f, '..', wanted);
      if (existsSync(target)) continue;
      for (let d = join(target, '..'); d.startsWith(dir); d = join(d, '..')) {
        if (isFile(d, 'package.json') && /"build"\s*:/.test(read(d, 'package.json') ?? '')) {
          const rel = d === dir ? '.' : d.slice(dir.length + 1);
          // The front-end part is set up with the package tool its own lock file names, when this Mac has it.
          const tool = (isFile(d, 'bun.lock') || isFile(d, 'bun.lockb')) && installed('bun') ? 'bun' : isFile(d, 'pnpm-lock.yaml') && installed('pnpm') ? 'pnpm' : isFile(d, 'yarn.lock') && installed('yarn') ? 'yarn' : 'npm';
          if (tool !== 'npm' && !webTools.includes(tool)) webTools.push(tool);
          // A front-end made from the usual Vue starter runs a type-check before building; when that check fails with
          // newer tools, its plain build (`build-only`) is used.
          const plain = /"build-only"\s*:/.test(read(d, 'package.json') ?? '') ? ` || ${tool} run build-only` : '';
          const step = tool === 'npm' ? `(cd ${rel} && (${NPM_INSTALL}) && (npm run build${plain}))` : `(cd ${rel} && ${tool} install && (${tool} run build${plain}))`;
          if (/^[\w./-]+$/.test(rel) && !builds.includes(step)) builds.push(step);
          break;
        }
        if (d === dir) break;
      }
    }
  }
  const install = [...builds, `go build -o .coolimac-app ${pkg}`].join(' && ');
  const web = anySource(sources(dir, (n) => n.endsWith('.go') && !n.endsWith('_test.go'), 4), /\b(ListenAndServe(TLS)?|http\.Serve(TLS)?)\s*\(|gin\.(Default|New)\s*\(|echo\.New\s*\(|fiber\.New\s*\(|chi\.NewRouter\s*\(|mux\.NewRouter\s*\(/);
  const base = { stack: 'go' as const, install, pageFolders: [], tools: builds.length ? ['go', 'node', ...webTools] : ['go'] };
  if (web) return { ...base, kind: 'server', why: 'A Go program that serves a page. It is built, then started.', start: './.coolimac-app', hint: null };
  return { ...base, kind: 'tool', why: 'A Go command-line tool. It is built, and you type to it in its terminal.', start: null, hint: './.coolimac-app --help' };
}

/**
 * Trunk (the tool that builds a Rust app for the browser), fetched once into Coolimac's shared tools folder from its
 * own releases. One version is named, because the helpers below have to match what that version asks for.
 */
export const TRUNK_GET = '{ [ -x "$COOLIMAC_TOOLS_STORE/bin/trunk" ] || { mkdir -p "$COOLIMAC_TOOLS_STORE/bin" && curl -fsSL "https://github.com/trunk-rs/trunk/releases/download/v0.22.2/trunk-$(uname -m | sed s/arm64/aarch64/)-apple-darwin.tar.gz" | tar -xz -C "$COOLIMAC_TOOLS_STORE/bin"; }; }';

/**
 * Trunk downloads its two helpers itself, which fails inside the seal (seen on storytold/gridcraft: "error sending
 * request", then "bad certificate format"). So they are fetched here the way Trunk is, and put on the PATH, where
 * Trunk takes them: `wasm-bindgen` at the version the project's Cargo.lock names, and `wasm-opt` (binaryen) at the
 * version Trunk 0.22.2 asks for.
 */
export const BINDGEN_GET = 'V=$(awk \'/^name = "wasm-bindgen"$/{getline; gsub(/[^0-9.]/,""); print; exit}\' Cargo.lock 2>/dev/null); A=$(uname -m | sed s/arm64/aarch64/); if [ -n "$V" ]; then B="$COOLIMAC_TOOLS_STORE/wasm-bindgen-$V"; [ -x "$B/wasm-bindgen" ] || { mkdir -p "$B" && curl -fsSL "https://github.com/rustwasm/wasm-bindgen/releases/download/$V/wasm-bindgen-$V-$A-apple-darwin.tar.gz" | tar -xz -C "$B" --strip-components 1; }; export PATH="$B:$PATH"; fi; O="$COOLIMAC_TOOLS_STORE/binaryen-131"; [ -x "$O/bin/wasm-opt" ] || { mkdir -p "$O" && curl -fsSL "https://github.com/WebAssembly/binaryen/releases/download/version_131/binaryen-version_131-$(uname -m)-macos.tar.gz" | tar -xz -C "$O" --strip-components 1; }; export PATH="$O/bin:$PATH"';

/**
 * GitTube's desktop-web (the owner's bit-tube project, apps/desktop-web): it builds an eframe desktop app so that
 * its window is served as a page. Coolimac uses it as it is when it is on this Mac. COOLIMAC_DESKTOP_WEB names
 * another place for it; set to nothing, it is not used.
 */
export function desktopWeb(): string | null {
  const p = process.env.COOLIMAC_DESKTOP_WEB ?? join(homedir(), 'Projects', 'bit-tube', 'apps', 'desktop-web', 'src', 'main.ts');
  return p && existsSync(p) ? p : null;
}

/**
 * A project may pin one exact Rust (rust-toolchain.toml) that this Mac does not have, while its own Cargo.toml says
 * an older Rust is enough (`rust-version`). Then this Mac's Rust is used for it: the project says itself that this is
 * safe (storytold/photocraft pins 1.100.0, its sources need 1.95; this Mac has 1.99). Checked when the command runs,
 * by whether that Rust's folder is there with every target the pin lists (rustup itself lists a folder's own
 * pin as if it were installed). Without a `rust-version`, the pin is kept and the reason is said as before.
 */
export const RUST_PIN = 'P=$(find . -maxdepth 4 -name node_modules -prune -o \\( -name rust-toolchain.toml -o -name rust-toolchain \\) -print 2>/dev/null | head -1); T=$( [ -n "$P" ] && { sed -n \'s/^ *channel *= *"\\([^"]*\\)".*/\\1/p\' "$P" 2>/dev/null; [ "${P##*.}" = toml ] || head -1 "$P"; } | head -1); D="${RUSTUP_HOME:-$HOME/.rustup}/toolchains/$T-$(uname -m | sed s/arm64/aarch64/)-apple-darwin"; H=1; [ -d "$D" ] || H=; for G in $( [ -n "$P" ] && sed -n \'s/^ *targets *= *\\[\\(.*\\)\\].*/\\1/p\' "$P" 2>/dev/null | tr -d \'" \' | tr \',\' \' \'); do [ -d "$D/lib/rustlib/$G" ] || H=; done; S=$(rustc +stable --version 2>/dev/null | awk \'{print $2}\'); O=$(printf \'%s\\n%s\\n\' "$T" "$S" | sort -V | head -1); if [ -n "$T" ] && [ -z "$H" ] && [ -n "$S" ] && { [ "$O" = "$T" ] || [ "${RUST_OLDER_OK:-}" = 1 ]; }; then export RUSTUP_TOOLCHAIN=stable; echo "[it asks for Rust $T, which this Mac does not have; this Mac\'s Rust $S is used: Rust builds code written for an older Rust, and a newer pin is used only where the project says an older Rust is enough]"; fi';
function withRustPin(dir: string, plan: RunPlan | NoPlan | null): RunPlan | NoPlan | null {
  if (!plan || 'cannot' in plan || !(plan.stack === 'rust' || plan.tools.includes('cargo'))) return plan;
  if (!sources(dir, (n) => n === 'rust-toolchain.toml' || n === 'rust-toolchain', 4).length) return plan;
  // A project that says which older Rust is enough may also be built when its pin is newer than this Mac's.
  const ok = /^\s*rust-version\s*=/m.test(read(dir, 'Cargo.toml') ?? '') ? 'RUST_OLDER_OK=1; ' : '';
  return { ...plan, install: plan.install ? `${ok}${RUST_PIN}; ${plan.install}` : null, start: plan.start && plan.kind !== 'page' ? `${ok}${RUST_PIN}; ${plan.start}` : plan.start };
}

function detectRust(dir: string): RunPlan | NoPlan | null {
  const cargo = read(dir, 'Cargo.toml');
  if (cargo === null) return null;
  const tomls = sources(dir, (n) => n === 'Cargo.toml', 3);
  const deps = (name: string): boolean => anySource(tomls, new RegExp(`^\\s*(\\[(?:[^\\]]*\\.)?dependencies\\.${name}\\]|${name}\\s*(=|\\.workspace|\\.version))`, 'm'));
  const WEB = ['actix-web', 'axum', 'rocket', 'warp', 'poem', 'salvo', 'tide', 'tiny_http', 'hyper', 'rouille'];
  const WINDOW = ['eframe', 'winit', 'iced', 'tauri', 'bevy', 'slint', 'gtk4', 'gtk', 'macroquad', 'ggez', 'sdl2'];
  // A Rust app with a browser build made by Trunk (a folder with a Trunk.toml, or an index.html that says
  // `data-trunk`) is built to WebAssembly and shown as a page: nothing of it runs on the Mac once it is built
  // (gridcraft and the other storytold apps, which are desktop apps with a web build beside them).
  const trunkAt = sources(dir, (n) => n === 'Trunk.toml' || n === 'index.html', 3)
    .filter((f) => f.endsWith('Trunk.toml') || /data-trunk/.test(read(join(f, '..'), 'index.html') ?? ''))
    .map((f) => join(f, '..')).filter((d) => isFile(d, 'index.html'))
    .sort((a, b) => a.split('/').length - b.split('/').length)[0];
  if (trunkAt) {
    const rel = trunkAt === dir ? '.' : trunkAt.slice(dir.length + 1);
    const dist = /^\s*dist\s*=\s*["']([^"']+)["']/m.exec(read(trunkAt, 'Trunk.toml') ?? '')?.[1] ?? 'dist';
    // Where the built page lands, from the project's folder (`../../dist/web` from `apps/web` is `dist/web`).
    const parts: string[] = [];
    for (const p of `${rel}/${dist}`.split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
    if (/^[\w./-]+$/.test(rel) && /^[\w./-]+$/.test(dist) && !dist.startsWith('/')) {
      return { stack: 'rust', kind: 'page', why: 'A Rust app with a browser build (Trunk). It is built to WebAssembly once, and then runs in the browser tab; nothing of it runs on this Mac after that.', install: `${TRUNK_GET} && ${BINDGEN_GET}; (cd ${rel} && "$COOLIMAC_TOOLS_STORE/bin/trunk" build --release)`, start: null, pageFolders: [parts.join('/')], tools: ['cargo'], hint: null };
    }
  }
  const window = WINDOW.find(deps);
  // An eframe app is not turned away when GitTube's desktop-web is here: it is built with it and its window is shown
  // as a page (the storytold repositories, which GitTube already runs this way).
  if (window === 'eframe' && desktopWeb()) {
    const uses = /^\s*\[(?:[^\]]*\.)?dependencies\.eframe\]|^\s*eframe\s*(?:=|\.workspace\b|\.version\b|\.path\b)/m;
    const crate = tomls.map((f) => ({ folder: join(f, '..'), toml: read(join(f, '..'), 'Cargo.toml') ?? '' }))
      .filter(({ folder, toml }) => /^\s*\[package\]/m.test(toml) && uses.test(toml) && (/^\s*\[\[bin\]\]/m.test(toml) || isFile(join(folder, 'src'), 'main.rs')))
      .sort((a, b) => a.folder.split('/').length - b.folder.split('/').length)[0];
    const rel = crate ? (crate.folder === dir ? '.' : crate.folder.slice(dir.length + 1)) : null;
    if (rel !== null && /^[\w./-]+$/.test(rel)) {
      const app = `node "$COOLIMAC_DESKTOP_WEB" --eframe ${rel}`;
      return { stack: 'rust', kind: 'server', why: "A desktop app built on eframe. Its window is shown as a page: it is built with GitTube's desktop-web, which stands in for the window.", install: `${app} --build`, start: app, pageFolders: [], tools: ['cargo', 'node'], hint: null };
    }
  }
  if (window) return { cannot: `It is a desktop app that opens its own window (${window}), not a page or a tool you type to. It needs to be installed on your own machine.` };
  const base = { stack: 'rust' as const, install: 'cargo build --release', pageFolders: [], tools: ['cargo'] };
  if (WEB.some(deps)) return { ...base, kind: 'server', why: 'A Rust program that serves a page. It is built, then started.', start: 'cargo run --release', hint: null };
  return { ...base, kind: 'tool', why: 'A Rust command-line tool. It is built, and you type to it in its terminal.', start: null, hint: 'cargo run --release -- --help' };
}

// ---------- the choice

/**
 * Chooses how to run the project in `dir`. `installed` says whether a program is on this Mac; a plan never names
 * a program that is not there without saying so in its reason.
 */
/** What a repository says about running itself in a `gittube.json` (GitTube's own file): its commands win over what is worked out. */
function manifest(dir: string): { install?: string; start?: string } | null {
  for (const f of ['gittube.json', '.gittube.json']) {
    try {
      const m = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, unknown>;
      return { ...(typeof m.install === 'string' ? { install: m.install } : {}), ...(typeof m.start === 'string' ? { start: m.start } : {}) };
    } catch { /* no such file, or not JSON */ }
  }
  return null;
}

/** `tab` false asks for the way that runs on the Mac even when the browser tab would do. */
export function detect(dir: string, installed: (tool: string) => boolean, tab = true): RunPlan | NoPlan {
  const said = manifest(dir);
  if (said?.start) {
    const worked = detectBy(dir, installed, false);
    const like = 'cannot' in worked ? { stack: 'node' as const, tools: [] as string[] } : worked;
    return { stack: like.stack, kind: 'server', why: 'It says how to run itself, in its gittube.json.', install: said.install ?? ('cannot' in worked ? null : worked.install), start: said.start, pageFolders: [], tools: like.tools, hint: null };
  }
  return detectBy(dir, installed, tab);
}

function detectBy(dir: string, installed: (tool: string) => boolean, tab: boolean): RunPlan | NoPlan {
  // A PHP or Ruby on Rails app carries a package.json for its page assets, but is not a Node project: it needs its
  // own language's packages and a database server. Coolimac runs neither, so it says so instead of failing oddly
  // (bagisto, monica, BookStack, firefly-iii; mastodon, forem, huginn).
  if (isFile(dir, 'artisan') || (isFile(dir, 'composer.json') && isFile(join(dir, 'public'), 'index.php'))) return { cannot: 'It is a PHP app (Laravel or the like). It needs PHP, its PHP packages and a database server; Coolimac sets up none of those, so it cannot run it.' };
  if (isFile(dir, 'Gemfile') && (isFile(dir, 'config.ru') || isFile(join(dir, 'bin'), 'rails') || isFile(join(dir, 'config'), 'application.rb'))) return { cannot: 'It is a Ruby on Rails app. It needs its Ruby packages and a database server; Coolimac sets up neither, so it cannot run it.' };
  const need = (plan: RunPlan | NoPlan | null): RunPlan | NoPlan | null => {
    if (!plan || 'cannot' in plan) return plan;
    const missing = plan.tools.find((t) => !installed(t));
    return missing ? { cannot: `It needs ${missing === 'cargo' ? 'Rust' : missing === 'python3' ? 'Python' : missing === 'go' ? 'Go' : missing === 'node' ? 'Node' : missing}, which is not installed on this Mac.` } : plan;
  };
  const found = need(withRustPin(dir, withOlderNode(dir, detectNode(dir, installed, tab)))) ?? need(detectPython(dir, installed)) ?? need(detectGo(dir, installed)) ?? need(withRustPin(dir, detectRust(dir)));
  if (found) return found;
  if (isFile(dir, 'index.html')) return { stack: 'page', kind: 'page', why: 'A plain web page (index.html). Its files are shown as they are.', install: null, start: null, pageFolders: [''], tools: [], hint: null };
  const sub = ['public', 'docs', 'site', 'www', 'dist'].find((d) => isFile(join(dir, d), 'index.html'));
  if (sub) return { stack: 'page', kind: 'page', why: `A plain web page, in its ${sub} folder. Its files are shown as they are.`, install: null, start: null, pageFolders: [sub], tools: [], hint: null };
  if (isFile(dir, 'Dockerfile') || COMPOSE.some((f) => isFile(dir, f))) return { cannot: 'It only says how to run in Docker, which needs a Linux machine. This app does not use one.' };
  return { cannot: 'There is no web page or project file at the top of this repository, so there is no known way to run it. It may need to be installed on your own machine.' };
}
