// REST API /api/v1 (R-27, R-28). Route table and abilities follow Coolify's routes/api.php (API, V04).
import type { IncomingMessage } from 'node:http';
import { ctx, VERSION } from './context.ts';
import { HttpError, tokenHas, findToken, membersOf, teamsOf, roleIn, abilitiesForRole } from './teams.ts';
import { createProject, deleteProject, createEnvironment, deleteEnvironment, sortProjects, sortEnvironments, findEnvironment, resourcesIn } from './projects.ts';
import { createPrivateKey, createServer, updateServer, deleteServer, validateServer, settingsOf, createDestination, resetHostKey, trustPendingHostKey, privateKeyPlain, deriveKeyInfo } from './servers.ts';
import { encrypt } from './crypto.ts';
import { proxyCompose, restartProxy, startProxy, stopProxy } from './proxy.ts';
import { createApplication, updateApplication, deleteApplication, stopApplication, deployApplication, rollbackImages, type CreateApplicationInput } from './applications.ts';
import { envsOf, upsertEnv, updateEnv, deleteEnv, serializeEnv, type EnvInput } from './envvars.ts';
import { cancelDeployment, teamOfApplication, serverOfApplication } from './queue.ts';
import { createDatabase, databaseView, deleteDatabase, ENGINE_NAMES, restartDatabase, startDatabase, stopDatabase, teamOfDatabase, serverOfDatabase, addBackup, runBackup } from './databases.ts';
import { createService, deleteService, restartService, startService, stopService, teamOfService, templates } from './services.ts';
import { parseDomains } from './docker.ts';
import { run, q } from './shell.ts';
import type { Ability, Application, DatabaseEngine, Deployment, EnvOwnerType, Environment, PrivateKey, Project, Server, Service, StandaloneDatabase } from './types.ts';

export interface Caller { teamId: number; userId: number; abilities: Ability[]; via: 'token' | 'session'; }
export interface ApiRequest { method: string; path: string; params: Record<string, string>; query: URLSearchParams; body: Record<string, unknown>; caller: Caller; }
export interface ApiResponse { status: number; body: unknown; type?: string; }
type Handler = (r: ApiRequest) => Promise<unknown> | unknown;
interface Route { method: string; pattern: RegExp; keys: string[]; ability: Ability | null; handler: Handler; path: string; }

export const NOT_FOUND = { message: 'Not found.', docs: 'https://coolify.io/docs' };
const routes: Route[] = [];

function route(method: string, path: string, ability: Ability | null, handler: Handler): void {
  const keys: string[] = [];
  const pattern = new RegExp('^' + path.replace(/\{(\w+)\}/g, (_m, k: string) => { keys.push(k); return '([^/]+)'; }) + '$');
  for (const m of method.split('|')) routes.push({ method: m, pattern, keys, ability, handler, path });
}

export function routeTable(): Array<{ method: string; path: string; ability: Ability | null }> {
  return routes.map((r) => ({ method: r.method, path: r.path, ability: r.ability }));
}

const sensitive = (r: ApiRequest) => tokenHas({ abilities: r.caller.abilities }, 'read:sensitive');
const created = (body: unknown): ApiResponse => ({ status: 201, body });
function str(v: unknown): string | undefined { return v === undefined || v === null ? undefined : String(v); }
function bool(v: unknown): boolean | undefined { return v === undefined || v === null ? undefined : v === true || v === 'true' || v === 1 || v === '1'; }

// ---------- team-scoped finders (R-4): another team's resource answers 404 and reveals nothing

function projectOf(teamId: number, uuid: string): Project {
  const p = ctx().store.byUuid('projects', uuid);
  if (!p || p.team_id !== teamId) throw new HttpError(404, 'Project not found.');
  return p;
}
function envTeam(e: Environment | undefined): number { return ctx().store.get('projects', e?.project_id)?.team_id ?? -1; }
function serverOf(teamId: number, uuid: string): Server {
  const s = ctx().store.byUuid('servers', uuid);
  if (!s || s.team_id !== teamId) throw new HttpError(404, 'Server not found.');
  return s;
}
function appOf(teamId: number, uuid: string): Application {
  const a = ctx().store.byUuid('applications', uuid);
  if (!a || teamOfApplication(a) !== teamId) throw new HttpError(404, 'Application not found.');
  return a;
}
function dbOf(teamId: number, uuid: string): StandaloneDatabase {
  const d = ctx().store.byUuid('databases', uuid);
  if (!d || teamOfDatabase(d) !== teamId) throw new HttpError(404, 'Database not found.');
  return d;
}
function serviceOf(teamId: number, uuid: string): Service {
  const s = ctx().store.byUuid('services', uuid);
  if (!s || teamOfService(s) !== teamId) throw new HttpError(404, 'Service not found.');
  return s;
}
function deploymentOf(teamId: number, uuid: string): Deployment {
  const d = ctx().store.all('deployments').find((x) => x.deployment_uuid === uuid);
  const app = d ? ctx().store.get('applications', d.application_id) : undefined;
  if (!d || !app || teamOfApplication(app) !== teamId) throw new HttpError(404, 'Deployment not found.');
  return d;
}

/** Resolves project/environment/server/destination from a create-resource body (API create routes). */
function placement(r: ApiRequest): { environment: Environment; server: Server; destinationId: number } {
  const { store } = ctx();
  const projectUuid = str(r.body.project_uuid);
  if (!projectUuid) throw new HttpError(422, 'The project_uuid field is required.');
  const project = projectOf(r.caller.teamId, projectUuid);
  const envKey = str(r.body.environment_uuid) ?? str(r.body.environment_name);
  if (!envKey) throw new HttpError(422, 'The environment_name or environment_uuid field is required.');
  const environment = findEnvironment(project, envKey);
  if (!environment) throw new HttpError(404, 'Environment not found.');
  const serverUuid = str(r.body.server_uuid);
  if (!serverUuid) throw new HttpError(422, 'The server_uuid field is required.');
  const server = serverOf(r.caller.teamId, serverUuid);
  const dests = store.where('destinations', (d) => d.server_id === server.id);
  const destUuid = str(r.body.destination_uuid);
  let dest = destUuid ? dests.find((d) => d.uuid === destUuid) : dests[0];
  if (destUuid && !dest) throw new HttpError(404, 'Destination not found.');
  if (!destUuid && dests.length > 1) throw new HttpError(400, 'Server has multiple destinations and you do not set destination_uuid.');
  if (!dest) throw new HttpError(404, 'Server has no destination.');
  return { environment, server, destinationId: dest.id };
}

