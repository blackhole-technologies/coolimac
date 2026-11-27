// The local engine: a Docker Engine inside its own Apple `container` machine (one small Linux VM with its own
// kernel and disk). No folder of the Mac is mounted into it, the engine listens on its own unix socket only,
// and coolify-macos reaches it with `container exec`. Docker Desktop is never looked for or used.
// The machine sits on an internal network of its own: no route to the internet or the local network. Its one way
// out is the relay (relay.ts), which passes HTTPS and HTTP to public addresses only (step D).
// Tested on container 1.5.0 (docs/audits/2026-11-26-gittube-fit-what-could-be-done.md).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { relayPorts, startRelay, type RelayPorts } from './relay.ts';

/** Pinned engine image; override with COOLIFY_ENGINE_IMAGE. */
export const ENGINE_IMAGE = 'docker:29.10.1-dind';
/** Where the machine keeps coolify's files (its own volume, not a Mac folder). */
export const ENGINE_DATA_ROOT = '/data/coolify';

// dockerd needs to write /proc/sys/net (ip_forward), which the machine mounts read-only. Passing `dockerd`
// explicitly keeps the image's entrypoint from adding a TCP listener: the engine has its unix socket only.
// The machine's link has a smaller packet size (MTU 1280) than Docker's default (1500). Containers that send
// larger packets than the link carries make large downloads crawl, so every Docker network takes the link's size.
const ENGINE_START = 'mount -o remount,rw /proc/sys && MTU=$(cat /sys/class/net/eth0/mtu) && exec dockerd-entrypoint.sh dockerd --mtu $MTU --default-network-opt bridge=com.docker.network.driver.mtu=$MTU';

export function engineName(): string { return process.env.COOLIFY_ENGINE_NAME ?? 'coolify-macos-engine'; }
export function engineUri(): string { return `container://${engineName()}`; }
/** The Linux machine is off unless it is asked for: the app runs repos directly on this Mac (native.ts). COOLIFY_ENGINE=machine turns it on. */
export function machineEnabled(): boolean { return process.env.COOLIFY_ENGINE === 'machine'; }
/** Sealed (the default): internal network plus the relay. COOLIFY_ENGINE_NETWORK=open puts the machine on the tool's default network instead. */
export function engineSealed(): boolean { return process.env.COOLIFY_ENGINE_NETWORK !== 'open'; }
function networkName(): string { return engineSealed() ? `${engineName()}-net` : 'default'; }

export function containerBin(): string {
  if (process.env.COOLIFY_CONTAINER_BIN) return process.env.COOLIFY_CONTAINER_BIN;
  return ['/opt/homebrew/bin/container', '/usr/local/bin/container'].find((p) => existsSync(p)) ?? 'container';
}

/** argv for running `command` with the machine's own /bin/sh. The Mac's shell is never involved. */
export function engineExecArgs(command: string, opts: { tty?: boolean } = {}): string[] {
  return ['exec', '-i', ...(opts.tty ? ['-t'] : []), engineName(), 'sh', '-c', command];
}

interface CliResult { code: number; stdout: string; stderr: string; }

