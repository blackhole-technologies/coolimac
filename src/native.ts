// Running a repo directly on this Mac, with no machine under it.
// A plain web page is served as its files. Anything else is a Mac program started inside macOS's own sandbox
// (`sandbox-exec`): see `sealProfile` for what the seal refuses. Nothing here uses Docker, a virtual machine or
// Apple's `container`. How to run a given repository is decided in detect.ts.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer, type Server as HttpServer } from 'node:http';
import { connect, createServer as createNetServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, appendFileSync, renameSync, readdirSync, closeSync, constants, fstatSync, lstatSync, openSync, readSync, unlinkSync, writeSync, mkdtempSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { ctx } from './context.ts';
import { closeEgress, proxyEnv, startEgress } from './egress.ts';
import { guardLimits, limitsPrefix, NICENESS } from './limits.ts';
import { bridgeEnv, bridgeFor, closeBridge } from './bridge/index.ts';

/** The folders of repositories the person has let use their Claude (tryrepo.ts sets this from the trial's record). Kept here, never in the repository's own folder, so a repository cannot grant it to itself. */
const usesClaude = new Set<string>();
export function allowClaude(dir: string, on: boolean): void { let real: string; try { real = realpathSync(dir); } catch { return; } if (on) usesClaude.add(real); else { usesClaude.delete(real); closeBridge(real); } }
import { desktopWeb, storeFetch, type RunPlan } from './detect.ts';

function root(): string { return join(ctx().dataDir, 'native'); }
export function nativeDir(uuid: string): string {
  if (!/^[a-z0-9]{8,40}$/.test(uuid)) throw new Error('bad trial id');
  return join(root(), uuid);
}

/** Where GitHub answers questions and hands out downloads. The proof scripts point these at a stand-in on this Mac; nothing else changes them. */
export const githubApi = (): string => process.env.COOLIMAC_GITHUB_API ?? 'https://api.github.com';
export const githubDownloads = (): string => process.env.COOLIMAC_GITHUB_DOWNLOADS ?? 'https://codeload.github.com';

/** Downloads the repository's files at one branch into `<dir>/src`. Nothing in them is run. */
/**
 * A download has no git history, and some builds ask git for it (deepseek-harness: `git rev-parse HEAD`). The
 * folder is given one commit of its own that names the version. git is run with none of the owner's git settings
 * (no hooks, no signing) and runs nothing of the repository's. Where the repository brings a .git of its own, or
 * git fails, it is left as it is.
 */
function gitHistory(src: string, name: string, version: string | null): void {
  if (existsSync(join(src, '.git'))) return;
  const env = { PATH: '/usr/bin:/bin', HOME: src, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Coolimac', GIT_AUTHOR_EMAIL: 'coolimac@localhost', GIT_COMMITTER_NAME: 'Coolimac', GIT_COMMITTER_EMAIL: 'coolimac@localhost' };
  const git = (...args: string[]): boolean => spawnSync('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd: src, env, stdio: 'ignore', timeout: 120_000 }).status === 0;
  if (!git('init', '-q', '-b', 'main') || !git('commit', '-q', '--allow-empty', '-m', `${name} ${version ?? '(version not known)'}, as downloaded by Coolimac`)) rmSync(join(src, '.git'), { recursive: true, force: true });
}

/**
 * Downloads a repository into `<dir>/src` and says which version it got: the commit GitHub wrote into the archive
 * itself, so no further question has to be put to GitHub. `ref` is a branch, or a version (a 40-character commit)
 * to get exactly that one again.
 */
export async function download(owner: string, repo: string, ref: string, dir: string): Promise<string | null> {
  const src = join(dir, 'src');
  mkdirSync(src, { recursive: true, mode: 0o700 });
  const exact = /^[0-9a-f]{40}$/.test(ref);
  // A large repository takes minutes to arrive (storytold/artcraft-services is 778 MB): the download is stopped only
  // when nothing has arrived for a minute, not after a fixed time.
  const stalled = new AbortController();
  let timer = setTimeout(() => stalled.abort(new Error('The download stopped: nothing arrived from GitHub for a minute.')), 60_000);
  const alive = (): void => { clearTimeout(timer); timer = setTimeout(() => stalled.abort(new Error('The download stopped: nothing arrived from GitHub for a minute.')), 60_000); };
  const res = await fetch(`${githubDownloads()}/${owner}/${repo}/tar.gz/${exact ? ref : `refs/heads/${encodeURIComponent(ref)}`}`, { signal: stalled.signal });
  if (!res.ok || !res.body) { clearTimeout(timer); throw new Error(`GitHub answered ${res.status} for the download.`); }
  const archive = join(dir, 'download.tar.gz');
  try {
    await new Promise<void>((done, fail) => {
      const out = createWriteStream(archive); out.on('error', fail); out.on('finish', () => done());
      Readable.fromWeb(res.body as never).on('data', alive).on('error', fail).pipe(out);
    });
  } finally { clearTimeout(timer); }
  try {
    await new Promise<void>((done, fail) => {
      // bsdtar refuses absolute paths and `..` unless told otherwise.
      const tar = spawn('/usr/bin/tar', ['-xzf', archive, '-C', src, '--strip-components', '1'], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      tar.stderr.on('data', (b: Buffer) => { err += b.toString(); });
      tar.on('error', fail);
      tar.on('close', (code) => code === 0 ? done() : fail(new Error(`The download could not be unpacked: ${err.trim().split('\n').pop() ?? code}`)));
    });
    // The archive's first block carries `comment=<commit>`.
    const head = spawnSync('/bin/sh', ['-c', 'gunzip -c "$0" 2>/dev/null | head -c 4096', archive], { encoding: 'latin1' }).stdout;
    const version = exact ? ref : /comment=([0-9a-f]{40})/.exec(head)?.[1] ?? null;
    gitHistory(src, `${owner}/${repo}`, version);
    return version;
  } finally { rmSync(archive, { force: true }); }
}

// ---------- a plain web page

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webm': 'video/webm', '.map': 'application/json', '.xml': 'application/xml', '.pdf': 'application/pdf' };

/** Serves the files under `folder` on a port of this Mac's choosing, on 127.0.0.1 only. A link that points outside the folder is not followed. */
export function servePage(folder: string): Promise<{ server: HttpServer; port: number }> {
  const base = realpathSync(folder);
  const server = createServer((req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
      let file = resolve(base, '.' + path);
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
      const real = existsSync(file) ? realpathSync(file) : '';
      if (!real || (real !== base && !real.startsWith(base + sep)) || !statSync(real).isFile()) { res.writeHead(404).end('Not found'); return; }
      res.writeHead(200, { 'content-type': TYPES[extname(real).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      createReadStream(real).pipe(res);
    } catch { res.writeHead(400).end('Bad request'); }
  });
  return new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => done({ server, port: (server.address() as { port: number }).port })); });
}

// ---------- the programs on this Mac a repository may need

const SEARCH = (): string[] => [dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.cargo/bin'), join(homedir(), '.bun/bin'), join(homedir(), '.deno/bin'), join(homedir(), '.local/bin'), '/usr/bin', '/bin'];

/** Where a program is on this Mac, or null. */
export function toolPath(name: string): string | null {
  if (!/^[a-z0-9._-]+$/i.test(name)) return null;
  for (const d of SEARCH()) { const p = join(d, name); try { if (statSync(p).isFile()) return p; } catch { /* next */ } }
  return null;
}
export const installed = (name: string): boolean => toolPath(name) !== null;

/** The folders under the home folder a sealed program must be able to read to run these programs. Never the whole of a tool's home: `~/.cargo` holds a login token. */
export function toolFolders(tools: string[]): string[] {
  const out = new Set<string>();
  for (const t of new Set(['node', ...tools])) {
    const p = toolPath(t);
    if (!p) continue;
    const real = realpathSync(p);
    if (real.startsWith(homedir() + sep)) out.add(t === 'node' ? dirname(dirname(real)) : dirname(real));
    if (p !== real && dirname(p).startsWith(homedir() + sep)) out.add(dirname(p));
    if (t === 'cargo' && existsSync(join(homedir(), '.rustup'))) out.add(realpathSync(join(homedir(), '.rustup')));
  }
  return [...out].sort();
}

// ---------- the seal

/**
 * The seal, as a macOS sandbox profile. What a sealed program cannot do:
 * - read anything under /Users or /Volumes, or other programs' temporary files, except its own folder and the
 *   programs it needs (`readable`);
 * - write anywhere except its own folder;
 * - talk to the Mac's own services (the clipboard, launching other apps, the screen, the keychain, settings,
 *   background jobs): every such request is refused except the few a program needs to run at all;
 * - see or signal other programs;
 * - make any outgoing connection except to the app's proxy (egress.ts), which passes only public internet addresses,
 *   and to socket files under its own folders (a program talking to a helper it started; found 29 November 2026:
 *   Next.js's Turbopack could not reach its own helper, so artcraft-services failed). Network connections to this
 *   Mac's own addresses stay refused, so the person's other services cannot be reached.
 * - touch the files the app itself keeps in the trial's folder and later reads, writes or runs outside the seal:
 *   its output log, the seal's own rule file, the hook files, and the `src` folder as a whole (a program may
 *   change what is in `src`, but not replace `src` with a link to somewhere else). Shown by test on 28 November:
 *   before this rule a sealed program could put a link where its log was and have the app write its output into
 *   any file of the owner's, and could overwrite the rule file its next start was sealed by.
 * What the seal cannot do: stop a program from listening on every network address (tested: no sandbox rule
 * does). Node and Python programs are made to listen on this Mac only by `loopbackHooks`; for any other program
 * `listening` reports when it listens more widely, and the trial says so.
 * It refuses by default (since 28 November 2026; before, it allowed by default and refused a list): only the kinds
 * of thing a program needs to run are allowed at all (reading and writing files, starting programs, signals,
 * reading system values, sockets, shared memory, terminals, looking up the Mac's services, reading preferences),
 * and the rules below then narrow each of them. Everything else (opening hardware drivers, changing system values,
 * registering services, and whatever macOS adds later) is refused without being named.
 * Later rules win over earlier ones.
 */
/**
 * Where pnpm 12 keeps the locks it takes on its package store: a folder of its own choosing under /private/tmp,
 * whatever its store and TMPDIR are set to (found 29 November 2026: openclaw and reactive-resume, whose pnpm hands
 * over to pnpm 12, stopped with "Failed to open the store operation lock"). Lock files only; every repository shares
 * it, so the most one could do there is make another wait.
 */
const PNPM_LOCKS = `/private/tmp/pnpm-store-operation-locks-${process.getuid?.() ?? 501}`;
export function sealProfile(dir: string, proxyPort: number, readable: string[] = toolFolders([]), writable: string[] = [], localPorts: number[] = []): string {
  const q = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  // A program walks down from the top of the disk to find itself, so it must be able to see that each folder on
  // the way exists (their names only, never what is in them).
  const ancestors = new Set<string>();
  for (const start of [dir, ...readable, ...writable]) for (let p = dirname(start); p !== '/' && p !== '.'; p = dirname(p)) ancestors.add(p);
  return `(version 1)
(deny default)
(allow file-read* file-read-metadata file-write* file-ioctl)
(allow process-exec process-fork process-info-pidinfo process-info-setcontrol)
(allow signal)
(allow sysctl-read)
(allow network* system-socket)
(allow ipc-posix-shm* ipc-posix-sem*)
(allow pseudo-tty)
(allow mach-lookup)
(allow user-preference-read)
(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/private/var/tmp") (subpath "/Library/Keychains") (subpath "/private/var/db/dslocal"))
(allow file-read-metadata ${[...ancestors].map((a) => `(literal ${q(a)})`).join(' ')})
(allow file-read* (subpath ${q(dir)})${[...readable, ...writable].map((r) => ` (subpath ${q(r)})`).join('')} (subpath ${q(PNPM_LOCKS)}))
(deny file-write* (subpath "/"))
(allow file-write* (subpath ${q(dir)})${writable.map((w) => ` (subpath ${q(w)})`).join('')} (subpath ${q(PNPM_LOCKS)}) (literal "/dev/null") (literal "/dev/stdout") (literal "/dev/stderr") (literal "/dev/tty") (literal "/dev/dtracehelper"))
(deny file-write* (literal ${q(join(dir, 'output.log'))}) (literal ${q(join(dir, 'seal.sb'))}) (literal ${q(join(dir, 'src'))}) (literal ${q(join(dir, 'hooks'))}) (subpath ${q(join(dir, 'hooks'))}))
(deny mach-lookup)
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.notification_center") (global-name "com.apple.logd") (global-name "com.apple.system.logger") (global-name "com.apple.diagnosticd") (global-name "com.apple.trustd") (global-name "com.apple.trustd.agent"))
(deny appleevent-send)
(deny signal (target others))
(deny process-info* (target others))
(deny network-outbound)
(allow network-outbound (remote ip "localhost:${proxyPort}"))
(allow network-outbound (remote unix-socket (subpath ${q(dir)}))${writable.map((w) => ` (remote unix-socket (subpath ${q(w)}))`).join('')})
${localPorts.map((p) => `(allow network-outbound (remote ip "localhost:${p}"))\n`).join('')}`;
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => { const s = createNetServer(); s.once('error', fail); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => done(p)); }); });
}

