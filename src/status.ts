// Status discovery from `docker ps` filtered on ownership labels (R-12), pushed to the UI (R-29), and metrics (R-32).
import { ctx } from './context.ts';
import { aggregateStatus } from './docker.ts';
import { isFunctional, settingsOf, validateConnection } from './servers.ts';
import { run } from './shell.ts';
import { setAppStatus } from './applications.ts';
import { setDbStatus } from './databases.ts';
import { setServiceStatus } from './services.ts';
import { emit } from './events.ts';
import { notify } from './notifications.ts';
import { teamOfApplication } from './queue.ts';
import type { Application, Server } from './types.ts';

export interface ContainerInfo { name: string; state: string; health: string | null; labels: Record<string, string>; image: string; status: string; id: string; }

function parseLabels(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  // docker joins labels with ','; values may contain ',' (e.g. traefik middlewares), so split on ',key='.
  const parts = s.split(/,(?=[A-Za-z0-9_.-]+=)/);
  for (const p of parts) { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i)] = p.slice(i + 1); }
  return out;
}

export function healthOf(status: string): string | null {
  if (/\(healthy\)/.test(status)) return 'healthy';
  if (/\(unhealthy\)/.test(status)) return 'unhealthy';
  if (/health: starting/.test(status)) return 'starting';
  return null;
}

export async function managedContainers(server: Server): Promise<ContainerInfo[] | null> {
  const r = await run(server, "docker ps -a --filter label=coolify.managed=true --format '{{json .}}'", { timeoutMs: 30000 });
  if (r.code !== 0) return null;
  return r.stdout.split('\n').filter(Boolean).map((l) => {
    const c = JSON.parse(l) as { Names: string; State: string; Status: string; Labels: string; Image: string; ID: string };
    return { name: c.Names, state: c.State, status: c.Status, health: healthOf(c.Status), labels: parseLabels(c.Labels), image: c.Image, id: c.ID };
  });
}

