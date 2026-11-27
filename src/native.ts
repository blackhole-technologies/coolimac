// Running a repo directly on this Mac, with no machine under it.
// A plain web page is served as files. A Node project is installed and started as an ordinary Mac program inside
// macOS's own sandbox (`sandbox-exec`): it can read and write its own folder and nothing else under /Users, and it
// cannot write anywhere outside its folder. Nothing here uses Docker, a virtual machine or Apple's `container`.
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server as HttpServer } from 'node:http';
import { connect, createServer as createNetServer } from 'node:net';
import { createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { ctx } from './context.ts';
import { proxyEnv, startEgress } from './egress.ts';

export type NativeKind = 'page' | 'node';
export interface NativePlan { kind: NativeKind; why: string; }
export interface NoNativePlan { cannot: string; }

/** What can run directly on a Mac, from the names of the files at the top of the repository. */
export function chooseNativePlan(files: string[]): NativePlan | NoNativePlan {
  const has = (n: string): boolean => files.includes(n);
  if (has('package.json')) return { kind: 'node', why: 'It is a Node project (package.json). It runs as a Mac program, sealed by macOS.' };
  if (has('index.html')) return { kind: 'page', why: 'It is a plain web page (index.html). Its files are served as they are.' };
  if (has('requirements.txt') || has('pyproject.toml') || has('Cargo.toml') || has('go.mod')) return { cannot: 'It is a Python, Rust or Go project. Running those directly on the Mac is not built yet.' };
  if (has('Dockerfile') || ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'].some(has)) return { cannot: 'It only says how to run in Docker, which needs a Linux machine. This app does not use one.' };
  return { cannot: 'There is no web page or project file at the top of this repository, so there is no known way to run it.' };
}

function root(): string { return join(ctx().dataDir, 'native'); }
export function nativeDir(uuid: string): string {
  if (!/^[a-z0-9]{8,40}$/.test(uuid)) throw new Error('bad trial id');
  return join(root(), uuid);
}

/** Downloads the repository's files at one branch into `<dir>/src`. Nothing in them is run. */
export async function download(owner: string, repo: string, branch: string, dir: string): Promise<void> {
  const src = join(dir, 'src');
  mkdirSync(src, { recursive: true, mode: 0o700 });
  const res = await fetch(`https://codeload.github.com/${owner}/${repo}/tar.gz/refs/heads/${encodeURIComponent(branch)}`, { signal: AbortSignal.timeout(120000) });
  if (!res.ok || !res.body) throw new Error(`GitHub answered ${res.status} for the download.`);
  await new Promise<void>((done, fail) => {
    // bsdtar refuses absolute paths and `..` unless told otherwise.
    const tar = spawn('/usr/bin/tar', ['-xzf', '-', '-C', src, '--strip-components', '1'], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    tar.stderr.on('data', (b: Buffer) => { err += b.toString(); });
    tar.on('error', fail);
    tar.on('close', (code) => code === 0 ? done() : fail(new Error(`The download could not be unpacked: ${err.trim().split('\n').pop() ?? code}`)));
    Readable.fromWeb(res.body as never).on('error', fail).pipe(tar.stdin);
  });
}

// ---------- a plain web page

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webm': 'video/webm' };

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

// ---------- a Node project, sealed

function freePort(): Promise<number> {
  return new Promise((done, fail) => { const s = createNetServer(); s.once('error', fail); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => done(p)); }); });
}

/** The folder that holds this app's own Node (bin/, lib/), with links resolved, so the sealed program may read it. */
function nodeHome(): string { return dirname(dirname(realpathSync(process.execPath))); }

/**
 * The seal, as a macOS sandbox profile. What a sealed program cannot do:
 * - read anything under /Users or /Volumes, or other programs' temporary files, except its own folder and Node;
 * - write anywhere except its own folder;
 * - talk to the Mac's own services (the clipboard, launching other apps, the screen, the keychain, settings,
 *   background jobs): every such request is refused except the few a program needs to run at all;
 * - see or signal other programs;
 * - make any outgoing connection except to the app's proxy (egress.ts), which passes only public internet addresses.
 * It may listen on its own port. Later rules win over earlier ones.
 */
