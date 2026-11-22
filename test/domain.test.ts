// R-1…R-13, R-20, R-24, R-26 rules that need no Docker engine.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ctx } from '../src/context.ts';
import { newId } from '../src/ids.ts';
import { createProject, deleteProject, sortEnvironments, sortProjects, createEnvironment } from '../src/projects.ts';
import { createServer, createDestination, isFunctional, localhostServer, settingsOf, validateConnection, deleteServer, createPrivateKey } from '../src/servers.ts';
import { envsOf, plainValue, serializeEnv, updateEnv, upsertEnv } from '../src/envvars.ts';
import { applicationContainerName, defaultLabels, isGeneratedContainerName, parseDomains, traefikLabels, aggregateStatus, slug } from '../src/docker.ts';
import { proxyCompose, traefikCommands } from '../src/proxy.ts';
import { ROLE_RANK, roleAtLeast, rootTeam } from '../src/teams.ts';
import { magicVariables, parseTemplate, templates, createService } from '../src/services.ts';
import { cronMatches, isValidFrequency, createDatabase, databaseCompose, ENGINE_NAMES } from '../src/databases.ts';
import { freshInstance, makeApp } from './helpers.ts';
import { decrypt } from '../src/crypto.ts';
import { defaultAppSettings } from '../src/applications.ts';
import bcrypt from 'bcryptjs';

beforeEach(() => freshInstance());

test('creating a project creates exactly one environment named production (R-1)', () => {
  const p = createProject(rootTeam().id, 'Zeta');
  const envs = ctx().store.where('environments', (e) => e.project_id === p.id);
  assert.deepEqual(envs.map((e) => e.name), ['production']);
});

test('project order by lower-cased name; environment order production, staging, development, then natural (R-1)', () => {
  const t = rootTeam().id;
  for (const n of ['beta', 'Alpha', 'gamma']) createProject(t, n);
  assert.deepEqual(sortProjects(ctx().store.all('projects')).map((p) => p.name), ['Alpha', 'beta', 'gamma']);
  const p = createProject(t, 'order');
  for (const n of ['env10', 'Development', 'env2', 'STAGING', 'alpha']) createEnvironment(p, n);
  const names = sortEnvironments(ctx().store.where('environments', (e) => e.project_id === p.id)).map((e) => e.name);
  assert.deepEqual(names, ['production', 'STAGING', 'Development', 'alpha', 'env2', 'env10']);
});

test('deleting a project removes its environments and project shared variables (R-1)', () => {
  const p = createProject(rootTeam().id, 'gone');
  upsertEnv('project', p.id, { key: 'SHARED', value: 'x' });
  deleteProject(p);
  assert.equal(ctx().store.where('environments', (e) => e.project_id === p.id).length, 0);
  assert.equal(envsOf('project', p.id).length, 0);
});

test('public ids are URL-safe, unique, CUID2-shaped (R-2)', () => {
  const ids = new Set(Array.from({ length: 2000 }, () => newId()));
  assert.equal(ids.size, 2000);
  for (const id of [...ids].slice(0, 50)) assert.match(id, /^[a-z][a-z0-9]{23}$/);
  const p = createProject(rootTeam().id, 'u');
  assert.match(p.uuid, /^[a-z][a-z0-9]{23}$/);
});

test('instance records: root team id 0, localhost server id 0 with destination, undeletable (R-3)', () => {
  const root = rootTeam();
  assert.equal(root.id, 0);
  const local = localhostServer();
  assert.equal(local.id, 0);
  assert.equal(ctx().store.where('destinations', (d) => d.server_id === local.id)[0]!.network, 'coolify');
  assert.throws(() => deleteServer(local), /cannot be deleted/);
  assert.equal(ctx().store.all('memberships').find((m) => m.user_id === 0)!.role, 'owner');
});

test('roles compare by rank (R-4)', () => {
  assert.deepEqual(ROLE_RANK, { member: 1, admin: 2, owner: 3 });
  assert.ok(roleAtLeast('owner', 'admin'));
  assert.ok(!roleAtLeast('member', 'admin'));
});

