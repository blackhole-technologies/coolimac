// R-27, R-28, R-4 over real HTTP.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import { createApp } from '../src/web.ts';
import { ctx } from '../src/context.ts';
import { createToken, createUser, rootTeam } from '../src/teams.ts';
import { setJobRunner } from '../src/queue.ts';
import { freshInstance, makeFunctional } from './helpers.ts';
import type { Ability } from '../src/types.ts';

let server: HttpServer;
let base = '';
const tokens: Record<string, string> = {};

before(async () => {
  freshInstance();
  makeFunctional();
  setJobRunner(() => new Promise<void>(() => { /* deployments stay in progress */ }));
  server = createApp();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const root = rootTeam();
  const mk = (name: string, ab: Ability[], teamId = root.id) => { tokens[name] = createToken(name, teamId, 0, ab).plain; };
  mk('all', ['read', 'read:sensitive', 'write', 'write:sensitive', 'deploy', 'delete']);
  mk('read', ['read']);
  const other = createUser('Other', 'other@example.com', 'password123');
  tokens.other = createToken('other', other.current_team_id, other.id, ['read', 'write', 'deploy', 'delete']).plain;
});
after(() => server.close());

async function call(method: string, path: string, token?: string, body?: unknown): Promise<{ status: number; body: unknown; text: string }> {
  const r = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* text */ }
  return { status: r.status, body: parsed, text };
}

test('health answers OK on both paths; 503 while migrations run (R-27)', async () => {
  assert.deepEqual([(await call('GET', '/api/health')).status, (await call('GET', '/api/health')).text], [200, 'OK']);
  assert.equal((await call('GET', '/api/v1/health')).text, 'OK');
  ctx().store.migrating = true;
  const m = await call('GET', '/api/health');
  ctx().store.migrating = false;
  assert.deepEqual([m.status, m.text], [503, 'Database migrations are running.']);
});

test('version is plain text and needs a token (R-27)', async () => {
  assert.equal((await call('GET', '/api/v1/version')).status, 401);
  const v = await call('GET', '/api/v1/version', tokens.read);
  assert.equal(v.status, 200);
  assert.match(v.text, /^\d+\.\d+\.\d+/);
});

test('unknown paths answer the 404 body for any method (R-27)', async () => {
  for (const m of ['GET', 'POST', 'DELETE', 'PATCH']) {
    const r = await call(m, '/api/v1/nope/nothing', tokens.all);
    assert.equal(r.status, 404);
    assert.deepEqual(r.body, { message: 'Not found.', docs: 'https://coolify.io/docs' });
  }
  assert.equal((await call('GET', '/api/whatever')).status, 404);
});

test('401 without or with a bad token; 403 on a missing ability (R-27)', async () => {
  assert.equal((await call('GET', '/api/v1/projects')).status, 401);
  assert.equal((await call('GET', '/api/v1/projects', 'bogus')).status, 401);
  const r = await call('POST', '/api/v1/projects', tokens.read, { name: 'x' });
  assert.equal(r.status, 403);
});

test('projects CRUD; a new project has production; another team sees nothing (R-28, R-1, R-4)', async () => {
  const c = await call('POST', '/api/v1/projects', tokens.all, { name: 'Shop', description: 'd' });
  assert.equal(c.status, 201);
  const uuid = (c.body as { uuid: string }).uuid;
  const g = await call('GET', `/api/v1/projects/${uuid}`, tokens.all);
  assert.deepEqual((g.body as { environments: Array<{ name: string }> }).environments.map((e) => e.name), ['production']);
  const env = await call('GET', `/api/v1/projects/${uuid}/production`, tokens.all);
  assert.equal(env.status, 200);
  assert.equal((await call('GET', `/api/v1/projects/${uuid}`, tokens.other)).status, 404);
  assert.equal((await call('DELETE', `/api/v1/projects/${uuid}`, tokens.other)).status, 404);
  assert.ok(!((await call('GET', '/api/v1/projects', tokens.other)).body as Array<{ uuid: string }>).some((p) => p.uuid === uuid));
});