export async function refreshServer(server: Server): Promise<void> {
  const { store } = ctx();
  const containers = await managedContainers(server);
  if (!containers) return;
  const proxy = containers.find((c) => c.name === 'coolify-proxy');
  const proxyStatus = proxy ? proxy.state : 'exited';
  if (server.proxy.status !== proxyStatus && server.proxy.status !== 'starting') {
    store.update('servers', server.id, { proxy: { ...server.proxy, status: proxyStatus } });
    emit(server.team_id, 'ProxyStatusChanged', { server_uuid: server.uuid, status: proxyStatus });
  }
  const destIds = new Set(store.where('destinations', (d) => d.server_id === server.id).map((d) => d.id));
  for (const app of store.where('applications', (a) => destIds.has(a.destination_id))) {
    const mine = containers.filter((c) => c.labels['coolify.applicationUuid'] === app.uuid && (c.labels['coolify.pullRequestId'] ?? '0') === '0');
    const busy = store.all('deployments').some((d) => d.application_id === app.id && d.status === 'in_progress');
    if (busy && mine.length === 0) continue;
    const before = app.status;
    const after = aggregateStatus(mine);
    setAppStatus(app, after);
    if (before.startsWith('running') && after === 'exited') notify(teamOfApplication(app), 'status_change', `${app.name} has stopped.`, { application_uuid: app.uuid });
  }
  for (const db of store.where('databases', (d) => destIds.has(d.destination_id))) {
    const mine = containers.filter((c) => c.labels['coolify.databaseUuid'] === db.uuid);
    setDbStatus(db, aggregateStatus(mine));
  }
  for (const svc of store.where('services', (s) => s.server_id === server.id)) {
    const mine = containers.filter((c) => c.labels['coolify.serviceUuid'] === svc.uuid);
    const apps = svc.applications.map((a) => ({ ...a, status: aggregateStatus(mine.filter((c) => c.labels['coolify.service.subName'] === a.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'))) }));
    if (JSON.stringify(apps) !== JSON.stringify(svc.applications)) store.update('services', svc.id, { applications: apps });
    setServiceStatus(svc, aggregateStatus(mine));
  }
}

export async function refreshApplication(app: Application): Promise<void> {
  const { store } = ctx();
  const server = store.get('servers', store.get('destinations', app.destination_id)?.server_id);
  if (server) await refreshServer(server);
}

// ---------- metrics (R-32): sampled over the server shell instead of upstream's Sentinel agent (design choice)

export interface Sample { t: number; cpu: number; mem: number; memUsed: number; memTotal: number; }
const serverSamples = new Map<number, Sample[]>();
const containerSamples = new Map<string, Sample[]>();
const lastCpu = new Map<number, { total: number; idle: number }>();
const KEEP = 24 * 60 * 2; // 24 h at 30 s

function push(map: Map<number, Sample[]> | Map<string, Sample[]>, key: number | string, s: Sample): void {
  const m = map as Map<number | string, Sample[]>;
  const arr = m.get(key) ?? [];
  arr.push(s);
  if (arr.length > KEEP) arr.splice(0, arr.length - KEEP);
  m.set(key, arr);
}

function bytes(s: string): number {
  const m = /([\d.]+)\s*([KMGT]?i?B)/i.exec(s);
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = m[2]!.toUpperCase();
  const mult: Record<string, number> = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4 };
  return n * (mult[unit] ?? 1);
}

export async function sampleServer(server: Server): Promise<void> {
  const t = Date.now();
  const stats = await run(server, "docker stats --no-stream --format '{{json .}}'", { timeoutMs: 30000 });
  let sumCpu = 0; let sumMem = 0;
  if (stats.code === 0) {
    for (const l of stats.stdout.split('\n').filter(Boolean)) {
      const c = JSON.parse(l) as { Name: string; CPUPerc: string; MemUsage: string; MemPerc: string };
      const cpu = Number(c.CPUPerc.replace('%', '')) || 0;
      const [used, total] = c.MemUsage.split('/').map((x) => bytes(x));
      sumCpu += cpu; sumMem += used ?? 0;
      push(containerSamples, c.Name, { t, cpu, mem: Number(c.MemPerc.replace('%', '')) || 0, memUsed: used ?? 0, memTotal: total ?? 0 });
    }
  }
  if (server.is_localhost) {
    const info = await run(server, "docker info --format '{{.NCPU}} {{.MemTotal}}'", { timeoutMs: 20000 });
    const [ncpu, memTotal] = info.stdout.trim().split(' ').map(Number);
    push(serverSamples, server.id, { t, cpu: ncpu ? Math.min(100, sumCpu / ncpu) : 0, mem: memTotal ? (sumMem / memTotal) * 100 : 0, memUsed: sumMem, memTotal: memTotal ?? 0 });
    return;
  }
  const r = await run(server, "head -1 /proc/stat; grep -E '^(MemTotal|MemAvailable):' /proc/meminfo", { timeoutMs: 20000 });
  if (r.code !== 0) return;
  const lines = r.stdout.trim().split('\n');
  const nums = lines[0]!.split(/\s+/).slice(1).map(Number);
  const idle = (nums[3] ?? 0) + (nums[4] ?? 0);
  const total = nums.reduce((a, b) => a + b, 0);
  const prev = lastCpu.get(server.id);
  lastCpu.set(server.id, { total, idle });
  const memTotal = Number(/MemTotal:\s+(\d+)/.exec(r.stdout)?.[1] ?? 0) * 1024;
  const memAvail = Number(/MemAvailable:\s+(\d+)/.exec(r.stdout)?.[1] ?? 0) * 1024;
  const cpu = prev && total > prev.total ? (1 - (idle - prev.idle) / (total - prev.total)) * 100 : 0;
  push(serverSamples, server.id, { t, cpu, mem: memTotal ? ((memTotal - memAvail) / memTotal) * 100 : 0, memUsed: memTotal - memAvail, memTotal });
}

export function serverMetrics(serverId: number, sinceMs: number): Sample[] { return (serverSamples.get(serverId) ?? []).filter((s) => s.t >= sinceMs); }
export function containerMetrics(names: string[], sinceMs: number): Sample[] {
  // Sum the samples of all containers of a resource per timestamp.
  const byT = new Map<number, Sample>();
  for (const n of names) for (const s of containerSamples.get(n) ?? []) {
    if (s.t < sinceMs) continue;
    const cur = byT.get(s.t) ?? { t: s.t, cpu: 0, mem: 0, memUsed: 0, memTotal: s.memTotal };
    cur.cpu += s.cpu; cur.mem += s.mem; cur.memUsed += s.memUsed;
    byT.set(s.t, cur);
  }
  return [...byT.values()].sort((a, b) => a.t - b.t);
}
export function containerNamesWithPrefix(prefix: string): string[] { return [...containerSamples.keys()].filter((k) => k.startsWith(prefix)); }

// ---------- loops

let timers: NodeJS.Timeout[] = [];

export function startLoops(): void {
  const tick = async () => {
    for (const server of ctx().store.all('servers')) {
      try {
        if (!isFunctional(server)) {
          if (!settingsOf(server).force_disabled && server.unreachable_count < 20) await validateConnection(server);
          continue;
        }
        await refreshServer(server);
      } catch { /* next tick */ }
    }
  };
  const metrics = async () => {
    for (const server of ctx().store.all('servers')) {
      try { if (isFunctional(server)) await sampleServer(server); } catch { /* next tick */ }
    }
  };
  const backups = async () => {
    try { const { runScheduledBackups } = await import('./databases.ts'); await runScheduledBackups(); } catch { /* next minute */ }
  };
  void tick(); void metrics();
  timers = [setInterval(() => void tick(), 10000), setInterval(() => void metrics(), 30000), setInterval(() => void backups(), 60000)];
  for (const t of timers) t.unref();
}

export function stopLoops(): void { for (const t of timers) clearInterval(t); timers = []; }
