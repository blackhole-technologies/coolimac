// The local engine: a Docker Engine inside its own Apple `container` machine (one small Linux VM with its own
// kernel and disk). No folder of the Mac is mounted into it, the engine listens on its own unix socket only,
// and coolify-macos reaches it with `container exec`. Docker Desktop is never looked for or used.
// Tested on container 1.5.0 (docs/audits/2026-11-26-gittube-fit-what-could-be-done.md).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

/** Pinned engine image; override with COOLIFY_ENGINE_IMAGE. */
export const ENGINE_IMAGE = 'docker:29.10.1-dind';
/** Where the machine keeps coolify's files (its own volume, not a Mac folder). */
export const ENGINE_DATA_ROOT = '/data/coolify';

// dockerd needs to write /proc/sys/net (ip_forward), which the machine mounts read-only. Passing `dockerd`
// explicitly keeps the image's entrypoint from adding a TCP listener: the engine has its unix socket only.
const ENGINE_START = 'mount -o remount,rw /proc/sys && exec dockerd-entrypoint.sh dockerd';

export function engineName(): string { return process.env.COOLIFY_ENGINE_NAME ?? 'coolify-macos-engine'; }
export function engineUri(): string { return `container://${engineName()}`; }

export function containerBin(): string {
  if (process.env.COOLIFY_CONTAINER_BIN) return process.env.COOLIFY_CONTAINER_BIN;
  return ['/opt/homebrew/bin/container', '/usr/local/bin/container'].find((p) => existsSync(p)) ?? 'container';
}

/** argv for running `command` with the machine's own /bin/sh. The Mac's shell is never involved. */
export function engineExecArgs(command: string, opts: { tty?: boolean } = {}): string[] {
  return ['exec', '-i', ...(opts.tty ? ['-t'] : []), engineName(), 'sh', '-c', command];
}

interface CliResult { code: number; stdout: string; stderr: string; }

function cli(args: string[], timeoutMs = 60000): Promise<CliResult> {
  return new Promise((resolve) => {
    const child = spawn(containerBin(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    const timer = setTimeout(() => { stderr += `\ncontainer ${args[0]} timed out after ${timeoutMs} ms.`; child.kill('SIGKILL'); }, timeoutMs);
    child.stdout.on('data', (b: Buffer) => { stdout += b.toString(); });
    child.stderr.on('data', (b: Buffer) => { stderr += b.toString(); });
    child.on('error', (e) => { stderr += e.message; });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
  });
}

const lastLine = (r: CliResult): string => (r.stderr || r.stdout).trim().split('\n').pop() ?? '';

export type EngineState = 'running' | 'stopped' | 'missing' | 'service-off' | 'no-tool';

export async function engineState(): Promise<{ state: EngineState; address: string | null }> {
  const r = await cli(['inspect', engineName()]);
  const text = r.stdout + r.stderr;
  if (/ENOENT/.test(r.stderr)) return { state: 'no-tool', address: null };
  if (/container system start|XPC connection error/.test(text)) return { state: 'service-off', address: null };
  try {
    const doc = (JSON.parse(r.stdout) as Array<{ status?: { state?: string; networks?: Array<{ ipv4Address?: string }> } }>)[0];
    if (!doc) return { state: 'missing', address: null };
    const address = doc.status?.networks?.[0]?.ipv4Address?.split('/')[0] ?? null;
    return { state: doc.status?.state === 'running' ? 'running' : 'stopped', address };
  } catch { return { state: 'missing', address: null }; }
}

async function ensureVolume(name: string): Promise<string | null> {
  const have = await cli(['volume', 'inspect', name]);
  if (have.code === 0 && have.stdout.includes(name) && !/not found/i.test(have.stdout + have.stderr)) return null;
  const made = await cli(['volume', 'create', name]);
  return made.code === 0 ? null : `Could not create volume ${name}: ${lastLine(made)}`;
}

async function engineAnswers(): Promise<boolean> {
  const r = await cli(engineExecArgs("docker version --format '{{.Server.Version}}'").filter((a) => a !== '-i'), 20000);
  return r.code === 0 && r.stdout.trim().length > 0;
}

export interface EngineReport { ok: boolean; lines: string[]; }

let inFlight: Promise<EngineReport> | null = null;

/** Makes sure the machine exists, is running and its Docker Engine answers. Safe to call often; calls share one run. */
export function ensureEngine(): Promise<EngineReport> {
  inFlight ??= bringUp().finally(() => { inFlight = null; });
  return inFlight;
}

async function bringUp(): Promise<EngineReport> {
  const lines: string[] = [];
  const fail = (line: string): EngineReport => { lines.push(line); return { ok: false, lines }; };
  const name = engineName();
  let { state } = await engineState();
  if (state === 'no-tool') return fail("Apple's `container` tool was not found. Install it from https://github.com/apple/container/releases and try again.");
  if (state === 'service-off') {
    lines.push('Starting the container service.');
    const started = await cli(['system', 'start', '--enable-kernel-install'], 300000);
    if (started.code !== 0) return fail(`The container service did not start: ${lastLine(started)}`);
    ({ state } = await engineState());
  }
  if (state === 'missing') {
    for (const v of [`${name}-docker`, `${name}-data`]) {
      const err = await ensureVolume(v);
      if (err) return fail(err);
    }
    const image = process.env.COOLIFY_ENGINE_IMAGE ?? ENGINE_IMAGE;
    lines.push(`Creating the engine machine ${name} from ${image} (the first start downloads the image).`);
    const made = await cli([
      'run', '-d', '--name', name,
      '-c', process.env.COOLIFY_ENGINE_CPUS ?? '4', '-m', process.env.COOLIFY_ENGINE_MEMORY ?? '6G',
      '--cap-add', 'ALL', // inside the machine's own kernel; dockerd cannot start without them
      '-v', `${name}-docker:/var/lib/docker`, '-v', `${name}-data:/data`,
      '--entrypoint', 'sh', image, '-c', ENGINE_START,
    ], 900000);
    if (made.code !== 0) return fail(`The engine machine could not be created: ${lastLine(made)}`);
  } else if (state === 'stopped') {
    lines.push(`Starting the engine machine ${name}.`);
    const started = await cli(['start', name], 120000);
    if (started.code !== 0) return fail(`The engine machine did not start: ${lastLine(started)}`);
  }
  for (let i = 0; i < 90; i++) {
    if (await engineAnswers()) { lines.push(`Engine machine ${name}: running.`); return { ok: true, lines }; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return fail(`The Docker Engine inside ${name} did not answer within 90 seconds.`);
}
