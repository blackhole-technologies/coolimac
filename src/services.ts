// One-click services from Compose templates (R-26).
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { ctx } from './context.ts';
import { defaultLabels, parseDomains, slug, toComposeLabels, traefikLabels } from './docker.ts';
import { emit } from './events.ts';
import { newId, randomPassword } from './ids.ts';
import { envsOf, formatDotenv, plainValue, upsertEnv } from './envvars.ts';
import { settingsOf } from './servers.ts';
import { q, run, writeRemoteFile } from './shell.ts';
import { HttpError } from './teams.ts';
import type { Destination, Environment, Server, Service, ServiceApplication } from './types.ts';

export interface Template {
  id: string;
  documentation: string | null;
  slogan: string | null;
  category: string | null;
  tags: string[];
  logo: string | null;
  port: string | null;
  compose: string;
}

const TEMPLATE_DIR = new URL('../templates/compose/', import.meta.url).pathname;

/** Parses the `# key: value` comment headers that precede a template's Compose body. */
export function parseTemplate(id: string, text: string): Template {
  const header: Record<string, string> = {};
  const lines = text.split('\n');
  let i = 0;
  for (; i < lines.length; i++) {
    const m = /^#\s*([a-z_]+):\s*(.*)$/.exec(lines[i]!);
    if (m) { header[m[1]!] = m[2]!.trim(); continue; }
    if (lines[i]!.trim() === '' || lines[i]!.startsWith('#')) continue;
    break;
  }
  return {
    id, documentation: header.documentation ?? null, slogan: header.slogan ?? null, category: header.category ?? null,
    tags: (header.tags ?? '').split(',').map((s) => s.trim()).filter(Boolean), logo: header.logo ?? null, port: header.port ?? null,
    compose: lines.slice(i).join('\n'),
  };
}

let cache: Template[] | null = null;
export function templates(): Template[] {
  if (cache) return cache;
  const list: Template[] = [];
  if (existsSync(TEMPLATE_DIR)) {
    for (const f of readdirSync(TEMPLATE_DIR).filter((x) => /\.ya?ml$/.test(x)).sort()) {
      list.push(parseTemplate(f.replace(/\.ya?ml$/, ''), readFileSync(join(TEMPLATE_DIR, f), 'utf8')));
    }
  }
  cache = list;
  return list;
}

const DB_IMAGES = /(postgres|mysql|mariadb|mongo|redis|keydb|dragonfly|clickhouse|valkey|supabase\/postgres)/i;

type ComposeService = { image?: string; environment?: string[] | Record<string, string | null>; labels?: string[] | Record<string, string>; networks?: unknown; container_name?: string; [k: string]: unknown };

function envEntries(env: ComposeService['environment']): Array<[string, string | null]> {
  if (!env) return [];
  if (Array.isArray(env)) return env.map((e) => { const i = e.indexOf('='); return i === -1 ? [e, null] : [e.slice(0, i), e.slice(i + 1)]; });
  return Object.entries(env).map(([k, v]) => [k, v === null || v === undefined ? null : String(v)]);
}