/** Everything a sealed program is given: where its tools are, a home and caches of its own inside its folder, its port, and the proxy. */
export function sealedEnv(dir: string, tools: string[], port: number, proxy: number): Record<string, string> {
  const bins = [...new Set(['node', ...tools].map((t) => toolPath(t)).filter((p): p is string => p !== null).map((p) => realpathSync(dirname(p))))];
  // The folder is given by its real path: a sealed program cannot follow a link that sits elsewhere in the home
  // folder (a version manager such as fnm puts Node behind one), and npm then fails to launch install scripts.
  const inside = (name: string): string => join(dir, name);
  const env: Record<string, string> = {
    PATH: [...bins, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
    HOME: inside('home'), TMPDIR: inside('tmp'), XDG_CACHE_HOME: inside('cache'), XDG_CONFIG_HOME: inside('home/.config'), XDG_DATA_HOME: inside('home/.local/share'),
    PORT: String(port), HOST: '127.0.0.1', CI: 'true', TERM: 'xterm-256color', LANG: 'en_US.UTF-8',
    npm_config_cache: inside('cache/npm'), npm_config_update_notifier: 'false', COREPACK_HOME: inside('cache/corepack'),
    BUN_INSTALL_CACHE_DIR: inside('cache/bun'), DENO_DIR: inside('cache/deno'), NEXT_TELEMETRY_DISABLED: '1', ASTRO_TELEMETRY_DISABLED: '1', HOMEBREW_NO_ANALYTICS: '1',
    PIP_CACHE_DIR: inside('cache/pip'), PIP_DISABLE_PIP_VERSION_CHECK: '1', UV_CACHE_DIR: inside('cache/uv'), PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1',
    GOPATH: inside('cache/go'), GOCACHE: inside('cache/go-build'), GOMODCACHE: inside('cache/go/pkg/mod'), GOFLAGS: '-mod=mod', GOTOOLCHAIN: 'local',
    CARGO_HOME: inside('cache/cargo'), CARGO_TERM_COLOR: 'never',
    ...proxyEnv(proxy),
  };
  if (tools.includes('cargo') && existsSync(join(homedir(), '.rustup'))) env.RUSTUP_HOME = realpathSync(join(homedir(), '.rustup'));
  // pnpm's store, inside the trial. pnpm 12 (which pnpm 11 hands over to when a project names it) reads its own
  // name for the setting; without it, it tried to open a lock outside and the seal refused (openclaw, reactive-resume).
  if (tools.includes('pnpm')) { env.npm_config_store_dir = inside('cache/pnpm-store'); env.pnpm_config_store_dir = env.npm_config_store_dir; }
  return env;
}

/**
 * Two small files written into a trial's folder that make Node and Python programs listen on this Mac only
 * (127.0.0.1) when they ask for every address. They are the app's own, generated here; nothing of the repository.
 */
// Written the old way (`require`) and loaded with `--require`, which every Node understands: a project may bring an
// older Node of its own (pnpm fetched Node 16 for Doodle3D-Transform), and Node before 18 refuses `--import`.
const NODE_HOOK = `const net = require('net');
const wide = (h) => h === undefined || h === null || h === '' || h === '0.0.0.0' || h === '::' || h === '::0';
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  const a = args[0];
  if (a && typeof a === 'object' && !('path' in a) && !('fd' in a) && !('handle' in a)) { if (wide(a.host)) args[0] = { ...a, host: '127.0.0.1' }; }
  else if (typeof a === 'number' || (typeof a === 'string' && /^\\d+$/.test(a))) {
    if (typeof args[1] === 'string') { if (wide(args[1])) args[1] = '127.0.0.1'; }
    else args.splice(1, 0, '127.0.0.1');
  }
  return listen.apply(this, args);
};
`;
const PYTHON_HOOK = `import socket as _s
_bind = _s.socket.bind
def _loopback(self, address):
    if self.family == _s.AF_INET and isinstance(address, tuple) and address[0] in ('', '0.0.0.0'):
        address = ('127.0.0.1',) + tuple(address[1:])
    elif self.family == _s.AF_INET6 and isinstance(address, tuple) and address[0] in ('', '::'):
        address = ('::1',) + tuple(address[1:])
    return _bind(self, address)
_s.socket.bind = _loopback
`;
function loopbackHooks(real: string): Record<string, string> {
  const dir = join(real, 'hooks');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'loopback.cjs'), NODE_HOOK);
  writeFileSync(join(dir, 'sitecustomize.py'), PYTHON_HOOK);
  // In double quotes, so a space in the folder's name ("Application Support") does not split the setting in two.
  return { NODE_OPTIONS: `--require "${join(dir, 'loopback.cjs')}"`, PYTHONPATH: dir };
}