function cli(args: string[], timeoutMs = 60000, input?: string): Promise<CliResult> {
  return new Promise((resolve) => {
    const child = spawn(containerBin(), args, { stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    if (input !== undefined) child.stdin!.end(input);
    let stdout = ''; let stderr = '';
    const timer = setTimeout(() => { stderr += `\ncontainer ${args[0]} timed out after ${timeoutMs} ms.`; child.kill('SIGKILL'); }, timeoutMs);
    child.stdout!.on('data', (b: Buffer) => { stdout += b.toString(); });
    child.stderr!.on('data', (b: Buffer) => { stderr += b.toString(); });
    child.on('error', (e) => { stderr += e.message; });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
  });
}

const lastLine = (r: CliResult): string => (r.stderr || r.stdout).trim().split('\n').pop() ?? '';

export type EngineState = 'running' | 'stopped' | 'missing' | 'service-off' | 'no-tool';

export async function engineState(): Promise<{ state: EngineState; address: string | null; network: string | null }> {
  const r = await cli(['inspect', engineName()]);
  const text = r.stdout + r.stderr;
  if (/ENOENT/.test(r.stderr)) return { state: 'no-tool', address: null, network: null };
  if (/container system start|XPC connection error/.test(text)) return { state: 'service-off', address: null, network: null };
  try {
    const doc = (JSON.parse(r.stdout) as Array<{ configuration?: { networks?: Array<{ network?: string }> }; status?: { state?: string; networks?: Array<{ ipv4Address?: string }> } }>)[0];
    if (!doc) return { state: 'missing', address: null, network: null };
    const address = doc.status?.networks?.[0]?.ipv4Address?.split('/')[0] ?? null;
    return { state: doc.status?.state === 'running' ? 'running' : 'stopped', address, network: doc.configuration?.networks?.[0]?.network ?? null };
  } catch { return { state: 'missing', address: null, network: null }; }
}

/** The internal network's gateway address on this Mac; the network is made when it does not exist. */
async function ensureNetwork(): Promise<{ gateway: string } | { error: string }> {
  const name = networkName();
  let r = await cli(['network', 'inspect', name]);
  if (r.code !== 0 || /not found/i.test(r.stdout + r.stderr)) {
    const made = await cli(['network', 'create', '--internal', name]);
    if (made.code !== 0) return { error: `Could not create the internal network ${name}: ${lastLine(made)}` };
    r = await cli(['network', 'inspect', name]);
  }
  try {
    const doc = (JSON.parse(r.stdout) as Array<{ configuration?: { mode?: string }; status?: { ipv4Gateway?: string } }>)[0]!;
    if (doc.configuration?.mode !== 'hostOnly') return { error: `The network ${name} exists but is not internal. Remove it and try again.` };
    if (!doc.status?.ipv4Gateway) return { error: `The network ${name} has no gateway address.` };
    return { gateway: doc.status.ipv4Gateway };
  } catch { return { error: `Could not read the network ${name}.` }; }
}

const FORWARD_TLS = 15443;
const FORWARD_HTTP = 15080;
const PRIVATE_RANGES = '0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16 224.0.0.0/4 240.0.0.0/4';

/**
 * The rules inside the machine. COOLIFY_SEAL points outbound HTTPS, HTTP and DNS at the relay. COOLIFY_GUARD
 * refuses everything else that would leave towards this Mac or a private range. The first is what makes the
 * internet work at all; the second is a courtesy that a program with root in the machine could remove, which is
 * why the report of what this Mac exposes exists (exposure.ts).
 */
export function sealScript(p: RelayPorts): string {
  return `set -e
GW=${p.address}; TLS=${p.tls}; HTTP=${p.http}; DNS=${p.dns}
iptables -t nat -N COOLIFY_SEAL 2>/dev/null || iptables -t nat -F COOLIFY_SEAL
iptables -t nat -A COOLIFY_SEAL -p udp -d $GW --dport 53 -j DNAT --to-destination $GW:$DNS
for n in ${PRIVATE_RANGES}; do iptables -t nat -A COOLIFY_SEAL -d $n -j RETURN; done
iptables -t nat -A COOLIFY_SEAL -p tcp --dport 443 -j DNAT --to-destination $GW:$TLS
iptables -t nat -A COOLIFY_SEAL -p tcp --dport 80 -j DNAT --to-destination $GW:$HTTP
iptables -t nat -C OUTPUT -j COOLIFY_SEAL 2>/dev/null || iptables -t nat -I OUTPUT -j COOLIFY_SEAL
# Containers reach the relay through two forwarders in the machine itself. Sent straight on to a container, the
# relay's traffic crawls (measured: 70 MB in 116 s, against 5 s through a forwarder); ended at the machine it is fast.
iptables -t nat -N COOLIFY_SEAL_FWD 2>/dev/null || iptables -t nat -F COOLIFY_SEAL_FWD
iptables -t nat -A COOLIFY_SEAL_FWD -p udp -d $GW --dport 53 -j DNAT --to-destination $GW:$DNS
for n in ${PRIVATE_RANGES}; do iptables -t nat -A COOLIFY_SEAL_FWD -d $n -j RETURN; done
command -v socat >/dev/null 2>&1 || apk add --no-cache socat >/dev/null 2>&1 || true
if command -v socat >/dev/null 2>&1; then
  for f in /run/coolify-fwd-tls.pid /run/coolify-fwd-http.pid; do [ -f $f ] && kill "$(cat $f)" 2>/dev/null || true; done
  setsid socat TCP-LISTEN:${FORWARD_TLS},fork,reuseaddr TCP:$GW:$TLS >/dev/null 2>&1 & echo $! > /run/coolify-fwd-tls.pid
  setsid socat TCP-LISTEN:${FORWARD_HTTP},fork,reuseaddr TCP:$GW:$HTTP >/dev/null 2>&1 & echo $! > /run/coolify-fwd-http.pid
  iptables -t nat -A COOLIFY_SEAL_FWD -p tcp --dport 443 -j REDIRECT --to-ports ${FORWARD_TLS}
  iptables -t nat -A COOLIFY_SEAL_FWD -p tcp --dport 80 -j REDIRECT --to-ports ${FORWARD_HTTP}
else
  iptables -t nat -A COOLIFY_SEAL_FWD -p tcp --dport 443 -j DNAT --to-destination $GW:$TLS
  iptables -t nat -A COOLIFY_SEAL_FWD -p tcp --dport 80 -j DNAT --to-destination $GW:$HTTP
fi
iptables -t nat -D PREROUTING -j COOLIFY_SEAL 2>/dev/null || true
iptables -t nat -C PREROUTING -j COOLIFY_SEAL_FWD 2>/dev/null || iptables -t nat -I PREROUTING -j COOLIFY_SEAL_FWD
iptables -N COOLIFY_GUARD 2>/dev/null || iptables -F COOLIFY_GUARD
iptables -A COOLIFY_GUARD -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
iptables -A COOLIFY_GUARD -d $GW -p tcp --dport $TLS -j RETURN
iptables -A COOLIFY_GUARD -d $GW -p tcp --dport $HTTP -j RETURN
iptables -A COOLIFY_GUARD -d $GW -p udp --dport $DNS -j RETURN
for n in ${PRIVATE_RANGES}; do iptables -A COOLIFY_GUARD -d $n -j REJECT; done
iptables -C OUTPUT -o eth0 -j COOLIFY_GUARD 2>/dev/null || iptables -I OUTPUT -o eth0 -j COOLIFY_GUARD
iptables -C DOCKER-USER -o eth0 -j COOLIFY_GUARD 2>/dev/null || iptables -I DOCKER-USER -o eth0 -j COOLIFY_GUARD
`;
}

/** Starts the relay on the gateway address and points the machine at it. Safe to repeat. */
async function seal(gateway: string): Promise<string | null> {
  let ports: RelayPorts;
  try { ports = await startRelay(gateway); } catch (e) { return `The relay could not listen on ${gateway}: ${e instanceof Error ? e.message : String(e)}`; }
  const r = await cli(['exec', '-i', engineName(), 'sh'], 30000, sealScript(ports));
  return r.code === 0 ? null : `The network rules could not be set in the machine: ${lastLine(r)}`;
}

/** True when the machine's rules still point at the relay's current ports (they are lost when the machine restarts). */
async function sealInPlace(): Promise<boolean> {
  const p = relayPorts();
  if (!p) return false;
  const r = await cli(['exec', engineName(), 'sh', '-c', 'iptables -t nat -S COOLIFY_SEAL 2>/dev/null; iptables -S COOLIFY_GUARD 2>/dev/null; if command -v socat >/dev/null 2>&1; then kill -0 "$(cat /run/coolify-fwd-tls.pid 2>/dev/null)" 2>/dev/null && echo forwarders-ok; else echo forwarders-ok; fi'], 15000);
  return r.stdout.includes(`${p.address}:${p.tls}`) && r.stdout.includes('COOLIFY_GUARD -d') && r.stdout.includes('forwarders-ok');
}

let watch: NodeJS.Timeout | null = null;
/** Puts the rules back within a minute if the machine was restarted behind the app's back. */
export function startSealWatch(): void {
  if (watch || !engineSealed()) return;
  watch = setInterval(() => { void (async () => {
    const p = relayPorts();
    if (!p || inFlight) return;
    if ((await engineState()).state === 'running' && !(await sealInPlace())) await seal(p.address);
  })().catch(() => undefined); }, 60000);
  watch.unref();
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
  let { state, network } = await engineState();
  if (state === 'no-tool') return fail("Apple's `container` tool was not found. Install it from https://github.com/apple/container/releases and try again.");
  if (state === 'service-off') {
    lines.push('Starting the container service.');
    const started = await cli(['system', 'start', '--enable-kernel-install'], 300000);
    if (started.code !== 0) return fail(`The container service did not start: ${lastLine(started)}`);
    ({ state, network } = await engineState());
  }
  let gateway: string | null = null;
  if (engineSealed()) {
    const net = await ensureNetwork();
    if ('error' in net) return fail(net.error);
    gateway = net.gateway;
  }
  if (state !== 'missing' && network !== networkName()) {
    // The machine was made for another network setting. Its images and files are in its two volumes, so the
    // machine itself is made again on the right network and picks them up.
    lines.push(`Moving the engine machine ${name} to the ${engineSealed() ? 'internal' : 'default'} network.`);
    if (state === 'running') await cli(['stop', name], 120000);
    const gone = await cli(['rm', name], 60000);
    if (gone.code !== 0) return fail(`The engine machine could not be replaced: ${lastLine(gone)}`);
    state = 'missing';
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
      ...(engineSealed() ? ['--network', networkName()] : []),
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
    if (await engineAnswers()) {
      if (gateway) {
        const err = await seal(gateway);
        if (err) return fail(err);
        lines.push(`Engine machine ${name}: running, sealed. Its way out is the relay on ${gateway}.`);
      } else lines.push(`Engine machine ${name}: running on the open network.`);
      return { ok: true, lines };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return fail(`The Docker Engine inside ${name} did not answer within 90 seconds.`);
}