test('server creation side effects (R-5)', () => {
  const s = createServer(rootTeam().id, { name: 'web-1', ip: '203.0.113.9' });
  const settings = settingsOf(s);
  assert.equal(settings.concurrent_builds, 2);
  assert.equal(settings.deployment_queue_limit, null);
  assert.equal(s.proxy.redirect_enabled, true);
  assert.equal(s.proxy.type, 'TRAEFIK');
  assert.equal(ctx().store.where('destinations', (d) => d.server_id === s.id)[0]!.network, 'coolify');
  const vars = envsOf('server', s.id);
  assert.deepEqual(vars.map((v) => [v.key, plainValue(v), v.is_literal]), [['COOLIFY_SERVER_UUID', s.uuid, true], ['COOLIFY_SERVER_NAME', 'web-1', true]]);
});

test('validation skips placeholder IPs and force-disabled servers (R-6) and functional rule (R-7)', async () => {
  const s = createServer(rootTeam().id, { name: 'ph', ip: '1.2.3.4' });
  assert.deepEqual(await validateConnection(s), { uptime: false, error: 'Server skipped.' });
  const s2 = createServer(rootTeam().id, { name: 'fd', ip: '203.0.113.10' });
  ctx().store.update('server_settings', settingsOf(s2).id, { force_disabled: true, is_reachable: true, is_usable: true });
  assert.deepEqual(await validateConnection(s2), { uptime: false, error: 'Server skipped.' });
  assert.equal(isFunctional(s2), false);
  ctx().store.update('server_settings', settingsOf(s2).id, { force_disabled: false });
  assert.equal(isFunctional(s2), true);
  ctx().store.update('server_settings', settingsOf(s2).id, { is_usable: false });
  assert.equal(isFunctional(s2), false);
});

test('private keys: generated ed25519 by default, encrypted at rest, fingerprint derived (R-8)', async () => {
  const k = await createPrivateKey(rootTeam().id, { name: 'gen' });
  assert.ok(k.private_key.startsWith('enc:v1:'));
  assert.match(decrypt(k.private_key), /BEGIN OPENSSH PRIVATE KEY/);
  assert.match(k.public_key, /^ssh-ed25519 /);
  assert.match(k.fingerprint, /^SHA256:/);
  const rsa = await createPrivateKey(rootTeam().id, { name: 'rsa', type: 'rsa' });
  assert.match(rsa.public_key, /^ssh-rsa /);
});

test('destination network names are validated (R-9)', async () => {
  const s = createServer(rootTeam().id, { name: 'n', ip: '203.0.113.11' });
  await assert.rejects(createDestination(s, 'bad', '-bad'), /Invalid network name/);
  await assert.rejects(createDestination(s, 'bad', 'has space'), /Invalid network name/);
  const d = await createDestination(s, 'ok', 'my.net_1-a');
  assert.equal(d.network, 'my.net_1-a');
});

test('proxy configuration matches Traefik v3.7 setup (R-10)', () => {
  const s = localhostServer();
  const doc = proxyCompose(s) as { name: string; services: { traefik: Record<string, unknown> } };
  const t = doc.services.traefik;
  assert.equal(doc.name, 'coolify-proxy');
  assert.equal(t.container_name, 'coolify-proxy');
  assert.equal(t.image, 'traefik:v3.7');
  assert.deepEqual(t.ports, ['80:80', '443:443', '443:443/udp', '8080:8080']);
  assert.deepEqual(t.healthcheck, { test: 'wget -qO- http://localhost:80/ping || exit 1', interval: '4s', timeout: '2s', retries: 5 });
  assert.deepEqual(t.labels, { 'traefik.enable': 'false', 'coolify.managed': 'true', 'coolify.proxy': 'true' });
  assert.ok((t.volumes as string[]).includes('/var/run/docker.sock:/var/run/docker.sock:ro'));
  assert.equal(traefikCommands().length, 14);
  assert.ok(traefikCommands().includes('--providers.docker.exposedbydefault=false'));
  assert.deepEqual(t.networks, ['coolify']);
});