export interface NativeRun { child: ChildProcess; port: number; log: string; }

/** The app's own program that serves a project to the browser tab, and what it needs to load. */
const APP_ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
export const tabServer = (): string => join(APP_ROOT, 'src', 'tab', 'server.ts');
/** The one store of packages shared by every repository run in the browser tab. */
export function tabStore(): string { const d = join(ctx().dataDir, 'packages'); mkdirSync(d, { recursive: true }); return realpathSync(d); }
/** Tools Coolimac fetches for projects that need one this Mac does not have (Trunk), kept once for every trial. */
export function toolsStore(): string { const d = join(ctx().dataDir, 'tools'); mkdirSync(d, { recursive: true }); return realpathSync(d); }
/** The Pythons `uv` has fetched for projects that need one this Mac does not have, shared by every trial. */
export function pythonStore(): string { const d = join(ctx().dataDir, 'pythons'); mkdirSync(d, { recursive: true }); return realpathSync(d); }
const tabReadable = (): string[] => [join(APP_ROOT, 'src', 'tab'), join(APP_ROOT, 'package.json'), ...['esbuild', '@esbuild', 'es-module-lexer'].map((m) => join(APP_ROOT, 'node_modules', m))];

/**
 * A short temporary folder of a trial's own, /private/tmp/coolimac-<10 hex>. A program's temporary folder is where it
 * puts its local sockets, and macOS allows a socket path of about 104 characters; the trial's own tmp, deep in the
 * data folder, was too long (deepseek-harness: `listen EINVAL .../tmp/tsx-501/11440.pipe`). Only that trial may write
 * to it, and it is removed with the trial.
 */