export function sealProfile(dir: string, proxyPort: number): string {
  const q = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  // Node walks down from the top of the disk to find itself and its program, so it must be able to see that each
  // folder on the way exists (their names only, never what is in them).
  const ancestors = new Set<string>();
  for (const start of [dir, nodeHome()]) for (let p = dirname(start); p !== '/' && p !== '.'; p = dirname(p)) ancestors.add(p);
  return `(version 1)
(allow default)
(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/private/var/tmp") (subpath "/Library/Keychains") (subpath "/private/var/db/dslocal"))
(allow file-read-metadata ${[...ancestors].map((a) => `(literal ${q(a)})`).join(' ')})
(allow file-read* (subpath ${q(dir)}) (subpath ${q(nodeHome())}))
(deny file-write* (subpath "/"))
(allow file-write* (subpath ${q(dir)}) (literal "/dev/null") (literal "/dev/stdout") (literal "/dev/stderr") (literal "/dev/tty") (literal "/dev/dtracehelper"))
(deny mach-lookup)
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.notification_center") (global-name "com.apple.logd") (global-name "com.apple.system.logger") (global-name "com.apple.diagnosticd"))
(deny appleevent-send)
(deny signal (target others))
(deny process-info* (target others))
(deny network-outbound)
(allow network-outbound (remote ip "localhost:${proxyPort}"))
`;
}

export interface NativeRun { child: ChildProcess; port: number; log: string; }

/** Installs and starts a Node project inside the seal. Its output goes to `<dir>/output.log`. */
export async function startNode(dir: string, folder?: string): Promise<NativeRun> {
  const real = realpathSync(dir);
  const src = folder ? realpathSync(folder) : join(real, 'src');
  if (src !== join(real, 'src') && !src.startsWith(join(real, 'src') + sep)) throw new Error('That folder is not inside the repository.');
  const port = await freePort();
  const log = join(real, 'output.log');
  for (const d of ['home', 'tmp', 'npm-cache']) mkdirSync(join(real, d), { recursive: true });
  const proxy = await startEgress();
  const profile = join(real, 'seal.sb');
  writeFileSync(profile, sealProfile(real, proxy));
  writeFileSync(log, '');
  const pkg = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8')) as { scripts?: Record<string, string>; main?: string };
  const start = pkg.scripts?.start ? 'npm start' : pkg.main ? `node ${JSON.stringify(pkg.main)}` : existsSync(join(src, 'server.js')) ? 'node server.js' : existsSync(join(src, 'index.js')) ? 'node index.js' : '';
  if (!start) throw new Error('Its package.json has no start script, so there is nothing to start.');
  const build = pkg.scripts?.build ? ' && npm run build' : '';
  const child = spawn('/usr/bin/sandbox-exec', ['-f', profile, '/bin/sh', '-c', `echo "[installing]" && npm install --no-audit --no-fund${build} && echo "[starting on port ${port}]" && exec ${start}`], {
    cwd: src, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: `${join(nodeHome(), 'bin')}:/usr/bin:/bin`, HOME: join(real, 'home'), TMPDIR: join(real, 'tmp'), npm_config_cache: join(real, 'npm-cache'), PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'production', CI: 'true', ...proxyEnv(proxy) },
  });
  const write = (b: Buffer): void => { try { appendFileSync(log, b); } catch { /* folder removed */ } };
  child.stdout!.on('data', write); child.stderr!.on('data', write);
  return { child, port, log };
}

/** True once something accepts a connection on the port. */
export function answers(port: number): Promise<boolean> {
  return new Promise((done) => { const s = connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); done(true); }); s.once('error', () => done(false)); });
}

export function lastLines(log: string, n = 3): string {
  try { return readFileSync(log, 'utf8').trim().split('\n').slice(-n).join(' | ').slice(0, 300); } catch { return ''; }
}

/** Stops a sealed program and everything it started. */
export function stopRun(run: NativeRun): void {
  try { if (run.child.pid) process.kill(-run.child.pid, 'SIGKILL'); } catch { /* already gone */ }
}

/** Removes one trial's folder. Only a folder directly inside this app's own `native` folder is ever removed. */
export function removeNativeDir(uuid: string): void {
  const dir = nativeDir(uuid);
  if (dirname(dir) !== root() || !existsSync(dir)) return;
  rmSync(dir, { recursive: true, force: true });
}