test('traefik labels for https and http domains, basic auth, IPv6 (R-11)', () => {
  const labels = traefikLabels({ uuid: 'u1', domains: parseDomains('https://app.example.com,http://plain.example.com:8080/api,http://[2001:db8::1]'), onlyPort: 3000, basicAuth: { username: 'me', password: 'pw' } });
  assert.ok(labels.includes('traefik.enable=true'));
  assert.ok(labels.includes('traefik.http.routers.https-0-u1.rule=Host(`app.example.com`) && PathPrefix(`/`)'));
  assert.ok(labels.includes('traefik.http.routers.https-0-u1.entryPoints=https'));
  assert.ok(labels.includes('traefik.http.routers.https-0-u1.tls=true'));
  assert.ok(labels.includes('traefik.http.routers.https-0-u1.tls.certresolver=letsencrypt'));
  assert.ok(labels.includes('traefik.http.services.https-0-u1.loadbalancer.server.port=3000'));
  assert.ok(labels.includes('traefik.http.routers.http-0-u1.middlewares=redirect-to-https'));
  assert.ok(labels.includes('traefik.http.routers.http-1-u1.rule=Host(`plain.example.com`) && PathPrefix(`/api`)'));
  assert.ok(labels.includes('traefik.http.services.http-1-u1.loadbalancer.server.port=8080'));
  assert.ok(labels.includes('traefik.http.middlewares.http-1-u1-stripprefix.stripprefix.prefixes=/api'));
  assert.ok(!labels.some((l) => l.startsWith('traefik.http.routers.https-1-')));
  assert.ok(labels.includes('traefik.http.routers.http-2-u1.rule=Host(`2001:db8::1`) && PathPrefix(`/`)'));
  const auth = labels.find((l) => l.startsWith('traefik.http.middlewares.http-basic-auth-u1.basicauth.users=me:'))!;
  const hash = auth.split('me:')[1]!.replace(/\$\$/g, '$');
  assert.ok(bcrypt.compareSync('pw', hash));
  assert.match(hash, /^\$2[aby]\$10\$/);
  const noindex = traefikLabels({ uuid: 'u2', domains: parseDomains('https://n.example.com'), noindex: true });
  assert.ok(noindex.includes('traefik.http.middlewares.0-u2-noindex.headers.customresponseheaders.X-Robots-Tag=noindex, nofollow'));
});

test('ownership labels and status mapping (R-12)', () => {
  const labels = defaultLabels({ uuid: 'abc', name: 'My App', projectName: 'My Project', resourceName: 'Res', environment: 'production', pullRequestId: 0 });
  assert.deepEqual(labels.slice(0, 1), ['coolify.managed=true']);
  assert.ok(labels.includes('coolify.applicationUuid=abc'));
  assert.ok(labels.includes('coolify.type=application'));
  assert.ok(labels.includes('coolify.projectName=my-project'));
  assert.ok(labels.includes('coolify.pullRequestId=0'));
  const svc = defaultLabels({ uuid: 's', name: 'n', projectName: 'p', resourceName: 'r', environment: 'e', type: 'service', subType: 'application', subUuid: 'x', subName: 'Web App' });
  assert.ok(svc.includes('coolify.service.subName=web-app'));
  const db = defaultLabels({ uuid: 'd', name: 'n', projectName: 'p', resourceName: 'r', environment: 'e', type: 'database', subType: 'postgresql' });
  assert.ok(db.includes('coolify.databaseUuid=d') && db.includes('coolify.database.subType=postgresql'));
  assert.equal(aggregateStatus([{ state: 'running', health: 'healthy' }]), 'running:healthy');
  assert.equal(aggregateStatus([{ state: 'exited', health: null }]), 'exited');
  assert.equal(aggregateStatus([{ state: 'running', health: null }, { state: 'exited', health: null }]), 'degraded:unknown');
  assert.equal(slug('Héllo World!'), 'hello-world');
});

test('container naming (R-20)', () => {
  const app = { uuid: 'appuuid', custom_container_prefix: null, settings: defaultAppSettings() };
  const at = new Date(Date.UTC(2026, 10, 22, 7, 5, 9));
  assert.equal(applicationContainerName(app, 0, at), 'appuuid-20261122T070509');
  assert.equal(applicationContainerName(app, 12, at), 'appuuid-pr-12');
  assert.equal(applicationContainerName({ ...app, custom_container_prefix: 'web' }, 0, at), 'web-20261122T070509');
  assert.equal(applicationContainerName({ ...app, settings: { ...app.settings, is_consistent_container_name_enabled: true } }, 0, at), 'appuuid');
  assert.equal(applicationContainerName({ ...app, settings: { ...app.settings, is_consistent_container_name_enabled: true, custom_internal_name: 'api' } }, 0, at), 'api');
  assert.ok(isGeneratedContainerName('x-20261122T070509'));
  assert.ok(!isGeneratedContainerName('x-2026'));
});