export function shortTmp(real: string): string { return join('/private/tmp', `coolimac-${createHash('sha256').update(real).digest('hex').slice(0, 10)}`); }

function prepare(dir: string, plan: Pick<RunPlan, 'tools'> & { kind?: RunPlan['kind'] }, proxy: number, bridge: { port: number; token: string } | null = null): { real: string; profile: string; extra: Record<string, string> } {
  const real = realpathSync(dir);
  for (const d of ['home', 'tmp', 'cache']) mkdirSync(join(real, d), { recursive: true });
  const tmp = shortTmp(real);
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const profile = join(real, 'seal.sb');
  const tab = plan.kind === 'tab';
  // An eframe app is built and served by GitTube's desktop-web, which the seal must let it read.
  const helper = `${(plan as Partial<RunPlan>).install ?? ''}${(plan as Partial<RunPlan>).start ?? ''}`.includes('$COOLIMAC_DESKTOP_WEB') ? desktopWeb() : null;
  const helperFolders = helper ? [realpathSync(join(helper, '..', '..')), ...[join(helper, '..', '..', '..', '..', 'node_modules'), join(helper, '..', '..', '..', '..', 'tsconfig.base.json')].filter((d) => existsSync(d)).map((d) => realpathSync(d))] : [];
  // uv fetches the Python a project needs once, into a folder every trial shares.
  const uv = plan.tools.includes('uv');
  // A Postgres or MySQL database of its own runs in Docker beside it (the owner allowed Docker for these on
  // 28 November 2026); the program is told where it is, and the seal lets it reach that one port on this Mac.
  const served = ((): { env: Record<string, string>; port: number } | null => { try { return JSON.parse(readFileSync(join(real, 'data', 'database.json'), 'utf8')) as { env: Record<string, string>; port: number }; } catch { return null; } })();
  writeFileSync(profile, sealProfile(real, proxy, [...toolFolders(plan.tools), ...(tab ? tabReadable() : []), ...helperFolders, toolsStore(), ...(uv ? [pythonStore()] : [])], [...(tab ? [tabStore()] : []), tmp], [...(served ? [served.port] : []), ...(bridge ? [bridge.port] : [])]));
  // A database of its own (compiler's SQLite pen database): a file in the trial's folder that the program is told
  // about the way compiler tells a pen, once the person has given the repository one.
  const db = join(real, 'data', 'app.db');
  return { real, profile, extra: { TMPDIR: tmp, COOLIMAC_TOOLS_STORE: toolsStore(), ...(helper ? { COOLIMAC_DESKTOP_WEB: helper } : {}), ...(tab ? { COOLIMAC_TAB_SERVER: tabServer(), COOLIMAC_TAB_STORE: tabStore() } : {}), ...(uv ? { UV_PYTHON_INSTALL_DIR: pythonStore() } : {}), ...(existsSync(db) ? { DATABASE_URL: `file:${db}`, SQLITE_PATH: db } : {}), ...(served?.env ?? {}), ...(bridge ? bridgeEnv(bridge) : {}) } };
}