function baseHost(server: Server): string {
  const wildcard = settingsOf(server).wildcard_domain;
  if (wildcard) return new URL(/:\/\//.test(wildcard) ? wildcard : `http://${wildcard}`).hostname;
  return `${server.is_localhost ? '127.0.0.1' : server.ip}.sslip.io`;
}

/** Collects every magic variable name used in a compose text: SERVICE_(URL|FQDN|PASSWORD|USER|BASE64)_… */
export function magicVariables(compose: string): string[] {
  return [...new Set([...compose.matchAll(/SERVICE_(?:URL|FQDN|PASSWORD(?:_64)?|USER|BASE64(?:_64|_128)?|REALBASE64(?:_64)?)_[A-Z0-9_]+/g)].map((m) => m[0]))];
}

/** Value for one magic variable (generation details are inferred from upstream's naming). */
export function generateMagicValue(name: string, serviceUuid: string, server: Server): string {
  const url = /^SERVICE_(URL|FQDN)_([A-Z0-9]+?)(?:_(\d+))?$/.exec(name);
  if (url) {
    const host = `${url[2]!.toLowerCase()}-${serviceUuid}.${baseHost(server)}`;
    return url[1] === 'URL' ? `http://${host}` : host;
  }
  if (name.startsWith('SERVICE_PASSWORD_64_')) return randomPassword(64);
  if (name.startsWith('SERVICE_PASSWORD_')) return randomPassword(32);
  if (name.startsWith('SERVICE_USER_')) return randomPassword(16);
  if (/^SERVICE_(REAL)?BASE64_128_/.test(name)) return Buffer.from(randomPassword(96)).toString('base64').slice(0, 128);
  if (/^SERVICE_(REAL)?BASE64_64_/.test(name)) return Buffer.from(randomPassword(48)).toString('base64').slice(0, 64);
  if (/^SERVICE_(REAL)?BASE64_/.test(name)) return Buffer.from(randomPassword(24)).toString('base64').slice(0, 32);
  return randomPassword(32);
}

export function teamOfService(s: Service): number {
  const { store } = ctx();
  return store.get('projects', store.get('environments', s.environment_id)?.project_id)?.team_id ?? 0;
}

export function createService(environment: Environment, destination: Destination, input: { type?: string; name?: string; description?: string | null; docker_compose_raw?: string }): Service {
  const { store } = ctx();
  const server = store.get('servers', destination.server_id)!;
  let raw = input.docker_compose_raw ?? '';
  let type: string | null = null;
  if (input.type) {
    const t = templates().find((x) => x.id === input.type);
    if (!t) throw new HttpError(404, `Service type ${input.type} not found.`);
    raw = t.compose;
    type = t.id;
  }
  if (!raw.trim()) throw new HttpError(422, 'Either type or docker_compose_raw is required.');
  let doc: { services?: Record<string, ComposeService> };
  try { doc = parseYaml(raw) as typeof doc; } catch (e) { throw new HttpError(422, `Invalid Docker Compose file: ${e instanceof Error ? e.message : String(e)}`); }
  if (!doc?.services || typeof doc.services !== 'object') throw new HttpError(422, 'Docker Compose file has no services.');
  const uuid = newId();
  const applications: ServiceApplication[] = Object.entries(doc.services).map(([name, svc]) => {
    const urlVar = envEntries(svc.environment).map(([k, v]) => /^SERVICE_URL_[A-Z0-9_]+$/.test(k) ? k : (v ?? '').match(/SERVICE_URL_[A-Z0-9_]+/)?.[0]).find(Boolean) ?? null;
    const port = urlVar ? Number(/_(\d+)$/.exec(urlVar)?.[1] ?? '') || null : null;
    return { uuid: newId(), name, image: svc.image ?? null, fqdn: urlVar ? generateMagicValue(urlVar.replace(/_\d+$/, '') + (port ? `_${port}` : ''), uuid, server) : null, port, status: 'exited', is_database: DB_IMAGES.test(svc.image ?? '') };
  });
  const service = store.insert('services', {
    uuid, name: input.name?.trim() || (type ? `${type}-${uuid.slice(0, 6)}` : `service-${uuid.slice(0, 6)}`), description: input.description ?? null,
    environment_id: environment.id, server_id: server.id, destination_id: destination.id, service_type: type, docker_compose_raw: raw, docker_compose: null,
    status: 'exited', applications, connect_to_docker_network: false,
  });
  // Magic variables become generated, stored environment variables.
  for (const name of magicVariables(raw)) {
    const value = name.startsWith('SERVICE_URL_') || name.startsWith('SERVICE_FQDN_')
      ? (applications.find((a) => a.fqdn && name.includes(a.name.toUpperCase().replace(/[^A-Z0-9]/g, '')))?.fqdn ?? generateMagicValue(name, uuid, server))
      : generateMagicValue(name, uuid, server);
    const finalValue = name.startsWith('SERVICE_FQDN_') ? value.replace(/^https?:\/\//, '') : value;
    upsertEnv('service', service.id, { key: name, value: finalValue, is_literal: true });
  }
  // Plain `KEY=${VAR:-default}` / `KEY=value` entries are offered as editable variables too.
  for (const svc of Object.values(doc.services)) {
    for (const [k, v] of envEntries(svc.environment)) {
      if (k.startsWith('SERVICE_')) continue;
      const ref = /^\$\{([A-Z0-9_]+)(?::?-([^}]*))?\}$/.exec(v ?? '');
      if (ref && !ref[1]!.startsWith('SERVICE_') && !envsOf('service', service.id).some((e) => e.key === ref[1])) upsertEnv('service', service.id, { key: ref[1]!, value: ref[2] ?? '' });
    }
  }
  service.docker_compose = JSON.stringify(serviceCompose(store.get('services', service.id)!), null, 2);
  return store.update('services', service.id, { docker_compose: service.docker_compose });
}

/** The compose document deployed for a service: labels, names, networks and routing added. */
export function serviceCompose(service: Service): Record<string, unknown> {
  const { store } = ctx();
  const doc = parseYaml(service.docker_compose_raw) as { services: Record<string, ComposeService>; networks?: Record<string, unknown>; volumes?: Record<string, unknown> };
  const env = store.get('environments', service.environment_id)!;
  const project = store.get('projects', env.project_id)!;
  const server = store.get('servers', service.server_id)!;
  const network = store.get('destinations', service.destination_id)?.network ?? 'coolify';
  for (const [name, svc] of Object.entries(doc.services)) {
    const app = service.applications.find((a) => a.name === name);
    const labels = defaultLabels({ uuid: service.uuid, name: `${name}-${service.uuid}`, projectName: project.name, resourceName: service.name, environment: env.name, type: 'service', subType: app?.is_database ? 'database' : 'application', subUuid: app?.uuid ?? null, subName: name });
    if (app?.fqdn && server.proxy.type === 'TRAEFIK') {
      labels.push(...traefikLabels({ uuid: service.uuid, domains: parseDomains(app.fqdn), onlyPort: app.port, serviceName: name, isForceHttpsEnabled: false }));
    }
    const existing = Array.isArray(svc.labels) ? toComposeLabels(svc.labels) : (svc.labels ?? {});
    svc.labels = { ...existing, ...toComposeLabels(labels) };
    svc.container_name = `${name}-${service.uuid}`;
    if (!svc.restart) svc.restart = 'unless-stopped';
    const nets = svc.networks;
    if (Array.isArray(nets)) svc.networks = [...new Set([...(nets as string[]), network, service.uuid])];
    else svc.networks = { ...((nets as Record<string, unknown>) ?? {}), [network]: null, [service.uuid]: null };
    // Strip bare magic declarations; values come from the .env file.
    if (Array.isArray(svc.environment)) svc.environment = svc.environment.filter((e) => !/^SERVICE_(URL|FQDN)_[A-Z0-9_]+$/.test(e));
  }
  doc.networks = { ...(doc.networks ?? {}), [network]: { name: network, external: true }, [service.uuid]: { name: service.uuid } };
  // Named volumes are prefixed with the service uuid so services never share data by accident.
  if (doc.volumes) {
    for (const v of Object.keys(doc.volumes)) {
      const def = (doc.volumes[v] ?? {}) as Record<string, unknown>;
      doc.volumes[v] = { ...def, name: def.name ?? `${service.uuid}_${slug(v)}` };
    }
  }
  return doc as unknown as Record<string, unknown>;
}

export function serviceDir(service: Service, server: Server): string { return `${server.data_root}/services/${service.uuid}`; }

function setServiceStatus(service: Service, status: string): void {
  const fresh = ctx().store.get('services', service.id);
  if (!fresh || fresh.status === status) return;
  ctx().store.update('services', service.id, { status });
  emit(teamOfService(fresh), 'ServiceStatusChanged', { uuid: fresh.uuid, status });
}

export async function startService(service: Service): Promise<{ ok: boolean; output: string }> {
  const { store } = ctx();
  const server = store.get('servers', service.server_id)!;
  const dir = serviceDir(service, server);
  const network = store.get('destinations', service.destination_id)?.network ?? 'coolify';
  const compose = JSON.stringify(serviceCompose(service), null, 2);
  store.update('services', service.id, { docker_compose: compose });
  setServiceStatus(service, 'starting');
  await run(server, `docker network inspect ${q(network)} >/dev/null 2>&1 || docker network create --attachable ${q(network)} >/dev/null`);
  await writeRemoteFile(server, `${dir}/docker-compose.yml`, compose, '600');
  await writeRemoteFile(server, `${dir}/.env`, formatDotenv(envsOf('service', service.id).map((v) => ({ key: v.key, value: plainValue(v), is_literal: true }))), '600');
  const r = await run(server, `cd ${q(dir)} && docker compose --project-name ${q(service.uuid)} up -d --remove-orphans`, { timeoutMs: 1800000 });
  await run(server, `docker network connect ${q(service.uuid)} coolify-proxy >/dev/null 2>&1 || true`);
  const output = (r.stdout + r.stderr).trim();
  // A failed start is recorded and shown on the service page instead of failing silently (R-33).
  store.update('services', service.id, { last_error: r.code === 0 ? null : output.split('\n').slice(-20).join('\n') || `docker compose exited with code ${r.code}` });
  setServiceStatus(service, r.code === 0 ? 'running:starting' : 'exited');
  if (r.code !== 0) emit(teamOfService(service), 'ServiceStatusChanged', { uuid: service.uuid, status: 'exited', error: true });
  return { ok: r.code === 0, output };
}

export async function stopService(service: Service): Promise<void> {
  const server = ctx().store.get('servers', service.server_id)!;
  await run(server, `cd ${q(serviceDir(service, server))} && docker compose --project-name ${q(service.uuid)} down`, { timeoutMs: 300000 });
  await run(server, `docker ps -aq --filter ${q(`label=coolify.serviceUuid=${service.uuid}`)} | xargs -r docker rm -f`, { timeoutMs: 120000 });
  setServiceStatus(service, 'exited');
}

export async function restartService(service: Service): Promise<{ ok: boolean; output: string }> {
  await stopService(service);
  return startService(ctx().store.get('services', service.id)!);
}

export async function deleteService(service: Service, opts: { deleteVolumes?: boolean } = {}): Promise<void> {
  const server = ctx().store.get('servers', service.server_id);
  if (server) {
    try {
      await run(server, `cd ${q(serviceDir(service, server))} && docker compose --project-name ${q(service.uuid)} down${opts.deleteVolumes !== false ? ' --volumes' : ''}`, { timeoutMs: 300000 });
      await run(server, `docker ps -aq --filter ${q(`label=coolify.serviceUuid=${service.uuid}`)} | xargs -r docker rm -f; docker network disconnect ${q(service.uuid)} coolify-proxy >/dev/null 2>&1; docker network rm ${q(service.uuid)} >/dev/null 2>&1; rm -rf ${q(serviceDir(service, server))}`);
    } catch { /* record goes even if the server is gone */ }
  }
  const { store } = ctx();
  for (const v of envsOf('service', service.id)) store.delete('environment_variables', v.id);
  store.delete('services', service.id);
}

export { setServiceStatus };