// ---------- serializers

function serverView(s: Server): Record<string, unknown> {
  const settings = settingsOf(s);
  const { proxy, ...rest } = s;
  return { ...rest, proxy, is_reachable: settings.is_reachable, is_usable: settings.is_usable, settings, private_key_uuid: ctx().store.get('private_keys', s.private_key_id)?.uuid ?? null };
}

function appView(a: Application, sens: boolean): Record<string, unknown> {
  const { store } = ctx();
  const env = store.get('environments', a.environment_id);
  const dest = store.get('destinations', a.destination_id);
  const settings = { ...a.settings, http_basic_auth_password: sens ? a.settings.http_basic_auth_password : null };
  return { ...a, settings, environment_uuid: env?.uuid, environment_name: env?.name, project_uuid: store.get('projects', env?.project_id)?.uuid, destination_uuid: dest?.uuid, server_uuid: store.get('servers', dest?.server_id)?.uuid, domains: a.fqdn, private_key_uuid: store.get('private_keys', a.private_key_id)?.uuid ?? null };
}

function serviceView(s: Service): Record<string, unknown> {
  const { store } = ctx();
  const env = store.get('environments', s.environment_id);
  return { ...s, environment_uuid: env?.uuid, environment_name: env?.name, project_uuid: store.get('projects', env?.project_id)?.uuid, server_uuid: store.get('servers', s.server_id)?.uuid, destination_uuid: store.get('destinations', s.destination_id)?.uuid };
}

export function deploymentView(d: Deployment, opts: { logs?: boolean; debug?: boolean } = {}): Record<string, unknown> {
  const app = ctx().store.get('applications', d.application_id);
  const { logs, ...rest } = d;
  return { ...rest, application_uuid: app?.uuid ?? null, server_uuid: ctx().store.get('servers', d.server_id)?.uuid ?? null, ...(opts.logs !== false ? { logs: opts.debug ? logs : logs.filter((l) => !l.hidden) } : {}) };
}

function keyView(k: PrivateKey, sens: boolean): Record<string, unknown> {
  const { private_key: _pk, ...rest } = k;
  return { ...rest, private_key: sens ? privateKeyPlain(k) : null };
}

function resourceList(teamId: number): Array<Record<string, unknown>> {
  const { store } = ctx();
  const out: Array<Record<string, unknown>> = [];
  for (const a of store.all('applications')) if (teamOfApplication(a) === teamId) out.push({ type: 'application', uuid: a.uuid, name: a.name, status: a.status, environment_id: a.environment_id, fqdn: a.fqdn });
  for (const d of store.all('databases')) if (teamOfDatabase(d) === teamId) out.push({ type: `standalone-${d.engine}`, uuid: d.uuid, name: d.name, status: d.status, environment_id: d.environment_id });
  for (const s of store.all('services')) if (teamOfService(s) === teamId) out.push({ type: 'service', uuid: s.uuid, name: s.name, status: s.status, environment_id: s.environment_id });
  return out;
}

// ---------- env var helpers shared by owners

function envRoutes(base: string, owner: (r: ApiRequest) => { type: EnvOwnerType; id: number }, deleteKey = 'env_uuid'): void {
  route('GET', `${base}/envs`, 'read', (r) => { const o = owner(r); return envsOf(o.type, o.id).map((v) => serializeEnv(v, sensitive(r))); });
  route('POST', `${base}/envs`, 'write', (r) => {
    const o = owner(r);
    const key = str(r.body.key);
    if (!key) throw new HttpError(422, 'The key field is required.');
    const preview = !!bool(r.body.is_preview);
    if (envsOf(o.type, o.id).some((v) => v.key === key && v.is_preview === preview)) throw new HttpError(409, 'Environment variable already exists. Use PATCH request to update it.');
    const v = upsertEnv(o.type, o.id, envInput(r.body));
    return created({ uuid: v.uuid });
  });
  route('PATCH', `${base}/envs`, 'write', (r) => {
    const o = owner(r);
    const key = str(r.body.key);
    const preview = !!bool(r.body.is_preview);
    const v = envsOf(o.type, o.id).find((x) => x.key === key && x.is_preview === preview);
    if (!v) throw new HttpError(404, 'Environment variable not found.');
    return created(serializeEnv(updateEnv(v, envInput(r.body)), sensitive(r)));
  });
  route('PATCH', `${base}/envs/bulk`, 'write', (r) => {
    const o = owner(r);
    const data = r.body.data;
    if (!Array.isArray(data)) throw new HttpError(422, 'Bulk data is required.');
    const out = (data as Array<Record<string, unknown>>).map((item) => serializeEnv(upsertEnv(o.type, o.id, envInput(item)), sensitive(r)));
    return created(out);
  });
  route('DELETE', `${base}/envs/{${deleteKey}}`, 'delete', (r) => {
    const o = owner(r);
    const id = r.params[deleteKey]!;
    const v = envsOf(o.type, o.id).find((x) => x.uuid === id || String(x.id) === id);
    if (!v) throw new HttpError(404, 'Environment variable not found.');
    deleteEnv(v);
    return { message: 'Environment variable deleted.' };
  });
}