function projectFolder(real: string, folder?: string): string {
  const src = folder ? realpathSync(folder) : join(real, 'src');
  if (src !== join(real, 'src') && !src.startsWith(join(real, 'src') + sep)) throw new Error('That folder is not inside the repository.');
  return src;
}

/**
 * Runs a plan's install step and then its start command, inside the seal. Its output goes to `<dir>/output.log`.
 * `what` is 'install' to stop after installing (a page that has to be built, or a tool), or 'run' for both.
 */
export async function startProgram(dir: string, plan: RunPlan, what: 'install' | 'run', folder?: string): Promise<NativeRun> {
  const proxy = await startEgress(realpathSync(dir)); // this trial's own door, with its own record of what it asks for
  const { real, profile, extra } = prepare(dir, plan, proxy, usesClaude.has(realpathSync(dir)) ? await bridgeFor(realpathSync(dir), ctx().dataDir) : null);
  const src = projectFolder(real, folder);
  const port = await freePort();
  const log = join(real, 'output.log');
  const out = openLog(log);
  // What the commands need from the shared stores is fetched first, by a command of Coolimac's own, in a seal of
  // its own that may write to the stores. The repository's commands, below, can only read them.
  const need = storeFetch(`${plan.install ?? ''}\n${what === 'run' ? plan.start ?? '' : ''}`);
  if (need) {
    const home = mkdtempSync(join(real, 'fetch-'));
    const fetchProfile = join(real, 'seal-fetch.sb');
    writeFileSync(fetchProfile, sealProfile(real, proxy, [...toolFolders(plan.tools)], [toolsStore(), pythonStore(), shortTmp(real)]));
    const env = { ...sealedEnv(real, plan.tools, port, proxy), ...extra, HOME: home, UV_PYTHON_INSTALL_DIR: pythonStore() };
    for (const [command, cwd] of [[need.tools, src], [need.python, home]] as Array<[string | null, string]>) {
      if (!command) continue;
      await new Promise<void>((done) => {
        const fetch = spawn('/usr/bin/sandbox-exec', ['-f', fetchProfile, '/bin/sh', '-c', command], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env });
        const say = (b: Buffer): void => { try { if (out !== null) writeSync(out, b); } catch { /* folder removed */ } };
        fetch.stdout!.on('data', say); fetch.stderr!.on('data', say);
        const timer = setTimeout(() => fetch.kill('SIGKILL'), 600_000);
        fetch.on('error', () => { clearTimeout(timer); done(); });
        fetch.on('close', () => { clearTimeout(timer); done(); });
      });
    }
    rmSync(home, { recursive: true, force: true });
  }
  const steps: string[] = [];
  if (plan.install) steps.push(`echo "[installing]" && ${plan.install}`);
  if (what === 'run' && plan.start) steps.push(`echo "[starting]" && ${plan.start}`);
  if (!steps.length) steps.push('true');
  // Run at a lower priority than the person's own programs, with a cap on how many processes and how large a file
  // it may make (limits.ts explains each); its disk and memory are watched below.
  const child = spawn('/usr/bin/nice', ['-n', String(NICENESS), '/usr/bin/sandbox-exec', '-f', profile, '/bin/sh', '-c', `${limitsPrefix()}${steps.join(' && ')}`], { cwd: src, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...sealedEnv(real, plan.tools, port, proxy), ...loopbackHooks(real), ...extra } });
  const write = (b: Buffer): void => { try { if (out !== null) writeSync(out, b); } catch { /* folder removed */ } };
  child.on('close', () => { try { if (out !== null) closeSync(out); } catch { /* already closed */ } });
  child.stdout!.on('data', write); child.stderr!.on('data', write);
  const run = { child, port, log };
  guardLimits(run, real, write);
  return run;
}