test('environment variables: defaults, encryption, shown-once lock (R-24)', () => {
  const a = makeApp('envs');
  const v = upsertEnv('application', a.id, { key: 'API_KEY', value: 's3cret' });
  assert.equal(v.is_runtime, true);
  assert.equal(v.is_buildtime, true);
  assert.ok(v.value.startsWith('enc:v1:'));
  assert.equal(serializeEnv(v, true).value, 's3cret');
  const locked = updateEnv(v, { is_shown_once: true });
  assert.equal(serializeEnv(locked, true).value, null);
  const still = updateEnv(locked, { is_shown_once: false });
  assert.equal(still.is_shown_once, true);
  const replaced = updateEnv(still, { value: 'new' });
  assert.equal(plainValue(replaced), 'new');
  assert.equal(serializeEnv(replaced, true).value, null);
  assert.throws(() => upsertEnv('application', a.id, { key: '1BAD', value: 'x' }));
});

test('templates parse comment headers and magic variables (R-26)', () => {
  const t = parseTemplate('demo', '# documentation: https://x\n# slogan: S\n# category: c\n# tags: a, b\n# logo: l.svg\n# port: 80\n\nservices:\n  web:\n    image: nginx\n');
  assert.deepEqual([t.documentation, t.slogan, t.category, t.tags, t.logo, t.port], ['https://x', 'S', 'c', ['a', 'b'], 'l.svg', '80']);
  assert.ok(templates().length >= 5);
  assert.deepEqual(magicVariables(templates().find((x) => x.id === 'umami')!.compose).sort(), ['SERVICE_PASSWORD_64_UMAMI', 'SERVICE_PASSWORD_POSTGRES', 'SERVICE_URL_UMAMI_3000', 'SERVICE_USER_POSTGRES']);
  const p = createProject(rootTeam().id, 'svc');
  const env = ctx().store.where('environments', (e) => e.project_id === p.id)[0]!;
  const dest = ctx().store.where('destinations', (d) => d.server_id === 0)[0]!;
  const s = createService(env, dest, { type: 'umami' });
  const vars = Object.fromEntries(envsOf('service', s.id).map((v) => [v.key, plainValue(v)]));
  assert.equal(vars.SERVICE_PASSWORD_POSTGRES!.length, 32);
  assert.equal(vars.SERVICE_PASSWORD_64_UMAMI!.length, 64);
  assert.equal(vars.SERVICE_USER_POSTGRES!.length, 16);
  assert.match(vars.SERVICE_URL_UMAMI_3000!, new RegExp(`^http://umami-${s.uuid}\\.127\\.0\\.0\\.1\\.sslip\\.io$`));
  const umami = s.applications.find((a) => a.name === 'umami')!;
  assert.equal(umami.port, 3000);
  assert.equal(s.applications.find((a) => a.name === 'postgresql')!.is_database, true);
  const compose = JSON.parse(s.docker_compose!) as { services: Record<string, { labels: Record<string, string>; container_name: string }> };
  assert.equal(compose.services.umami!.labels['coolify.serviceUuid'], s.uuid);
  assert.equal(compose.services.umami!.labels['coolify.service.subName'], 'umami');
  assert.equal(compose.services.umami!.container_name, `umami-${s.uuid}`);
  assert.ok(Object.keys(compose.services.umami!.labels).some((k) => k.endsWith('loadbalancer.server.port') && compose.services.umami!.labels[k] === '3000'));
});

test('databases: nine engines with labels and backups schedule (R-25)', () => {
  assert.deepEqual(ENGINE_NAMES, ['postgresql', 'mysql', 'mariadb', 'mongodb', 'redis', 'keydb', 'dragonfly', 'clickhouse', 'sqlite']);
  const p = createProject(rootTeam().id, 'db');
  const env = ctx().store.where('environments', (e) => e.project_id === p.id)[0]!;
  const dest = ctx().store.where('destinations', (d) => d.server_id === 0)[0]!;
  for (const engine of ENGINE_NAMES) {
    const db = createDatabase(engine, env, dest);
    const doc = databaseCompose(db) as { services: Record<string, { labels: Record<string, string>; container_name: string }> };
    const svc = doc.services[db.uuid]!;
    assert.equal(svc.container_name, db.uuid);
    assert.equal(svc.labels['coolify.type'], 'database');
    assert.equal(svc.labels['coolify.database.subType'], engine);
  }
  assert.ok(isValidFrequency('daily') && isValidFrequency('*/15 * * * *') && !isValidFrequency('nope'));
  assert.ok(cronMatches('*/15 * * * *', new Date(Date.UTC(2026, 0, 1, 3, 30))));
  assert.ok(!cronMatches('0 0 * * *', new Date(Date.UTC(2026, 0, 1, 3, 30))));
});