function envInput(b: Record<string, unknown>): EnvInput {
  return {
    key: String(b.key ?? ''), value: b.value === undefined ? undefined : String(b.value ?? ''), comment: str(b.comment) ?? null,
    is_literal: bool(b.is_literal), is_multiline: bool(b.is_multiline), is_preview: bool(b.is_preview), is_runtime: bool(b.is_runtime),
    is_buildtime: bool(b.is_buildtime ?? b.is_build_time), is_shown_once: bool(b.is_shown_once), is_required: bool(b.is_required),
  };
}

function lines(q: URLSearchParams): number {
  const n = Number(q.get('lines') ?? 100);
  if (!Number.isFinite(n) || n < 1) return 100;
  return Math.min(10000, Math.floor(n)); // DKR normalizeLogLines: default 100, max 10,000
}

// ---------- routes

route('GET', '/version', 'read', () => ({ status: 200, body: VERSION, type: 'text/plain; charset=utf-8' } satisfies ApiResponse));

route('GET', '/teams', 'read', (r) => teamsOf(r.caller.userId));
route('GET', '/team', 'read', (r) => ctx().store.get('teams', r.caller.teamId));
route('GET', '/teams/current', 'read', (r) => ctx().store.get('teams', r.caller.teamId));
route('GET', '/team/members', 'read', (r) => membersOf(r.caller.teamId));
route('GET', '/teams/current/members', 'read', (r) => membersOf(r.caller.teamId));
route('GET', '/teams/{id}', 'read', (r) => {
  const t = teamsOf(r.caller.userId).find((x) => String(x.id) === r.params.id);
  if (!t) throw new HttpError(404, 'Team not found.');
  return t;
});
route('GET', '/teams/{id}/members', 'read', (r) => {
  const t = teamsOf(r.caller.userId).find((x) => String(x.id) === r.params.id);
  if (!t) throw new HttpError(404, 'Team not found.');
  return membersOf(t.id);
});
envRoutes('/team', (r) => ({ type: 'team', id: r.caller.teamId }), 'env_id');

route('GET', '/projects', 'read', (r) => sortProjects(ctx().store.where('projects', (p) => p.team_id === r.caller.teamId)).map((p) => ({ id: p.id, uuid: p.uuid, name: p.name, description: p.description })));
route('POST', '/projects', 'write', (r) => { const p = createProject(r.caller.teamId, String(r.body.name ?? ''), str(r.body.description) ?? null); return created({ uuid: p.uuid }); });
route('GET', '/projects/{uuid}', 'read', (r) => {
  const p = projectOf(r.caller.teamId, r.params.uuid!);
  return { ...p, environments: sortEnvironments(ctx().store.where('environments', (e) => e.project_id === p.id)) };
});
route('PATCH', '/projects/{uuid}', 'write', (r) => {
  const p = projectOf(r.caller.teamId, r.params.uuid!);
  const patch: Partial<Project> = {};
  if (r.body.name !== undefined) { if (!String(r.body.name).trim()) throw new HttpError(422, 'The name field is required.'); patch.name = String(r.body.name).trim(); }
  if (r.body.description !== undefined) patch.description = str(r.body.description) ?? null;
  const u = ctx().store.update('projects', p.id, patch);
  return created({ uuid: u.uuid, name: u.name, description: u.description });
});
route('DELETE', '/projects/{uuid}', 'delete', (r) => { deleteProject(projectOf(r.caller.teamId, r.params.uuid!)); return { message: 'Project deleted.' }; });
route('GET', '/projects/{uuid}/environments', 'read', (r) => { const p = projectOf(r.caller.teamId, r.params.uuid!); return sortEnvironments(ctx().store.where('environments', (e) => e.project_id === p.id)); });
route('POST', '/projects/{uuid}/environments', 'write', (r) => { const e = createEnvironment(projectOf(r.caller.teamId, r.params.uuid!), String(r.body.name ?? ''), str(r.body.description) ?? null); return created({ uuid: e.uuid }); });
route('DELETE', '/projects/{uuid}/environments/{environment_name_or_uuid}', 'delete', (r) => {
  const e = findEnvironment(projectOf(r.caller.teamId, r.params.uuid!), r.params.environment_name_or_uuid!);
  if (!e) throw new HttpError(404, 'Environment not found.');
  deleteEnvironment(e);
  return { message: 'Environment deleted.' };
});
envRoutes('/projects/{uuid}', (r) => ({ type: 'project', id: projectOf(r.caller.teamId, r.params.uuid!).id }), 'env_id');
envRoutes('/projects/{uuid}/environments/{environment_name_or_uuid}', (r) => {
  const e = findEnvironment(projectOf(r.caller.teamId, r.params.uuid!), r.params.environment_name_or_uuid!);
  if (!e) throw new HttpError(404, 'Environment not found.');
  return { type: 'environment', id: e.id };
}, 'env_id');
route('GET', '/projects/{uuid}/{environment_name_or_uuid}', 'read', (r) => {
  const e = findEnvironment(projectOf(r.caller.teamId, r.params.uuid!), r.params.environment_name_or_uuid!);
  if (!e) throw new HttpError(404, 'Environment not found.');
  const { store } = ctx();
  return {
    ...e,
    applications: store.where('applications', (a) => a.environment_id === e.id).map((a) => appView(a, sensitive(r))),
    databases: store.where('databases', (d) => d.environment_id === e.id).map((d) => databaseView(d, sensitive(r))),
    services: store.where('services', (s) => s.environment_id === e.id).map(serviceView),
  };
});