/** What to start a sealed shell with, for a pseudo-terminal: the program, its arguments, its folder and its environment. */
export async function sealedShell(dir: string, plan: Pick<RunPlan, 'tools'>, folder?: string): Promise<{ file: string; args: string[]; cwd: string; env: Record<string, string> }> {
  const proxy = await startEgress(realpathSync(dir)); // this trial's own door, with its own record of what it asks for
  const { real, profile, extra } = prepare(dir, plan, proxy, usesClaude.has(realpathSync(dir)) ? await bridgeFor(realpathSync(dir), ctx().dataDir) : null);
  return { file: '/usr/bin/sandbox-exec', args: ['-f', profile, '/bin/zsh', '-f', '-i'], cwd: projectFolder(real, folder), env: { ...sealedEnv(real, plan.tools, await freePort(), proxy), ...loopbackHooks(real), ...extra, PS1: '%1~ %# ' } };
}

/** True once something accepts a connection on the port. */
const reaches = (port: number, host: string): Promise<boolean> => new Promise((done) => { const s = connect(port, host); s.once('connect', () => { s.destroy(); done(true); }); s.once('error', () => done(false)); });
/**
 * The name to reach a port on this Mac by, or null when nothing answers there. A program may listen on the Mac's
 * IPv4 loopback address (127.0.0.1) or only on its IPv6 one (::1, which is what "localhost" means to a Vite dev
 * server started without a host): both are tried, and the second is reached as `localhost`.
 */