test('application create, envs with masking, deploy and deployments (R-28, R-24, R-27)', async () => {
  const p = await call('POST', '/api/v1/projects', tokens.all, { name: 'Apps' });
  const projectUuid = (p.body as { uuid: string }).uuid;
  const serverUuid = ctx().store.get('servers', 0)!.uuid;
  const a = await call('POST', '/api/v1/applications/dockerimage', tokens.all, { project_uuid: projectUuid, environment_name: 'production', server_uuid: serverUuid, docker_registry_image_name: 'nginx', docker_registry_image_tag: 'alpine', ports_exposes: '80' });
  assert.equal(a.status, 201);
  const appUuid = (a.body as { uuid: string }).uuid;
  assert.equal((await call('POST', `/api/v1/applications/${appUuid}/envs`, tokens.all, { key: 'SECRET', value: 'v1' })).status, 201);
  assert.equal((await call('POST', `/api/v1/applications/${appUuid}/envs`, tokens.all, { key: 'SECRET', value: 'v1' })).status, 409);
  const sens = await call('GET', `/api/v1/applications/${appUuid}/envs`, tokens.all);
  assert.equal((sens.body as Array<{ value: string }>)[0]!.value, 'v1');
  const masked = await call('GET', `/api/v1/applications/${appUuid}/envs`, tokens.read);
  assert.equal((masked.body as Array<{ value: string | null }>)[0]!.value, null);
  const bulk = await call('PATCH', `/api/v1/applications/${appUuid}/envs/bulk`, tokens.all, { data: [{ key: 'A', value: '1' }, { key: 'B', value: '2' }] });
  assert.equal(bulk.status, 201);
  assert.equal((await call('GET', `/deploy?uuid=${appUuid}`, tokens.all)).status, 200); // SPA route, not API
  assert.equal((await call('GET', `/api/v1/deploy?uuid=${appUuid}`, tokens.read)).status, 403);
  const d = await call('GET', `/api/v1/deploy?uuid=${appUuid}`, tokens.all);
  const dep = (d.body as { deployments: Array<{ deployment_uuid: string; resource_uuid: string }> }).deployments[0]!;
  assert.equal(dep.resource_uuid, appUuid);
  const again = await call('GET', `/api/v1/deploy?uuid=${appUuid}`, tokens.all);
  assert.equal((again.body as { deployments: Array<{ message: string }> }).deployments[0]!.message, 'Deployment already queued for this commit.');
  const list = await call('GET', '/api/v1/deployments', tokens.all);
  assert.ok((list.body as Array<{ deployment_uuid: string }>).some((x) => x.deployment_uuid === dep.deployment_uuid));
  const one = await call('GET', `/api/v1/deployments/${dep.deployment_uuid}`, tokens.all);
  assert.equal((one.body as { status: string }).status, 'in_progress');
  const byApp = await call('GET', `/api/v1/deployments/applications/${appUuid}`, tokens.all);
  assert.equal((byApp.body as { count: number }).count, 1);
  assert.equal((await call('GET', `/api/v1/deployments/${dep.deployment_uuid}`, tokens.other)).status, 404);
  const cancel = await call('POST', `/api/v1/deployments/${dep.deployment_uuid}/cancel`, tokens.all);
  assert.equal((cancel.body as { status: string }).status, 'cancelled-by-user');
  assert.equal((await call('GET', '/api/v1/resources', tokens.all)).status, 200);
});

test('servers, keys, proxy and teams routes (R-28)', async () => {
  const k = await call('POST', '/api/v1/security/keys', tokens.all, { name: 'k1' });
  assert.equal(k.status, 201);
  const keyUuid = (k.body as { uuid: string }).uuid;
  assert.equal(((await call('GET', `/api/v1/security/keys/${keyUuid}`, tokens.read)).body as { private_key: string | null }).private_key, null);
  assert.match(((await call('GET', `/api/v1/security/keys/${keyUuid}`, tokens.all)).body as { private_key: string }).private_key, /OPENSSH/);
  const s = await call('POST', '/api/v1/servers', tokens.all, { name: 'remote', ip: '203.0.113.20', private_key_uuid: keyUuid });
  assert.equal(s.status, 201);
  const sUuid = (s.body as { uuid: string }).uuid;
  assert.equal(((await call('GET', `/api/v1/servers/${sUuid}/proxy`, tokens.all)).body as { type: string }).type, 'TRAEFIK');
  assert.deepEqual(((await call('GET', `/api/v1/servers/${sUuid}/domains`, tokens.all)).body as unknown[]).length, 1);
  assert.equal((await call('GET', `/api/v1/servers/${sUuid}`, tokens.other)).status, 404);
  assert.equal((await call('DELETE', `/api/v1/servers/${ctx().store.get('servers', 0)!.uuid}`, tokens.all)).status, 400);
  // What "Put it online" does for a tried repository: an application on the remote server, made from its address.
  const projectUuid = ((await call('POST', '/api/v1/projects', tokens.all, { name: 'online' })).body as { uuid: string }).uuid;
  const online = await call('POST', '/api/v1/applications/public', tokens.all, { project_uuid: projectUuid, environment_name: 'production', server_uuid: sUuid, name: 'Solar-System-3D', git_repository: 'https://github.com/N3rson/Solar-System-3D', git_branch: 'main', base_directory: '/', build_pack: 'railpack', ports_exposes: '3000' });
  assert.equal(online.status, 201, JSON.stringify(online.body));
  const made = (await call('GET', `/api/v1/applications/${(online.body as { uuid: string }).uuid}`, tokens.all)).body as { git_repository: string; build_pack: string };
  assert.deepEqual([made.git_repository, made.build_pack], ['https://github.com/N3rson/Solar-System-3D', 'railpack']);
  assert.equal((await call('GET', '/api/v1/teams', tokens.all)).status, 200);
  assert.equal(((await call('GET', '/api/v1/team/members', tokens.all)).body as unknown[]).length, 1);
});

test('the API can be switched off instance-wide (R-27)', async () => {
  const inst = ctx().store.all('instance_settings')[0]!;
  ctx().store.update('instance_settings', inst.id, { is_api_enabled: false });
  const r = await call('GET', '/api/v1/projects', tokens.all);
  ctx().store.update('instance_settings', inst.id, { is_api_enabled: true });
  assert.equal(r.status, 403);
  assert.equal((await call('GET', '/api/health')).status, 200);
});