// security keys (R-8)
route('GET', '/security/keys', 'read', (r) => ctx().store.where('private_keys', (k) => k.team_id === r.caller.teamId).map((k) => keyView(k, sensitive(r))));
route('POST', '/security/keys', 'write', async (r) => {
  const k = await createPrivateKey(r.caller.teamId, { name: String(r.body.name ?? ''), description: str(r.body.description) ?? null, private_key: str(r.body.private_key) ?? null, type: r.body.type === 'rsa' ? 'rsa' : 'ed25519' });
  return created({ uuid: k.uuid });
});
function keyOf(teamId: number, uuid: string) {
  const k = ctx().store.byUuid('private_keys', uuid);
  if (!k || k.team_id !== teamId) throw new HttpError(404, 'Private Key not found.');
  return k;
}
route('GET', '/security/keys/{uuid}', 'read', (r) => keyView(keyOf(r.caller.teamId, r.params.uuid!), sensitive(r)));
route('PATCH', '/security/keys/{uuid}', 'write', async (r) => {
  const k = keyOf(r.caller.teamId, r.params.uuid!);
  const patch: Record<string, unknown> = {};
  if (r.body.name !== undefined) patch.name = String(r.body.name);
  if (r.body.description !== undefined) patch.description = str(r.body.description) ?? null;
  if (r.body.private_key) {
    const info = await deriveKeyInfo(String(r.body.private_key));
    Object.assign(patch, { private_key: encrypt(String(r.body.private_key).trim() + '\n'), ...info });
  }
  return created(keyView(ctx().store.update('private_keys', k.id, patch), sensitive(r)));
});
route('DELETE', '/security/keys/{uuid}', 'delete', (r) => {
  const k = keyOf(r.caller.teamId, r.params.uuid!);
  if (ctx().store.all('servers').some((s) => s.private_key_id === k.id) || ctx().store.all('applications').some((a) => a.private_key_id === k.id)) throw new HttpError(422, 'Private Key is in use and cannot be deleted.');
  ctx().store.delete('private_keys', k.id);
  return { message: 'Private Key deleted.' };
});

// servers (R-5…R-10)
route('GET', '/servers', 'read', (r) => ctx().store.where('servers', (s) => s.team_id === r.caller.teamId).map(serverView));
route('POST', '/servers', 'write', async (r) => {
  const keyUuid = str(r.body.private_key_uuid);
  const key = keyUuid ? keyOf(r.caller.teamId, keyUuid) : null;
  if (!key) throw new HttpError(422, 'The private_key_uuid field is required.');
  const s = createServer(r.caller.teamId, { name: String(r.body.name ?? ''), description: str(r.body.description) ?? null, ip: String(r.body.ip ?? ''), port: Number(r.body.port ?? 22), user: str(r.body.user) ?? 'root', private_key_id: key.id, is_build_server: !!bool(r.body.is_build_server), proxy_type: (str(r.body.proxy_type)?.toUpperCase() as 'TRAEFIK' | 'CADDY' | 'NONE') ?? 'TRAEFIK' });
  if (bool(r.body.instant_validate)) void validateServer(s);
  return created({ uuid: s.uuid });
});
route('GET', '/servers/{uuid}', 'read', (r) => serverView(serverOf(r.caller.teamId, r.params.uuid!)));
route('PATCH', '/servers/{uuid}', 'write', async (r) => {
  const s = serverOf(r.caller.teamId, r.params.uuid!);
  const patch: Record<string, unknown> = {};
  for (const k of ['name', 'description', 'ip', 'user'] as const) if (r.body[k] !== undefined) patch[k] = String(r.body[k]);
  if (r.body.port !== undefined) patch.port = Number(r.body.port);
  if (r.body.private_key_uuid) patch.private_key_id = keyOf(r.caller.teamId, String(r.body.private_key_uuid)).id;
  if (s.is_localhost && (patch.ip || patch.port || patch.user)) throw new HttpError(422, 'The connection of the localhost server cannot be changed.');
  const u = await updateServer(s, patch);
  const settings = settingsOf(u);
  const sp: Record<string, unknown> = {};
  for (const k of ['concurrent_builds', 'deployment_queue_limit', 'dynamic_timeout', 'docker_cleanup_threshold'] as const) if (r.body[k] !== undefined) sp[k] = r.body[k] === null ? null : Number(r.body[k]);
  for (const k of ['is_build_server', 'force_disabled'] as const) if (r.body[k] !== undefined) sp[k] = !!bool(r.body[k]);
  for (const k of ['wildcard_domain', 'docker_cleanup_frequency'] as const) if (r.body[k] !== undefined) sp[k] = str(r.body[k]) ?? null;
  if (sp.concurrent_builds !== undefined && (!Number.isInteger(sp.concurrent_builds) || (sp.concurrent_builds as number) < 1)) throw new HttpError(422, 'The concurrent builds field must be at least 1.');
  if (Object.keys(sp).length) ctx().store.update('server_settings', settings.id, sp);
  if (r.body.proxy_type) ctx().store.update('servers', u.id, { proxy: { ...u.proxy, type: String(r.body.proxy_type).toUpperCase() as 'TRAEFIK' } });
  return created(serverView(ctx().store.get('servers', u.id)!));
});
route('DELETE', '/servers/{uuid}', 'delete', (r) => { deleteServer(serverOf(r.caller.teamId, r.params.uuid!)); return { message: 'Server deleted.' }; });
route('GET|POST', '/servers/{uuid}/validate', 'write', async (r) => {
  const s = serverOf(r.caller.teamId, r.params.uuid!);
  if (bool(r.query.get('wait')) || bool(r.body.wait)) return { message: 'Validation finished.', ...(await validateServer(s)) };
  void validateServer(s);
  return created({ message: 'Validation started.' });
});
route('POST', '/servers/{uuid}/host-key/reset', 'write', (r) => { resetHostKey(serverOf(r.caller.teamId, r.params.uuid!)); return { message: 'Host key reset.' }; });
route('POST', '/servers/{uuid}/host-key/trust', 'write', (r) => { trustPendingHostKey(serverOf(r.caller.teamId, r.params.uuid!)); return { message: 'Host key trusted.' }; });
route('GET', '/servers/{uuid}/resources', 'read', (r) => {
  const s = serverOf(r.caller.teamId, r.params.uuid!);
  const { store } = ctx();
  const dests = new Set(store.where('destinations', (d) => d.server_id === s.id).map((d) => d.id));
  return [
    ...store.where('applications', (a) => dests.has(a.destination_id)).map((a) => ({ id: a.id, uuid: a.uuid, name: a.name, type: 'application', created_at: a.created_at, updated_at: a.updated_at, status: a.status })),
    ...store.where('databases', (d) => dests.has(d.destination_id)).map((d) => ({ id: d.id, uuid: d.uuid, name: d.name, type: `standalone-${d.engine}`, created_at: d.created_at, updated_at: d.updated_at, status: d.status })),
    ...store.where('services', (x) => x.server_id === s.id).map((x) => ({ id: x.id, uuid: x.uuid, name: x.name, type: 'service', created_at: x.created_at, updated_at: x.updated_at, status: x.status })),
  ];
});
route('GET', '/servers/{uuid}/domains', 'read', (r) => {
  const s = serverOf(r.caller.teamId, r.params.uuid!);
  const { store } = ctx();
  const dests = new Set(store.where('destinations', (d) => d.server_id === s.id).map((d) => d.id));
  const domains = [
    ...store.where('applications', (a) => dests.has(a.destination_id)).flatMap((a) => parseDomains(a.fqdn).map((d) => d.host)),
    ...store.where('services', (x) => x.server_id === s.id).flatMap((x) => x.applications.flatMap((a) => parseDomains(a.fqdn).map((d) => d.host))),
  ];
  return [{ ip: s.ip, domains: [...new Set(domains)] }];
});
route('GET', '/servers/{server_uuid}/destinations', 'read', (r) => { const s = serverOf(r.caller.teamId, r.params.server_uuid!); return ctx().store.where('destinations', (d) => d.server_id === s.id); });
route('POST', '/servers/{server_uuid}/destinations', 'write', async (r) => { const d = await createDestination(serverOf(r.caller.teamId, r.params.server_uuid!), String(r.body.name ?? ''), String(r.body.network ?? '')); return created({ uuid: d.uuid }); });
envRoutes('/servers/{uuid}', (r) => ({ type: 'server', id: serverOf(r.caller.teamId, r.params.uuid!).id }), 'env_id');
route('GET', '/servers/{uuid}/proxy', 'read', (r) => { const s = serverOf(r.caller.teamId, r.params.uuid!); return { ...s.proxy, configuration: s.proxy.type === 'NONE' ? null : proxyCompose(s) }; });
route('PATCH', '/servers/{uuid}/proxy', 'write', (r) => {
  const s = serverOf(r.caller.teamId, r.params.uuid!);
  const type = r.body.proxy_type ?? r.body.type;
  const proxy = { ...s.proxy };
  if (type !== undefined) {
    const t = String(type).toUpperCase();
    if (!['TRAEFIK', 'CADDY', 'NONE'].includes(t)) throw new HttpError(422, 'Invalid proxy type.');
    proxy.type = t as 'TRAEFIK';
  }
  if (r.body.redirect_enabled !== undefined) proxy.redirect_enabled = !!bool(r.body.redirect_enabled);
  if (r.body.redirect_url !== undefined) proxy.redirect_url = str(r.body.redirect_url) ?? null;
  return created(ctx().store.update('servers', s.id, { proxy }).proxy);
});
route('POST', '/servers/{uuid}/proxy/restart', 'deploy', (r) => { const s = serverOf(r.caller.teamId, r.params.uuid!); void restartProxy(s); return { message: 'Proxy restarting.' }; });
route('POST', '/servers/{uuid}/proxy/start', 'deploy', async (r) => startProxy(serverOf(r.caller.teamId, r.params.uuid!)));
route('POST', '/servers/{uuid}/proxy/stop', 'deploy', async (r) => stopProxy(serverOf(r.caller.teamId, r.params.uuid!)));