export async function pageHost(port: number): Promise<'127.0.0.1' | 'localhost' | null> {
  if (await reaches(port, '127.0.0.1')) return '127.0.0.1';
  return (await reaches(port, '::1')) ? 'localhost' : null;
}
export async function answers(port: number): Promise<boolean> { return (await pageHost(port)) !== null; }

/**
 * What the program and everything it started are listening on, read from outside the seal: each port, and whether
 * it listens on every network address (reachable by other devices) or on this Mac only. A program that ignores
 * $PORT is found this way.
 */
export function listening(run: NativeRun): Array<{ port: number; wide: boolean }> {
  if (!run.child.pid) return [];
  const r = spawnSync('/usr/sbin/lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-g', String(run.child.pid), '-Fn'], { encoding: 'utf8' });
  const found = new Map<number, boolean>();
  for (const line of (r.stdout ?? '').split('\n')) {
    const m = /^n(.*):(\d+)$/.exec(line);
    if (!m) continue;
    const local = m[1] === '127.0.0.1' || m[1] === '[::1]' || m[1] === 'localhost';
    found.set(Number(m[2]), (found.get(Number(m[2])) ?? false) || !local);
  }
  return [...found].map(([port, wide]) => ({ port, wide })).sort((x, y) => x.port - y.port);
}
export const listeningPorts = (run: NativeRun): number[] => listening(run).map((l) => l.port);

/** The memory, in megabytes, used right now by the program and everything it started (read from outside the seal). */
export function memoryMb(run: NativeRun): number {
  if (!run.child.pid) return 0;
  const r = spawnSync('/bin/ps', ['-o', 'rss=', '-g', String(run.child.pid)], { encoding: 'utf8' });
  return Math.round((r.stdout ?? '').split('\n').reduce((sum, line) => sum + (Number(line.trim()) || 0), 0) / 1024);
}

/** The most memory one trial may use before it is stopped. COOLIMAC_MAX_MEMORY_MB changes it. */
export function memoryLimitMb(): number {
  const n = Number(process.env.COOLIMAC_MAX_MEMORY_MB);
  return Number.isFinite(n) && n >= 64 ? n : 4096;
}

/** Packs a trial's files (as downloaded, without what installing added) into a .tar.gz, for the person to keep. */
export function archive(dir: string): ChildProcess {
  return spawn('/usr/bin/tar', ['-czf', '-', '-C', join(realpathSync(dir), 'src'), '--exclude', 'node_modules', '--exclude', '.venv', '--exclude', 'target', '--exclude', '.coolimac-app', '.'], { stdio: ['ignore', 'pipe', 'ignore'] });
}

export function lastLines(log: string, n = 3): string {
  return readLog(log, 16_000).trim().split('\n').slice(-n).join(' | ').slice(0, 300);
}

