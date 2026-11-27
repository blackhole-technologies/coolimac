// Private keys, servers, settings, validation and destinations (R-5…R-9, R-3).
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ctx } from './context.ts';
import { decrypt, encrypt } from './crypto.ts';
import { emit } from './events.ts';
import { ensureEngine, machineEnabled } from './machine.ts';
import { dropConnection, isPlaceholderIp, q, run, scanHostKey, writeKnownHosts } from './shell.ts';
import { HttpError } from './teams.ts';
import { upsertEnv } from './envvars.ts';
import type { Destination, PrivateKey, Server, ServerSetting } from './types.ts';

// ---------- private keys (R-8)

function runTool(cmd: string, args: string[], input?: string): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const c = spawn(cmd, args);
    let out = ''; let err = '';
    c.stdout.on('data', (b: Buffer) => { out += b.toString(); });
    c.stderr.on('data', (b: Buffer) => { err += b.toString(); });
    c.on('close', (code) => resolve({ code: code ?? 1, out, err }));
    c.on('error', (e) => resolve({ code: 1, out, err: e.message }));
    if (input !== undefined) c.stdin.end(input); else c.stdin.end();
  });
}

export async function deriveKeyInfo(privateKey: string): Promise<{ public_key: string; fingerprint: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'coolify-key-'));
  try {
    const p = join(dir, 'k');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(p, privateKey.endsWith('\n') ? privateKey : privateKey + '\n', { mode: 0o600 });
    const pub = await runTool('ssh-keygen', ['-y', '-f', p]);
    if (pub.code !== 0) throw new HttpError(422, 'Invalid private key.');
    const fp = await runTool('ssh-keygen', ['-lf', '-'], pub.out);
    return { public_key: pub.out.trim(), fingerprint: fp.out.split(/\s+/)[1] ?? '' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function generatePrivateKey(type: 'ed25519' | 'rsa' = 'ed25519'): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'coolify-key-'));
  try {
    const p = join(dir, 'k');
    const args = ['-q', '-N', '', '-C', 'coolify-generated-ssh-key', '-f', p, '-t', type];
    if (type === 'rsa') args.push('-b', '4096');
    const r = await runTool('ssh-keygen', args);
    if (r.code !== 0) throw new Error(r.err);
    return readFileSync(p, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function createPrivateKey(teamId: number, input: { name: string; description?: string | null; private_key?: string | null; type?: 'ed25519' | 'rsa'; is_git_related?: boolean }): Promise<PrivateKey> {
  if (!input.name?.trim()) throw new HttpError(422, 'The name field is required.');
  const pk = input.private_key?.trim() ? input.private_key.trim() + '\n' : await generatePrivateKey(input.type ?? 'ed25519');
  const info = await deriveKeyInfo(pk);
  return ctx().store.insert('private_keys', {
    name: input.name.trim(), description: input.description ?? null, private_key: encrypt(pk), public_key: info.public_key,
    fingerprint: info.fingerprint, is_git_related: !!input.is_git_related, team_id: teamId,
  });
}

export function privateKeyPlain(k: PrivateKey): string { return decrypt(k.private_key); }

// ---------- servers (R-5)

export function settingsOf(server: Server): ServerSetting {
  const s = ctx().store.all('server_settings').find((x) => x.server_id === server.id);
  if (!s) throw new Error(`settings missing for server ${server.uuid}`);
  return s;
}

function defaultSettings(serverId: number): Omit<ServerSetting, 'id' | 'uuid' | 'created_at' | 'updated_at'> {
  return {
    server_id: serverId,
    // Upstream's column default is unknown (unk_bcb797030a0db68b448b4c9fba6d2e2114b2c887eb88f67404359cebc16b7d0a); design choice 2 (R-16).
    concurrent_builds: 2,
    deployment_queue_limit: null, // null → 25 at admission (R-14)
    dynamic_timeout: 3600,
    is_reachable: false,
    is_usable: false,
    force_disabled: false,
    is_build_server: false,
    is_swarm_manager: false,
    ssh_host_key: null,
    ssh_host_key_pending: null,
    ssh_host_key_fingerprint: null,
    ssh_host_key_pending_fingerprint: null,
    docker_cleanup_threshold: 80,
    docker_cleanup_frequency: '0 0 * * *',
    wildcard_domain: null,
    docker_version: null,
    docker_compose_version: null,
  };
}

export interface ServerInput {
  name: string; description?: string | null; ip: string; port?: number; user?: string; private_key_id?: number | null;
  is_build_server?: boolean; proxy_type?: 'TRAEFIK' | 'CADDY' | 'NONE';
  is_localhost?: boolean; docker_host?: string | null; data_root?: string; id?: number; uuid?: string;
}

/** Creates a server with its settings, default destination, proxy defaults and server variables in one operation (R-5). */
export function createServer(teamId: number, input: ServerInput): Server {
  if (!input.name?.trim()) throw new HttpError(422, 'The name field is required.');
  if (!input.ip?.trim()) throw new HttpError(422, 'The ip field is required.');
  const { store } = ctx();
  return store.tx(() => {
    const server = store.insert('servers', {
      ...(input.id !== undefined ? { id: input.id } : {}),
      ...(input.uuid ? { uuid: input.uuid } : {}),
      name: input.name.trim(), description: input.description ?? null, ip: input.ip.trim(), port: input.port ?? 22, user: input.user ?? 'root',
      private_key_id: input.private_key_id ?? null, team_id: teamId,
      proxy: { type: input.proxy_type ?? 'TRAEFIK', status: 'exited', redirect_enabled: true, redirect_url: null, force_stop: false },
      validation_logs: null, unreachable_count: 0, is_localhost: !!input.is_localhost, docker_host: input.docker_host ?? null,
      data_root: input.data_root ?? '/data/coolify',
    });
    store.insert('server_settings', { ...defaultSettings(server.id), is_build_server: !!input.is_build_server, ...(input.id !== undefined ? { id: input.id } : {}) });
    const settings = settingsOf(server);
    const network = settings.is_swarm_manager ? 'coolify-overlay' : 'coolify';
    store.insert('destinations', { ...(input.id !== undefined ? { id: input.id } : {}), name: network, network, server_id: server.id });
    upsertEnv('server', server.id, { key: 'COOLIFY_SERVER_UUID', value: server.uuid, is_literal: true, is_shared: true });
    upsertEnv('server', server.id, { key: 'COOLIFY_SERVER_NAME', value: server.name, is_literal: true, is_shared: true });
    return server;
  });
}

export async function updateServer(server: Server, patch: Partial<Pick<Server, 'name' | 'description' | 'ip' | 'port' | 'user' | 'private_key_id'>>): Promise<Server> {
  const connectionChanged = (patch.ip !== undefined && patch.ip !== server.ip) || (patch.port !== undefined && patch.port !== server.port) || (patch.user !== undefined && patch.user !== server.user);
  if (connectionChanged) await dropConnection(server); // R-5
  const updated = ctx().store.update('servers', server.id, patch);
  if (patch.name !== undefined) upsertEnv('server', server.id, { key: 'COOLIFY_SERVER_NAME', value: updated.name, is_literal: true, is_shared: true });
  return updated;
}

export function deleteServer(server: Server): void {
  if (server.is_localhost) throw new HttpError(400, 'Local server cannot be deleted.');
  const { store } = ctx();
  const dests = store.where('destinations', (d) => d.server_id === server.id).map((d) => d.id);
  const used = store.all('applications').some((a) => dests.includes(a.destination_id)) || store.all('databases').some((a) => dests.includes(a.destination_id)) || store.all('services').some((s) => s.server_id === server.id);
  if (used) throw new HttpError(400, 'Server has resources, so you need to delete them before.');
  store.tx(() => {
    for (const id of dests) store.delete('destinations', id);
    for (const s of store.where('server_settings', (x) => x.server_id === server.id)) store.delete('server_settings', s.id);
    for (const v of store.where('environment_variables', (x) => x.owner_type === 'server' && x.owner_id === server.id)) store.delete('environment_variables', v.id);
    store.delete('servers', server.id);
  });
}

function setReachable(server: Server, reachable: boolean): void {
  const s = settingsOf(server);
  if (s.is_reachable !== reachable) {
    ctx().store.update('server_settings', s.id, { is_reachable: reachable });
    emit(server.team_id, 'ServerReachabilityChanged', { server_uuid: server.uuid, is_reachable: reachable });
  }
  ctx().store.update('servers', server.id, { unreachable_count: reachable ? 0 : server.unreachable_count + 1 });
}

/** SRV validateConnection (R-6). */
export async function validateConnection(server: Server): Promise<{ uptime: boolean; error: string | null }> {
  const s = settingsOf(server);
  if (isPlaceholderIp(server.ip) || s.force_disabled) return { uptime: false, error: 'Server skipped.' };
  if (!server.is_localhost) {
    const scanned = await scanHostKey(server);
    if (!scanned.key) {
      setReachable(server, false);
      return { uptime: false, error: scanned.error };
    }
    if (!s.ssh_host_key) {
      ctx().store.update('server_settings', s.id, { ssh_host_key: scanned.key, ssh_host_key_fingerprint: scanned.fingerprint, ssh_host_key_pending: null, ssh_host_key_pending_fingerprint: null });
    } else if (s.ssh_host_key !== scanned.key) {
      // A different host key is stored as pending; it never replaces the pinned key by itself.
      ctx().store.update('server_settings', s.id, { ssh_host_key_pending: scanned.key, ssh_host_key_pending_fingerprint: scanned.fingerprint });
      setReachable(server, false);
      return { uptime: false, error: `Host key verification failed: the server presented ${scanned.fingerprint}, which does not match the trusted key ${s.ssh_host_key_fingerprint}. Trust the new key on the server page if this change is expected.` };
    }
    writeKnownHosts(server, settingsOf(server).ssh_host_key!);
  }
  if (server.is_localhost && !ctx().fake && !machineEnabled()) {
    setReachable(server, false);
    return { uptime: false, error: 'The Linux machine is switched off. This app runs repos directly on this Mac (Try a repo). Set COOLIFY_ENGINE=machine to use the machine for Docker-based apps.' };
  }
  if (server.is_localhost && !ctx().fake) {
    // The localhost server is the engine machine: create or start it before talking to it.
    const engine = await ensureEngine();
    if (!engine.ok) {
      setReachable(server, false);
      return { uptime: false, error: engine.lines.join(' ') };
    }
  }
  // One `ls /` with a fresh connection and no retries.
  const res = await run(server, 'ls /', { fresh: true, timeoutMs: 30000 });
  if (res.code !== 0) {
    setReachable(server, false);
    return { uptime: false, error: (res.stderr || res.stdout).trim() || `Exit code ${res.code}` };
  }
  setReachable(server, true);
  return { uptime: true, error: null };
}

export function trustPendingHostKey(server: Server): void {
  const s = settingsOf(server);
  if (!s.ssh_host_key_pending) throw new HttpError(400, 'There is no pending host key.');
  ctx().store.update('server_settings', s.id, { ssh_host_key: s.ssh_host_key_pending, ssh_host_key_fingerprint: s.ssh_host_key_pending_fingerprint, ssh_host_key_pending: null, ssh_host_key_pending_fingerprint: null });
}

export function resetHostKey(server: Server): void {
  const s = settingsOf(server);
  ctx().store.update('server_settings', s.id, { ssh_host_key: null, ssh_host_key_fingerprint: null, ssh_host_key_pending: null, ssh_host_key_pending_fingerprint: null });
}

function majorVersion(v: string): number { return Number(v.trim().split('.')[0]) || 0; }

/** Full validation: connection, then Docker Engine >= 24 and Compose; usable only with both (R-6). */
export async function validateServer(server: Server): Promise<{ uptime: boolean; error: string | null; is_usable: boolean; docker_version: string | null; docker_compose_version: string | null; logs: string }> {
  const lines: string[] = [];
  const conn = await validateConnection(server);
  if (!conn.uptime) {
    lines.push(`Connection: ${conn.error}`);
    ctx().store.update('servers', server.id, { validation_logs: lines.join('\n') });
    return { ...conn, is_usable: false, docker_version: null, docker_compose_version: null, logs: lines.join('\n') };
  }
  lines.push('Connection: ok.');
  const dv = await run(server, "docker version --format '{{.Server.Version}}'", { timeoutMs: 30000 });
  const dockerVersion = dv.code === 0 ? dv.stdout.trim() : null;
  const cv = await run(server, "docker compose version --short", { timeoutMs: 30000 });
  const composeVersion = cv.code === 0 ? cv.stdout.trim() : null;
  if (!dockerVersion) lines.push(`Docker Engine: not found (${(dv.stderr || dv.stdout).trim().split('\n')[0]}). Install Docker Engine 24 or newer.`);
  else if (majorVersion(dockerVersion) < 24) lines.push(`Docker Engine: ${dockerVersion} is too old. Version 24 or newer is required.`);
  else lines.push(`Docker Engine: ${dockerVersion}.`);
  lines.push(composeVersion ? `Docker Compose: ${composeVersion}.` : 'Docker Compose: not found.');
  const usable = !!dockerVersion && majorVersion(dockerVersion) >= 24 && !!composeVersion;
  if (usable) {
    await run(server, `mkdir -p ${['applications', 'databases', 'services', 'backups', 'proxy/dynamic', 'ssh/keys'].map((d) => q(`${server.data_root}/${d}`)).join(' ')}`);
    for (const d of ctx().store.where('destinations', (x) => x.server_id === server.id)) await ensureNetwork(server, d.network);
  }
  const s = settingsOf(server);
  ctx().store.update('server_settings', s.id, { is_usable: usable, docker_version: dockerVersion, docker_compose_version: composeVersion });
  ctx().store.update('servers', server.id, { validation_logs: lines.join('\n') });
  return { uptime: true, error: usable ? null : lines.slice(1).join(' '), is_usable: usable, docker_version: dockerVersion, docker_compose_version: composeVersion, logs: lines.join('\n') };
}

/** SRV isFunctional (R-7). */
export function isFunctional(server: Server): boolean {
  const s = settingsOf(server);
  return s.is_reachable && s.is_usable && !s.force_disabled && !isPlaceholderIp(server.ip);
}

/** isFunctionalAfterRecheck: one live re-check when not functional (JOB). */
export async function isFunctionalAfterRecheck(server: Server): Promise<boolean> {
  if (isFunctional(server)) return true;
  await validateServer(server);
  return isFunctional(ctx().store.get('servers', server.id)!);
}

// ---------- destinations (R-9)

export const NETWORK_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export async function ensureNetwork(server: Server, network: string): Promise<void> {
  await run(server, `docker network inspect ${q(network)} >/dev/null 2>&1 || docker network create --attachable ${q(network)} >/dev/null`);
  await run(server, `docker network connect ${q(network)} coolify-proxy >/dev/null 2>&1 || true`);
}

export async function createDestination(server: Server, name: string, network: string): Promise<Destination> {
  if (!NETWORK_NAME.test(network ?? '')) throw new HttpError(422, 'Invalid network name. It must start with an alphanumeric character and contain only alphanumerics, dots, dashes and underscores.');
  const { store } = ctx();
  if (store.all('destinations').some((d) => d.server_id === server.id && d.network === network)) throw new HttpError(409, 'Network already added to this server.');
  const d = store.insert('destinations', { name: name?.trim() || network, network, server_id: server.id });
  if (isFunctional(server)) await ensureNetwork(server, network);
  return d;
}

export function deleteDestination(d: Destination): void {
  const { store } = ctx();
  if (store.all('applications').some((a) => a.destination_id === d.id) || store.all('databases').some((a) => a.destination_id === d.id) || store.all('services').some((a) => a.destination_id === d.id)) {
    throw new HttpError(400, 'Destination has resources.');
  }
  store.delete('destinations', d.id);
}

export function localhostServer(): Server {
  const s = ctx().store.all('servers').find((x) => x.is_localhost);
  if (!s) throw new Error('localhost server missing');
  return s;
}