route('GET', '/resources', 'read', (r) => resourceList(r.caller.teamId));

// applications (R-13, R-24)
route('GET', '/applications', 'read', (r) => ctx().store.all('applications').filter((a) => teamOfApplication(a) === r.caller.teamId).map((a) => appView(a, sensitive(r))));
function createApp(source: Application['source_type']): Handler {
  return async (r) => {
    const { environment, destinationId } = placement(r);
    const dest = ctx().store.get('destinations', destinationId)!;
    const body = { ...r.body } as CreateApplicationInput;
    body.source_type = source;
    if (source === 'deploy-key') {
      const k = keyOf(r.caller.teamId, String(r.body.private_key_uuid ?? ''));
      body.private_key_id = k.id;
    }
    if (body.domains === undefined && r.body.fqdn !== undefined) body.domains = str(r.body.fqdn) ?? null;
    let app = createApplication(environment, dest, body);
    const extra: Record<string, unknown> = {};
    for (const k of ['health_check_enabled', 'health_check_path', 'health_check_port', 'health_check_interval', 'health_check_timeout', 'health_check_retries', 'health_check_start_period', 'health_check_command', 'custom_docker_run_options', 'post_deployment_command', 'limits_memory', 'limits_cpus', 'is_consistent_container_name_enabled', 'custom_internal_name', 'start_command'] as const) if (r.body[k] !== undefined) extra[k] = r.body[k];
    if (Object.keys(extra).length) app = updateApplication(app, extra);
    if (body.domains) app = updateApplication(app, { fqdn: body.domains });
    const out: Record<string, unknown> = { uuid: app.uuid, domains: app.fqdn };
    if (bool(r.body.instant_deploy)) {
      const res = deployApplication(app, { isApi: true });
      if ('deployment_uuid' in res) out.deployment_uuid = res.deployment_uuid;
    }
    return created(out);
  };
}
route('POST', '/applications/public', 'write', createApp('public'));
route('POST', '/applications/private-deploy-key', 'write', createApp('deploy-key'));
route('POST', '/applications/dockerfile', 'write', createApp('dockerfile'));
route('POST', '/applications/dockerimage', 'write', createApp('dockerimage'));
route('POST', '/applications/dockercompose', 'write', async (r) => { r.body.build_pack = 'dockercompose'; return createApp('public')(r); });
route('GET', '/applications/{uuid}', 'read', (r) => appView(appOf(r.caller.teamId, r.params.uuid!), sensitive(r)));
route('PATCH', '/applications/{uuid}', 'write', (r) => {
  const a = appOf(r.caller.teamId, r.params.uuid!);
  const body = { ...r.body };
  if (body.domains !== undefined) { body.fqdn = body.domains; delete body.domains; }
  const u = updateApplication(a, body);
  return created({ uuid: u.uuid, domains: u.fqdn });
});
route('DELETE', '/applications/{uuid}', 'delete', async (r) => {
  const a = appOf(r.caller.teamId, r.params.uuid!);
  await deleteApplication(a, { deleteVolumes: bool(r.query.get('delete_volumes')) ?? true, deleteConfigurations: bool(r.query.get('delete_configurations')) ?? true });
  return { message: 'Application deletion request queued.' };
});
route('GET|POST', '/applications/{uuid}/start', 'deploy', (r) => {
  const a = appOf(r.caller.teamId, r.params.uuid!);
  const res = deployApplication(a, { force: bool(r.query.get('force') ?? r.body.force) ?? false, isApi: true, cancelMode: (str(r.query.get('cancel') ?? r.body.cancel) as 'queued' | 'building' | undefined) ?? 'none' });
  if (res.status === 'queue_full') return { status: 429, body: { message: res.message } } satisfies ApiResponse;
  return { message: res.status === 'skipped' ? res.message : 'Deployment request queued.', deployment_uuid: res.deployment_uuid };
});
route('GET|POST', '/applications/{uuid}/restart', 'deploy', (r) => {
  const a = appOf(r.caller.teamId, r.params.uuid!);
  const res = deployApplication(a, { restartOnly: true, isApi: true });
  if (res.status === 'queue_full') return { status: 429, body: { message: res.message } } satisfies ApiResponse;
  return { message: res.status === 'skipped' ? res.message : 'Restart request queued.', deployment_uuid: res.deployment_uuid };
});
route('GET|POST', '/applications/{uuid}/stop', 'deploy', (r) => { const a = appOf(r.caller.teamId, r.params.uuid!); void stopApplication(a); return { message: 'Application stopping request queued.' }; });
envRoutes('/applications/{uuid}', (r) => ({ type: 'application', id: appOf(r.caller.teamId, r.params.uuid!).id }));
route('GET', '/applications/{uuid}/logs', 'read:sensitive', async (r) => {
  const a = appOf(r.caller.teamId, r.params.uuid!);
  const server = serverOfApplication(a);
  const ps = await run(server, `docker ps ${`--filter ${q(`label=coolify.applicationUuid=${a.uuid}`)} --filter ${q('label=coolify.pullRequestId=0')}`} --format '{{.Names}}'`);
  const name = ps.stdout.trim().split('\n').filter(Boolean)[0];
  if (!name) throw new HttpError(400, 'Application is not running.');
  const logs = await run(server, `docker logs -n ${lines(r.query)} -t ${q(name)}`, { timeoutMs: 30000 });
  return { logs: (logs.stdout + logs.stderr).trimEnd() };
});
route('GET', '/applications/{uuid}/rollback-images', 'read', async (r) => rollbackImages(appOf(r.caller.teamId, r.params.uuid!)));
route('POST', '/applications/{uuid}/rollback', 'deploy', (r) => {
  const a = appOf(r.caller.teamId, r.params.uuid!);
  const commit = str(r.body.commit ?? r.body.tag);
  if (!commit) throw new HttpError(422, 'The commit field is required.');
  const res = deployApplication(a, { rollbackCommit: commit, isApi: true });
  if (res.status === 'queue_full') return { status: 429, body: { message: res.message } } satisfies ApiResponse;
  return { message: 'Rollback request queued.', deployment_uuid: res.deployment_uuid };
});