/**
 * Opens a trial's log for adding to, never through a link: a link found where the log should be (left by a
 * program run before the seal refused that) is removed and a fresh log made. Null when it cannot be opened.
 */
function openLog(log: string): number | null {
  const flags = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW;
  try { return openSync(log, flags, 0o600); } catch { /* a link, or something else in its place */ }
  try { if (lstatSync(log).isSymbolicLink()) unlinkSync(log); return openSync(log, flags, 0o600); } catch { return null; }
}
/** The end of a trial's log, read without following a link; '' when it is not a plain file. */
export function readLog(log: string, bytes = 200_000): string {
  let fd: number;
  try { fd = openSync(log, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return ''; }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return '';
    const n = Math.min(bytes, st.size);
    const buf = Buffer.allocUnsafe(n);
    return buf.subarray(0, readSync(fd, buf, 0, n, st.size - n)).toString('utf8');
  } catch { return ''; } finally { closeSync(fd); }
}

/**
 * Stops whatever of a trial is still running after its own group has been stopped: a program can leave its group
 * (shown by test on 28 November), and is then missed by the stop. Every process of this user whose working folder
 * is inside the trial's folder is stopped. A program that also moves its working folder elsewhere is not found
 * this way; macOS gives no way to hold a whole family of processes without a machine of their own.
 */
export function sweep(dir: string): number {
  let real: string;
  try { real = realpathSync(dir); } catch { return 0; }
  const r = spawnSync('/usr/sbin/lsof', ['-a', '-d', 'cwd', '-Fpn'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  let pid = 0; let stopped = 0;
  for (const line of (r.stdout ?? '').split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && pid > 1 && pid !== process.pid && (line.slice(1) === real || line.slice(1).startsWith(real + sep))) {
      try { process.kill(pid, 'SIGKILL'); stopped++; } catch { /* already gone */ }
    }
  }
  return stopped;
}

/** Stops a sealed program and everything it started. */
export function stopRun(run: NativeRun): void {
  try { if (run.child.pid) process.kill(-run.child.pid, 'SIGKILL'); } catch { /* already gone */ }
  sweep(dirname(run.log));
}

/** Removes one trial's folder. Only a folder directly inside this app's own `native` folder is ever removed. */
export function removeNativeDir(uuid: string): void {
  const dir = nativeDir(uuid);
  if (dirname(dir) !== root() || !existsSync(dir)) return;
  try { closeEgress(realpathSync(dir)); closeBridge(realpathSync(dir)); usesClaude.delete(realpathSync(dir)); } catch { /* it had no door */ }
  // Its short temporary folder (only ever /private/tmp/coolimac-<10 hex>, made by prepare) goes with it.
  try { const tmp = shortTmp(realpathSync(dir)); if (/^\/private\/tmp\/coolimac-[0-9a-f]{10}$/.test(tmp)) rmSync(tmp, { recursive: true, force: true }); } catch { /* not there */ }
  sweep(dir);
  // A built Rust or Node project is gigabytes: deleting it in one step froze the whole app for minutes, long
  // enough for the next download to give up (seen on the storytold apps). So the folder is moved aside at once,
  // which is instant, and deleted by a process of its own.
  const trash = join(ctx().dataDir, 'trash');
  const aside = join(trash, `${uuid}-${Date.now()}`);
  try { mkdirSync(trash, { recursive: true }); renameSync(dir, aside); } catch {
    try { execFileSync('/bin/chmod', ['-R', 'u+w', dir], { stdio: 'ignore' }); } catch { /* removed as far as it goes */ }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* something in it is still held; it is removed at the next start */ }
    return;
  }
  emptyTrash(aside);
}
/**
 * Deletes one folder that was moved aside (or, with none named, everything left in the trash by a run of the app
 * that was closed before it finished), in a process of its own. Some tools leave folders nobody may write to
 * (Go's package cache), which cannot be deleted as they are: they are made writable first.
 */
export function emptyTrash(one?: string): void {
  const trash = join(ctx().dataDir, 'trash');
  if (!existsSync(trash) || (one !== undefined && dirname(one) !== trash)) return;
  const targets = one ? [one] : readdirSync(trash).map((n) => join(trash, n));
  if (!targets.length) return;
  const child = spawn('/bin/sh', ['-c', 'for d in "$@"; do /bin/chmod -R u+w "$d" 2>/dev/null; /bin/rm -rf "$d"; done', 'sh', ...targets], { stdio: 'ignore', detached: true });
  child.on('error', () => undefined);
  child.unref();
}
