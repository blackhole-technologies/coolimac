// Command execution on a managed server. Remote servers go through the system `ssh` (R-6, R-34);
// the localhost server runs commands with /bin/sh on the Mac against its Linux Docker engine (R-33).
import { spawn, type ChildProcess } from 'node:child_process';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { writeFileSync, existsSync, chmodSync } from 'node:fs';
import { ctx, ensureDir } from './context.ts';
import { decrypt } from './crypto.ts';
import type { Server } from './types.ts';

export interface ExecResult { code: number; stdout: string; stderr: string; }
export interface ExecOptions {
  timeoutMs?: number;
  input?: string;
  onOutput?: (type: 'stdout' | 'stderr', chunk: string) => void;
  /** Fresh connection, no multiplexing (validation, R-6). */
  fresh?: boolean;
}

/** Single-quote a value for a POSIX shell. Every argument built from user input goes through this. */
export function q(value: string | number): string {
  const s = String(value);
  if (/^[A-Za-z0-9_\/.:=@%+,-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function isPlaceholderIp(ip: string): boolean {
  return ip === '1.2.3.4' || ip === '0.0.0.0' || ip.trim() === '';
}

function sshDir(): string { return ensureDir(join(ctx().dataDir, 'ssh')); }
export function keyPath(server: Server): string | null {
  const key = ctx().store.get('private_keys', server.private_key_id);
  if (!key) return null;
  const p = join(ensureDir(join(sshDir(), 'keys')), `ssh_key@${key.uuid}`);
  const plain = decrypt(key.private_key);
  writeFileSync(p, plain.endsWith('\n') ? plain : plain + '\n', { mode: 0o600 });
  chmodSync(p, 0o600);
  return p;
}
export function knownHostsPath(server: Server): string { return join(ensureDir(join(sshDir(), 'known_hosts')), server.uuid); }
function muxPath(server: Server): string { return join(ensureDir(join(sshDir(), 'mux')), server.uuid.slice(0, 12)); }

export function sshArgs(server: Server, opts: { fresh?: boolean; tty?: boolean } = {}): string[] {
  const args = [
    '-p', String(server.port),
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=10',
    '-o', 'ServerAliveInterval=20',
    '-o', 'LogLevel=ERROR',
    '-o', `UserKnownHostsFile=${knownHostsPath(server)}`,
    '-o', 'StrictHostKeyChecking=yes',
  ];
  const kp = keyPath(server);
  if (kp) args.push('-i', kp, '-o', 'IdentitiesOnly=yes');
  if (opts.fresh) args.push('-o', 'ControlMaster=no', '-o', 'ControlPath=none');
  else args.push('-o', 'ControlMaster=auto', '-o', `ControlPath=${muxPath(server)}`, '-o', 'ControlPersist=1h');
  if (opts.tty) args.push('-tt');
  args.push(`${server.user}@${server.ip}`);
  return args;
}

function localEnv(server: Server): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${process.env.PATH ?? ''}:/opt/homebrew/bin:/usr/local/bin:/Applications/Docker.app/Contents/Resources/bin` };
  if (server.docker_host) env.DOCKER_HOST = server.docker_host;
  // Keep buildx state inside the app's data directory instead of ~/.docker.
  env.BUILDX_CONFIG = ensureDir(join(ctx().dataDir, 'docker', 'buildx'));
  return env;
}

/** Spawns `command` on the server and returns the child (streaming use: logs, terminal). */
export function spawnOn(server: Server, command: string, opts: { tty?: boolean; fresh?: boolean } = {}): ChildProcess {
  if (server.is_localhost) {
    if (opts.tty) return spawn('/usr/bin/script', ['-q', '/dev/null', '/bin/sh', '-c', command], { env: localEnv(server) });
    return spawn('/bin/sh', ['-c', command], { env: localEnv(server) });
  }
  return spawn('ssh', [...sshArgs(server, opts), command], { env: process.env });
}

/** Minimal surface of a node-pty process that the terminal uses. */
export interface PtyProcess {
  onData(cb: (data: string) => void): unknown;
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): unknown;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}

let ptyModule: { spawn: (file: string, args: string[], opts: Record<string, unknown>) => PtyProcess } | null = null;

async function loadPty(): Promise<NonNullable<typeof ptyModule>> {
  if (ptyModule) return ptyModule;
  const require = createRequire(import.meta.url);
  // The npm prebuild ships spawn-helper without the executable bit on some installs.
  try {
    const helper = join(dirname(require.resolve('node-pty/package.json')), 'prebuilds', `darwin-${process.arch}`, 'spawn-helper');
    if (existsSync(helper)) chmodSync(helper, 0o755);
  } catch { /* not fatal: spawn reports the failure */ }
  const mod = (await import('node-pty')) as unknown as { default?: typeof ptyModule; spawn?: unknown };
  ptyModule = (mod.spawn ? mod : mod.default) as NonNullable<typeof ptyModule>;
  return ptyModule;
}

/** Spawns `command` on the server inside a real pseudo-terminal (R-32 terminal). */
export async function spawnPty(server: Server, command: string, cols = 120, rows = 32): Promise<PtyProcess> {
  const pty = await loadPty();
  const base = { name: 'xterm-256color', cols, rows, cwd: homedir() };
  if (server.is_localhost) return pty.spawn('/bin/sh', ['-c', command], { ...base, env: { ...localEnv(server), TERM: 'xterm-256color' } });
  return pty.spawn('ssh', [...sshArgs(server, { tty: true }), command], { ...base, env: { ...process.env, TERM: 'xterm-256color' } });
}

export function run(server: Server, command: string, opts: ExecOptions = {}): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = spawnOn(server, command, { fresh: opts.fresh });
    let stdout = '';
    let stderr = '';
    let done = false;
    const timer = opts.timeoutMs ? setTimeout(() => { if (!done) { stderr += `\nCommand timed out after ${opts.timeoutMs} ms.`; child.kill('SIGKILL'); } }, opts.timeoutMs) : null;
    child.stdout?.on('data', (b: Buffer) => { const s = b.toString(); stdout += s; opts.onOutput?.('stdout', s); });
    child.stderr?.on('data', (b: Buffer) => { const s = b.toString(); stderr += s; opts.onOutput?.('stderr', s); });
    child.on('error', (e) => { stderr += e.message; });
    child.on('close', (code) => {
      done = true;
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
    if (opts.input !== undefined) child.stdin?.end(opts.input); else child.stdin?.end();
  });
}

/** Drops a cached multiplexed SSH connection (ip/port/user changed, R-5). */
export async function dropConnection(server: Server): Promise<void> {
  if (server.is_localhost || !existsSync(muxPath(server))) return;
  await new Promise<void>((resolve) => {
    const c = spawn('ssh', ['-o', `ControlPath=${muxPath(server)}`, '-O', 'exit', `${server.user}@${server.ip}`]);
    c.on('close', () => resolve());
    c.on('error', () => resolve());
  });
}

/** Writes a file on the server (via stdin, so content is never part of a command line). */
export async function writeRemoteFile(server: Server, path: string, content: string, mode = '600'): Promise<ExecResult> {
  const dir = path.slice(0, path.lastIndexOf('/')) || '/';
  return run(server, `mkdir -p ${q(dir)} && cat > ${q(path)} && chmod ${mode} ${q(path)}`, { input: content });
}

/** Reads the server's SSH host key with ssh-keyscan (prefers ed25519). */
export async function scanHostKey(server: Server): Promise<{ key: string | null; fingerprint: string | null; error: string | null }> {
  const res = await new Promise<ExecResult>((resolve) => {
    const c = spawn('ssh-keyscan', ['-T', '8', '-t', 'ed25519,ecdsa,rsa', '-p', String(server.port), server.ip]);
    let stdout = ''; let stderr = '';
    c.stdout.on('data', (b: Buffer) => { stdout += b.toString(); });
    c.stderr.on('data', (b: Buffer) => { stderr += b.toString(); });
    c.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
    c.on('error', (e) => resolve({ code: 1, stdout, stderr: e.message }));
  });
  const lines = res.stdout.split('\n').filter((l) => l && !l.startsWith('#'));
  const pick = lines.find((l) => l.includes('ssh-ed25519')) ?? lines.find((l) => l.includes('ecdsa')) ?? lines[0];
  if (!pick) return { key: null, fingerprint: null, error: res.stderr.trim() || 'No host key received.' };
  const parts = pick.split(/\s+/);
  const key = `${parts[1]} ${parts[2]}`;
  const fp = await new Promise<string | null>((resolve) => {
    const c = spawn('ssh-keygen', ['-lf', '-']);
    let out = '';
    c.stdout.on('data', (b: Buffer) => { out += b.toString(); });
    c.on('close', () => resolve(out.split(/\s+/)[1] ?? null));
    c.on('error', () => resolve(null));
    c.stdin.end(`x ${key}\n`);
  });
  return { key, fingerprint: fp, error: null };
}

export function writeKnownHosts(server: Server, key: string): void {
  const host = server.port === 22 ? server.ip : `[${server.ip}]:${server.port}`;
  writeFileSync(knownHostsPath(server), `${host} ${key}\n`, { mode: 0o600 });
}