// databases (R-25)
route('GET', '/databases', 'read', (r) => ctx().store.all('databases').filter((d) => teamOfDatabase(d) === r.caller.teamId).map((d) => databaseView(d, sensitive(r))));
for (const engine of ENGINE_NAMES) {
  route('POST', `/databases/${engine}`, 'write', async (r) => {
    const { environment, destinationId } = placement(r);
    const creds: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.body)) if (/^(postgres|mysql|mariadb|mongo|redis|keydb|dragonfly|clickhouse)_/.test(k) && typeof v === 'string') creds[k] = v;
    const db = createDatabase(engine as DatabaseEngine, environment, ctx().store.get('destinations', destinationId)!, {
      name: str(r.body.name), description: str(r.body.description) ?? null, image: str(r.body.image), is_public: bool(r.body.is_public), public_port: r.body.public_port ? Number(r.body.public_port) : null, credentials: creds,
      limits_memory: str(r.body.limits_memory), limits_cpus: str(r.body.limits_cpus),
    });
    if (bool(r.body.instant_deploy)) void startDatabase(db);
    const view = databaseView(db, true);
    return created({ uuid: db.uuid, internal_db_url: view.internal_db_url, external_db_url: view.external_db_url });
  });
}
route('GET', '/databases/{uuid}', 'read', (r) => databaseView(dbOf(r.caller.teamId, r.params.uuid!), sensitive(r)));
route('PATCH', '/databases/{uuid}', 'write', (r) => {
  const d = dbOf(r.caller.teamId, r.params.uuid!);
  const patch: Partial<StandaloneDatabase> = {};
  if (r.body.name !== undefined) patch.name = String(r.body.name);
  if (r.body.description !== undefined) patch.description = str(r.body.description) ?? null;
  if (r.body.image !== undefined) patch.image = String(r.body.image);
  if (r.body.is_public !== undefined) patch.is_public = !!bool(r.body.is_public);
  if (r.body.public_port !== undefined) patch.public_port = r.body.public_port === null ? null : Number(r.body.public_port);
  if (r.body.limits_memory !== undefined) patch.limits_memory = String(r.body.limits_memory);
  if (r.body.limits_cpus !== undefined) patch.limits_cpus = String(r.body.limits_cpus);
  const creds = { ...d.credentials };
  for (const [k, v] of Object.entries(r.body)) if (k in d.credentials && typeof v === 'string') creds[k] = encrypt(v);
  patch.credentials = creds;
  ctx().store.update('databases', d.id, patch);
  return created({ uuid: d.uuid });
});
route('DELETE', '/databases/{uuid}', 'delete', async (r) => { await deleteDatabase(dbOf(r.caller.teamId, r.params.uuid!), { deleteVolumes: bool(r.query.get('delete_volumes')) ?? true }); return { message: 'Database deletion request queued.' }; });
route('GET|POST', '/databases/{uuid}/start', 'deploy', (r) => { void startDatabase(dbOf(r.caller.teamId, r.params.uuid!)); return { message: 'Database starting request queued.' }; });
route('GET|POST', '/databases/{uuid}/stop', 'deploy', (r) => { void stopDatabase(dbOf(r.caller.teamId, r.params.uuid!)); return { message: 'Database stopping request queued.' }; });
route('GET|POST', '/databases/{uuid}/restart', 'deploy', (r) => { void restartDatabase(dbOf(r.caller.teamId, r.params.uuid!)); return { message: 'Database restarting request queued.' }; });
envRoutes('/databases/{uuid}', (r) => ({ type: 'database', id: dbOf(r.caller.teamId, r.params.uuid!).id }));
route('GET', '/databases/{uuid}/backups', 'read', (r) => dbOf(r.caller.teamId, r.params.uuid!).backups);
route('POST', '/databases/{uuid}/backups', 'write', (r) => created(addBackup(dbOf(r.caller.teamId, r.params.uuid!), { frequency: String(r.body.frequency ?? 'daily'), enabled: bool(r.body.enabled), number_of_backups_locally: r.body.number_of_backups_locally ? Number(r.body.number_of_backups_locally) : undefined })));
route('POST', '/databases/{uuid}/backups/{backup_uuid}/run', 'write', async (r) => runBackup(dbOf(r.caller.teamId, r.params.uuid!), r.params.backup_uuid!));
route('GET', '/databases/{uuid}/logs', 'read:sensitive', async (r) => {
  const d = dbOf(r.caller.teamId, r.params.uuid!);
  const logs = await run(serverOfDatabase(d), `docker logs -n ${lines(r.query)} -t ${q(d.uuid)}`, { timeoutMs: 30000 });
  return { logs: (logs.stdout + logs.stderr).trimEnd() };
});

