// Per-server reverse proxy `coolify-proxy` (R-10).
import { syncDoors } from './doors.ts';
import { ctx } from './context.ts';
import { emit } from './events.ts';
import { q, run, writeRemoteFile } from './shell.ts';
import { HttpError } from './teams.ts';
import type { Server } from './types.ts';

export const TRAEFIK_IMAGE = 'traefik:v3.7';
export const CADDY_IMAGE = 'lucaslorentz/caddy-docker-proxy:2.8-alpine';

export function proxyDir(server: Server): string { return `${server.data_root}/proxy`; }

function networksOf(server: Server): string[] {
  const nets = ctx().store.where('destinations', (d) => d.server_id === server.id).map((d) => d.network);
  return nets.length ? [...new Set(nets)] : ['coolify'];
}

export function traefikCommands(): string[] {
  return [
    '--ping=true',
    '--ping.entrypoint=http',
    '--api.dashboard=true',
    '--api.insecure=false',
    '--entrypoints.http.address=:80',
    '--entrypoints.https.address=:443',
    '--entrypoints.https.http3',
    '--providers.file.directory=/traefik/dynamic/',
    '--providers.file.watch=true',
    '--certificatesresolvers.letsencrypt.acme.httpchallenge=true',
    '--certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=http',
    '--certificatesresolvers.letsencrypt.acme.storage=/traefik/acme.json',
    '--providers.docker=true',
    '--providers.docker.exposedbydefault=false',
  ];
}

/** The proxy's compose document (written as JSON, which is valid YAML). */
export function proxyCompose(server: Server): Record<string, unknown> {
  const networks = networksOf(server);
  const netDefs = Object.fromEntries(networks.map((n) => [n, { external: true }]));
  if (server.proxy.type === 'CADDY') {
    return {
      name: 'coolify-proxy',
      networks: netDefs,
      services: {
        caddy: {
          container_name: 'coolify-proxy', image: CADDY_IMAGE, restart: 'unless-stopped',
          extra_hosts: ['host.docker.internal:host-gateway'],
          environment: { CADDY_DOCKER_POLLING_INTERVAL: '5s', CADDY_DOCKER_CADDYFILE_PATH: '/dynamic/Caddyfile' },
          networks, ports: ['80:80', '443:443', '443:443/udp'],
          labels: { 'coolify.managed': 'true', 'coolify.proxy': 'true' },
          volumes: ['/var/run/docker.sock:/var/run/docker.sock:ro', `${proxyDir(server)}/dynamic:/dynamic`, `${proxyDir(server)}/config:/config`, `${proxyDir(server)}/data:/data`],
        },
      },
    };
  }
  return {
    name: 'coolify-proxy',
    networks: netDefs,
    services: {
      traefik: {
        container_name: 'coolify-proxy',
        image: TRAEFIK_IMAGE,
        restart: 'unless-stopped',
        extra_hosts: ['host.docker.internal:host-gateway'],
        networks,
        ports: ['80:80', '443:443', '443:443/udp', '8080:8080'],
        healthcheck: { test: 'wget -qO- http://localhost:80/ping || exit 1', interval: '4s', timeout: '2s', retries: 5 },
        volumes: ['/var/run/docker.sock:/var/run/docker.sock:ro', `${proxyDir(server)}:/traefik`],
        command: traefikCommands(),
        labels: { 'traefik.enable': 'false', 'coolify.managed': 'true', 'coolify.proxy': 'true' },
      },
    },
  };
}

function setProxyStatus(server: Server, status: string): void {
  const fresh = ctx().store.get('servers', server.id)!;
  if (fresh.proxy.status !== status) {
    ctx().store.update('servers', server.id, { proxy: { ...fresh.proxy, status } });
    emit(server.team_id, 'ProxyStatusChanged', { server_uuid: server.uuid, status });
  }
}

export async function startProxy(server: Server): Promise<{ ok: boolean; output: string }> {
  if (server.proxy.type === 'NONE') throw new HttpError(400, 'Proxy type is NONE.');
  const dir = proxyDir(server);
  setProxyStatus(server, 'starting');
  for (const n of networksOf(server)) await run(server, `docker network inspect ${q(n)} >/dev/null 2>&1 || docker network create --attachable ${q(n)} >/dev/null`);
  await run(server, `mkdir -p ${q(`${dir}/dynamic`)} && touch ${q(`${dir}/acme.json`)} && chmod 600 ${q(`${dir}/acme.json`)}`);
  await writeRemoteFile(server, `${dir}/docker-compose.yml`, JSON.stringify(proxyCompose(server), null, 2), '644');
  const res = await run(server, `cd ${q(dir)} && docker compose up -d --remove-orphans`, { timeoutMs: 300000 });
  const fresh = ctx().store.get('servers', server.id)!;
  ctx().store.update('servers', server.id, { proxy: { ...fresh.proxy, force_stop: false } });
  setProxyStatus(server, res.code === 0 ? 'running' : 'exited');
  await syncDoors(server).catch(() => undefined);
  return { ok: res.code === 0, output: (res.stdout + res.stderr).trim() };
}

export async function stopProxy(server: Server): Promise<{ ok: boolean; output: string }> {
  const res = await run(server, 'docker rm -f coolify-proxy', { timeoutMs: 60000 });
  const fresh = ctx().store.get('servers', server.id)!;
  ctx().store.update('servers', server.id, { proxy: { ...fresh.proxy, force_stop: true } });
  setProxyStatus(server, 'exited');
  return { ok: res.code === 0, output: (res.stdout + res.stderr).trim() };
}

export async function restartProxy(server: Server): Promise<{ ok: boolean; output: string }> {
  await run(server, 'docker rm -f coolify-proxy', { timeoutMs: 60000 });
  return startProxy(server);
}

export async function proxyState(server: Server): Promise<string> {
  const r = await run(server, "docker inspect --format '{{.State.Status}}' coolify-proxy", { timeoutMs: 20000 });
  const status = r.code === 0 ? r.stdout.trim() : 'exited';
  setProxyStatus(server, status);
  return status;
}

/** Connects a network to the proxy, ignoring failure (MOD). */
export async function connectProxy(server: Server, network: string): Promise<void> {
  await run(server, `docker network connect ${q(network)} coolify-proxy >/dev/null 2>&1 || true`);
}