// services (R-26)
route('GET', '/services', 'read', (r) => ctx().store.all('services').filter((s) => teamOfService(s) === r.caller.teamId).map(serviceView));
route('POST', '/services', 'write', async (r) => {
  const { environment, destinationId } = placement(r);
  let raw = str(r.body.docker_compose_raw);
  if (raw && !raw.includes('services')) { try { raw = Buffer.from(raw, 'base64').toString('utf8'); } catch { /* not base64 */ } }
  const s = createService(environment, ctx().store.get('destinations', destinationId)!, { type: str(r.body.type), name: str(r.body.name), description: str(r.body.description) ?? null, docker_compose_raw: raw });
  if (bool(r.body.instant_deploy)) void startService(s);
  return created({ uuid: s.uuid, domains: s.applications.map((a) => a.fqdn).filter(Boolean) });
});
route('GET', '/services/templates', 'read', () => templates().map(({ compose: _c, ...t }) => t));
route('GET', '/services/{uuid}', 'read', (r) => serviceView(serviceOf(r.caller.teamId, r.params.uuid!)));
route('PATCH', '/services/{uuid}', 'write', (r) => {
  const s = serviceOf(r.caller.teamId, r.params.uuid!);
  const patch: Partial<Service> = {};
  if (r.body.name !== undefined) patch.name = String(r.body.name);
  if (r.body.description !== undefined) patch.description = str(r.body.description) ?? null;
  if (r.body.docker_compose_raw !== undefined) patch.docker_compose_raw = String(r.body.docker_compose_raw);
  if (Array.isArray(r.body.applications)) patch.applications = s.applications.map((a) => ({ ...a, ...((r.body.applications as Array<Record<string, unknown>>).find((x) => x.uuid === a.uuid || x.name === a.name) ?? {}), uuid: a.uuid, name: a.name })) as Service['applications'];
  ctx().store.update('services', s.id, patch);
  return created({ uuid: s.uuid });
});
route('DELETE', '/services/{uuid}', 'delete', async (r) => { await deleteService(serviceOf(r.caller.teamId, r.params.uuid!), { deleteVolumes: bool(r.query.get('delete_volumes')) ?? true }); return { message: 'Service deletion request queued.' }; });
route('GET|POST', '/services/{uuid}/start', 'deploy', (r) => { void startService(serviceOf(r.caller.teamId, r.params.uuid!)); return { message: 'Service starting request queued.' }; });
route('GET|POST', '/services/{uuid}/stop', 'deploy', (r) => { void stopService(serviceOf(r.caller.teamId, r.params.uuid!)); return { message: 'Service stopping request queued.' }; });
route('GET|POST', '/services/{uuid}/restart', 'deploy', (r) => { void restartService(serviceOf(r.caller.teamId, r.params.uuid!)); return { message: 'Service restarting request queued.' }; });
envRoutes('/services/{uuid}', (r) => ({ type: 'service', id: serviceOf(r.caller.teamId, r.params.uuid!).id }));

// deploy and deployments (R-14…R-18)
route('GET|POST', '/deploy', 'deploy', (r) => {
  const uuids = (str(r.query.get('uuid') ?? r.body.uuid) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const tag = str(r.query.get('tag') ?? r.body.tag);
  const force = bool(r.query.get('force') ?? r.body.force) ?? false;
  const pr = Number(r.query.get('pr') ?? r.body.pr ?? 0) || 0;
  if (!uuids.length && !tag) throw new HttpError(400, 'You must provide uuid or tag.');
  const out: Array<Record<string, unknown>> = [];
  const { store } = ctx();
  const targets = uuids.length ? uuids : [];
  for (const uuid of targets) {
    const a = store.byUuid('applications', uuid);
    if (a && teamOfApplication(a) === r.caller.teamId) {
      const res = deployApplication(a, { force, isApi: true, pullRequestId: pr, cancelMode: (str(r.query.get('cancel') ?? r.body.cancel) as 'queued' | 'building' | undefined) ?? 'none' });
      out.push({ message: res.status === 'queue_full' ? res.message : res.status === 'skipped' ? res.message : `Application ${a.name} deployment queued.`, resource_uuid: a.uuid, deployment_uuid: 'deployment_uuid' in res ? res.deployment_uuid : null, status: res.status });
      continue;
    }
    const d = store.byUuid('databases', uuid);
    if (d && teamOfDatabase(d) === r.caller.teamId) { void startDatabase(d); out.push({ message: `Database ${d.name} started.`, resource_uuid: d.uuid }); continue; }
    const s = store.byUuid('services', uuid);
    if (s && teamOfService(s) === r.caller.teamId) { void startService(s); out.push({ message: `Service ${s.name} started. It could take a while, be patient.`, resource_uuid: s.uuid }); continue; }
    out.push({ message: 'Resource not found.', resource_uuid: uuid });
  }
  return { deployments: out };
});
route('GET', '/deployments', 'read', (r) => ctx().store.all('deployments').filter((d) => (d.status === 'queued' || d.status === 'in_progress') && (() => { const a = ctx().store.get('applications', d.application_id); return !!a && teamOfApplication(a) === r.caller.teamId; })()).map((d) => deploymentView(d, { logs: false })));
route('GET', '/deployments/{uuid}', 'read', (r) => deploymentView(deploymentOf(r.caller.teamId, r.params.uuid!), { debug: bool(r.query.get('debug')) }));
route('POST', '/deployments/{uuid}/cancel', 'deploy', (r) => {
  const d = cancelDeployment(deploymentOf(r.caller.teamId, r.params.uuid!));
  return { message: 'Deployment cancelled successfully.', deployment_uuid: d.deployment_uuid, status: d.status };
});
route('GET', '/deployments/applications/{uuid}', 'read', (r) => {
  const a = appOf(r.caller.teamId, r.params.uuid!);
  const skip = Number(r.query.get('skip') ?? 0) || 0;
  const take = Math.min(100, Number(r.query.get('take') ?? 10) || 10);
  const all = ctx().store.where('deployments', (d) => d.application_id === a.id).sort((x, y) => y.id - x.id);
  return { count: all.length, deployments: all.slice(skip, skip + take).map((d) => deploymentView(d, { logs: false })) };
});

// ---------- dispatcher

export function callerFromToken(header: string | undefined): Caller | null {
  const m = /^Bearer\s+(.+)$/i.exec(header ?? '');
  if (!m) return null;
  const t = findToken(m[1]!.trim());
  if (!t) return null;
  ctx().store.update('api_tokens', t.id, { last_used_at: new Date().toISOString() });
  return { teamId: t.team_id, userId: t.user_id, abilities: t.abilities, via: 'token' };
}

export function callerFromSession(userId: number): Caller | null {
  const user = ctx().store.get('users', userId);
  if (!user) return null;
  const role = roleIn(user.current_team_id, user.id);
  if (!role) return null;
  return { teamId: user.current_team_id, userId: user.id, abilities: abilitiesForRole(role), via: 'session' };
}

export function matchRoute(method: string, path: string): { route: Route; params: Record<string, string> } | null {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.pattern.exec(path);
    if (!m) continue;
    const params: Record<string, string> = {};
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]!); });
    return { route: r, params };
  }
  return null;
}

export async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) { size += (c as Buffer).length; if (size > 10 * 1024 * 1024) throw new HttpError(413, 'Payload too large.'); chunks.push(c as Buffer); }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  const type = req.headers['content-type'] ?? '';
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  try { const v = JSON.parse(text) as unknown; return v && typeof v === 'object' ? v as Record<string, unknown> : {}; } catch { throw new HttpError(400, 'Invalid JSON body.'); }
}

/** Handles one /api/v1 request: 404 for unknown paths, then API toggle, auth (401) and ability (403). */
export async function handleApi(method: string, path: string, query: URLSearchParams, body: Record<string, unknown>, caller: Caller | null): Promise<ApiResponse> {
  const match = matchRoute(method, path);
  if (!match) return { status: 404, body: NOT_FOUND };
  const inst = ctx().store.all('instance_settings')[0];
  if (inst && !inst.is_api_enabled && caller?.via !== 'session') return { status: 403, body: { message: 'You are not allowed to access the API.', docs: 'https://coolify.io/docs/api-reference/authorization' } };
  if (!caller) return { status: 401, body: { message: 'Unauthenticated.' } };
  if (match.route.ability && !tokenHas({ abilities: caller.abilities }, match.route.ability)) return { status: 403, body: { message: 'Invalid ability provided.' } };
  try {
    const out = await match.route.handler({ method, path, params: match.params, query, body, caller });
    if (out && typeof out === 'object' && 'status' in out && 'body' in out && typeof (out as ApiResponse).status === 'number' && Object.keys(out).every((k) => ['status', 'body', 'type'].includes(k))) return out as ApiResponse;
    return { status: 200, body: out ?? null };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: e.body };
    console.error(e);
    return { status: 500, body: { message: e instanceof Error ? e.message : 'Server error.' } };
  }
}

void resourcesIn;
