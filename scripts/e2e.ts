// End-to-end run against a live instance and its engine machine (set COOLIFY_ENGINE_NAME as the server has it):
//   node scripts/e2e.ts http://127.0.0.1:<port> owner@example.com password123 [step...]
// Steps: setup, deploy, unhealthy, ports, proxy, database, service, git, railpack, ssh, cleanup (default: all but cleanup).
const [base = '', email = '', password = '', ...steps] = process.argv.slice(2);
if (!base) { console.error('usage: node scripts/e2e.ts <base-url> <email> <password> [steps]'); process.exit(2); }
const want = (s: string) => steps.length === 0 ? s !== 'cleanup' : steps.includes(s);
let cookie = '';
let token = '';

async function ui(method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(base + path, { method, headers: { 'x-coolify-ui': '1', 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0]!;
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}

async function api(method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(`${base}/api/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${t}`);
  try { return JSON.parse(t); } catch { return t; }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function check(cond: unknown, what: string): void { console.log(`${cond ? 'PASS' : 'FAIL'} ${what}`); if (!cond) process.exitCode = 1; }

async function waitDeployment(uuid: string, timeoutS = 600): Promise<any> {
  for (let i = 0; i < timeoutS; i++) {
    const d = await api('GET', `/deployments/${uuid}`);
    if (['finished', 'failed', 'cancelled-by-user'].includes(d.status)) return d;
    await sleep(1000);
  }
  throw new Error('deployment timed out');
}

function printLog(d: any): void {
  for (const l of d.logs as Array<{ output: string; type: string }>) if (l.output) console.log(`   ${l.type === 'stderr' ? '!' : ' '} ${l.output}`);
}

// `docker …` commands run inside the engine machine (src/machine.ts); anything else (curl) runs on the Mac.
async function sh(cmd: string): Promise<string> {
  const { execSync, execFileSync } = await import('node:child_process');
  const { containerBin, engineExecArgs } = await import('../src/machine.ts');
  try {
    if (cmd.startsWith('docker ')) return execFileSync(containerBin(), engineExecArgs(cmd).filter((a) => a !== '-i'), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e: any) { return String(e.stdout ?? '') + String(e.stderr ?? ''); }
}

async function main(): Promise<void> {
  await ui('POST', '/ui/login', { email, password });
  token = (await ui('POST', '/ui/tokens', { name: `e2e-${Date.now()}`, abilities: ['read', 'read:sensitive', 'write', 'write:sensitive', 'deploy', 'delete'] })).token;
  const servers = await api('GET', '/servers');
  const local = servers.find((s: any) => s.is_localhost);
  let state: any = {};
  const stateFile = new URL('../.state/e2e/state.json', import.meta.url).pathname;
  const fs = await import('node:fs');
  if (fs.existsSync(stateFile)) state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));

  if (want('setup')) {
    const v = await api('POST', `/servers/${local.uuid}/validate`, { wait: true });
    console.log('validation:', v.logs);
    check(v.uptime === true && v.is_usable === true, 'localhost server validated: reachable and usable (R-6, R-33)');
    const p = await api('POST', '/projects', { name: `E2E ${new Date().toISOString().slice(11, 19)}` });
    state.project = p.uuid;
    const app = await api('POST', '/applications/dockerfile', {
      project_uuid: p.uuid, environment_name: 'production', server_uuid: local.uuid, name: 'hello',
      dockerfile: 'FROM nginx:alpine\nARG GREETING=none\nRUN echo "hello $GREETING" > /usr/share/nginx/html/index.html\n',
      ports_exposes: '80', domains: 'http://hello.127.0.0.1.sslip.io', health_check_enabled: true, health_check_path: '/', health_check_interval: 2, health_check_start_period: 1, health_check_retries: 15,
    });
    state.app = app.uuid;
    await api('POST', `/applications/${app.uuid}/envs`, { key: 'GREETING', value: 'from-coolify-macos-v1' });
    save();
  }

  if (want('deploy')) {
    const r = await api('POST', `/applications/${state.app}/start`);
    const d = await waitDeployment(r.deployment_uuid);
    printLog(d);
    check(d.status === 'finished', `first deployment finished (${d.status}) (R-19, R-21, R-22)`);
    const outputs = (d.logs as any[]).map((l) => l.output);
    check(outputs.includes(`Preparing container with helper image: coolify-macos-helper:3`), 'helper log line (R-19)');
    check(outputs.includes('Rolling update started.') && outputs.includes('Rolling update completed.'), 'rolling update lines (R-21)');
    check(outputs.some((o) => /^Attempt \d+ of 15 \| Healthcheck status: healthy$/.test(o)) && outputs.includes('New container is healthy.'), 'health check lines (R-22)');
    check(outputs.includes(`Gracefully shutting down build container: ${d.deployment_uuid}`), 'helper shutdown line (R-19)');
    check(!outputs.some((o) => o.includes('from-coolify-macos-v1')), 'env value redacted from logs (R-23)');
    const ps = await sh(`docker ps --filter label=coolify.applicationUuid=${state.app} --format '{{.Names}} {{.Status}}'`);
    console.log('   containers:', ps.trim());
    check(/-\d{8}T\d{6} Up .*healthy/.test(ps), 'one healthy container with a generated name (R-20)');
    const name = ps.trim().split(' ')[0]!;
    const body = await sh(`docker exec ${name} wget -qO- http://127.0.0.1/`);
    check(body.includes('hello from-coolify-macos-v1'), 'build-time variable reached the build (R-24)');
    const env = await sh(`docker exec ${name} printenv COOLIFY_RESOURCE_UUID COOLIFY_CONTAINER_NAME COOLIFY_URL`);
    check(env.includes(state.app) && env.includes(name) && env.includes('http://hello.127.0.0.1.sslip.io'), 'generated COOLIFY_* variables present at runtime (R-24)');
    const labels = await sh(`docker inspect --format '{{json .Config.Labels}}' ${name}`);
    const L = JSON.parse(labels);
    check(L['coolify.managed'] === 'true' && L['coolify.type'] === 'application' && L['coolify.applicationUuid'] === state.app, 'ownership labels on container (R-12)');
    check(L['traefik.http.routers.http-0-' + state.app + '.rule'] === 'Host(`hello.127.0.0.1.sslip.io`) && PathPrefix(`/`)', 'traefik router label on container (R-11)');
    state.firstContainer = name;
    // second healthy deployment replaces the first only after health
    const r2 = await api('POST', `/applications/${state.app}/start?force=true`);
    const d2 = await waitDeployment(r2.deployment_uuid);
    const ps2 = await sh(`docker ps --filter label=coolify.applicationUuid=${state.app} --format '{{.Names}}'`);
    check(d2.status === 'finished' && !ps2.includes(name) && ps2.trim().split('\n').length === 1, 'second deployment replaced the old container after health passed (R-21)');
    state.goodContainer = ps2.trim();
    save();
  }

  if (want('unhealthy')) {
    await api('PATCH', `/applications/${state.app}`, { health_check_path: '/does-not-exist', health_check_retries: 3 });
    const r = await api('POST', `/applications/${state.app}/start?force=true`);
    const d = await waitDeployment(r.deployment_uuid);
    printLog(d);
    const outputs = (d.logs as any[]).map((l) => l.output);
    check(d.status === 'failed' && d.finished_at, 'unhealthy deployment ends failed with finished_at (R-22, R-18)');
    check(outputs.includes('New container is not healthy, rolling back to the old container.'), 'rollback line (R-22)');
    const ps = await sh(`docker ps --filter label=coolify.applicationUuid=${state.app} --format '{{.Names}}'`);
    check(ps.trim() === state.goodContainer, `old container keeps serving (${ps.trim()}) (R-22)`);
    await api('PATCH', `/applications/${state.app}`, { health_check_path: '/', health_check_retries: 15 });
  }

  if (want('ports')) {
    await api('PATCH', `/applications/${state.app}`, { ports_mappings: '18089:80' });
    const r = await api('POST', `/applications/${state.app}/start?force=true`);
    const d = await waitDeployment(r.deployment_uuid);
    const outputs = (d.logs as any[]).map((l) => l.output);
    check(outputs.includes('Application has ports mapped to the host system, rolling update is not supported.'), 'host port mapping disables rolling update (R-21)');
    const body = await (await fetch('http://127.0.0.1:18089/')).text().catch(() => '');
    check(d.status === 'finished' && body.includes('hello'), 'mapped port serves the app on the Mac (R-33)');
    await api('PATCH', `/applications/${state.app}`, { ports_mappings: '' });
    const r2 = await api('POST', `/applications/${state.app}/start?force=true`);
    await waitDeployment(r2.deployment_uuid);
  }

  if (want('proxy')) {
    const out = await api('POST', `/servers/${local.uuid}/proxy/start`);
    check(out.ok, 'proxy started (R-10)');
    await sleep(4000);
    const r = await sh("curl -s -m 5 -H 'Host: hello.127.0.0.1.sslip.io' http://127.0.0.1/");
    check(r.includes('hello from-coolify-macos-v1'), 'proxy routes the domain to the app (R-11)');
    const insp = await sh("docker inspect --format '{{.Config.Image}} {{json .Config.Labels}}' coolify-proxy");
    check(insp.startsWith('traefik:v3.7') && insp.includes('"coolify.proxy":"true"'), 'proxy container traefik:v3.7 with coolify labels (R-10)');
  }

  if (want('database')) {
    const db = await api('POST', '/databases/postgresql', { project_uuid: state.project, environment_name: 'production', server_uuid: local.uuid, name: 'pg' });
    state.db = db.uuid; save();
    await api('POST', `/databases/${db.uuid}/start`);
    let st = '';
    for (let i = 0; i < 90; i++) { st = (await api('GET', `/databases/${db.uuid}`)).status; if (st === 'running:healthy') break; await sleep(2000); }
    check(st === 'running:healthy', `postgres database running and healthy (${st}) (R-25)`);
    const b = await api('POST', `/databases/${db.uuid}/backups`, { frequency: 'daily' });
    const ex = await api('POST', `/databases/${db.uuid}/backups/${b.uuid}/run`);
    check(ex.status === 'success' && ex.size > 0, `backup written (${ex.filename}, ${ex.size} bytes) (R-25)`);
    const logs = await api('GET', `/databases/${db.uuid}/logs?lines=5`);
    check(typeof logs.logs === 'string' && logs.logs.split('\n').length <= 5, 'database logs with a line count (R-32)');
  }

  if (want('service')) {
    const s = await api('POST', '/services', { project_uuid: state.project, environment_name: 'production', server_uuid: local.uuid, type: 'whoami', instant_deploy: true });
    state.service = s.uuid; save();
    let st = '';
    for (let i = 0; i < 60; i++) { st = (await api('GET', `/services/${s.uuid}`)).status; if (st.startsWith('running')) break; await sleep(2000); }
    check(st.startsWith('running'), `whoami service running (${st}) (R-26)`);
    const host = new URL(s.domains[0]).hostname;
    const r = await sh(`curl -s -m 5 -H 'Host: ${host}' http://127.0.0.1/`);
    check(r.includes('Hostname:'), `service routed by its generated URL ${host} (R-26)`);
  }

  // Public git sources with the Dockerfile, static and Docker Compose build packs (R-13).
  if (want('git')) {
    const repo = 'https://github.com/coollabsio/coolify-examples';
    const common = { project_uuid: state.project, environment_name: 'production', server_uuid: local.uuid, git_repository: repo, git_branch: 'main' };
    const deploy = async (uuid: string): Promise<any> => { const r = await api('POST', `/applications/${uuid}/start`); const d = await waitDeployment(r.deployment_uuid, 900); if (d.status !== 'finished') printLog(d); return d; };
    const containerOf = async (uuid: string): Promise<string> => (await sh(`docker ps --filter label=coolify.applicationUuid=${uuid} --format '{{.Names}}'`)).trim().split('\n')[0] ?? '';

    const df = await api('POST', '/applications/public', { ...common, name: 'git-dockerfile', build_pack: 'dockerfile', base_directory: '/dockerfile/multi-stage', ports_exposes: '80', health_check_enabled: true, health_check_interval: 2, health_check_start_period: 1, health_check_retries: 15 });
    state.gitApps = [df.uuid]; save();
    const d1 = await deploy(df.uuid);
    const out1 = (d1.logs as any[]).map((l) => l.output as string);
    check(d1.status === 'finished', `public repo + dockerfile pack deployed (${d1.status}) (R-13)`);
    check(out1.some((o) => o.startsWith(`Importing ${repo}:main`)) && /^[0-9a-f]{40}$/.test(String(d1.commit)), `repository imported and commit recorded (${d1.commit}) (R-13, R-19)`);
    const c1 = await containerOf(df.uuid);
    check((await sh(`docker exec ${c1} wget -qO- http://127.0.0.1/`)).includes('<h1>hello</h1>'), 'base-directory Dockerfile built and serving (R-13)');

    const st = await api('POST', '/applications/public', { ...common, name: 'git-static', build_pack: 'static', base_directory: '/static', publish_directory: '/' });
    state.gitApps.push(st.uuid); save();
    const d2 = await deploy(st.uuid);
    check(d2.status === 'finished', `public repo + static pack deployed (${d2.status}) (R-13)`);
    const c2 = await containerOf(st.uuid);
    const page = await sh(`docker exec ${c2} wget -qO- http://127.0.0.1/index.html`);
    const img = (await sh(`docker inspect --format '{{.Config.Image}}' ${c2}`)).trim();
    check(page.includes('<html') && img.startsWith(`${st.uuid}:`), `static site served by nginx from image ${img} (R-13)`);

    const cp = await api('POST', '/applications/dockercompose', { ...common, name: 'git-compose', base_directory: '/internal/preserve-repo-env', docker_compose_location: '/docker-compose.yaml' });
    state.gitApps.push(cp.uuid); save();
    await api('POST', `/applications/${cp.uuid}/envs`, { key: 'WEB_PORT', value: '18091' });
    const d3 = await deploy(cp.uuid);
    check(d3.status === 'finished', `public repo + dockercompose pack deployed (${d3.status}) (R-13)`);
    const ps3 = await sh(`docker ps --filter label=coolify.applicationUuid=${cp.uuid} --format '{{.Names}} {{.Label "coolify.serviceName"}}'`);
    let served = ''; for (let i = 0; i < 10 && !served.includes('Welcome to nginx'); i++) { served = await sh('curl -s -m 5 http://127.0.0.1:18091/'); if (!served.includes('Welcome')) await sleep(1000); }
    check(/ web$/m.test(ps3.trim()) && served.includes('Welcome to nginx'), `compose service "web" labelled coolify.serviceName=web and its env-interpolated port 18091 serves (R-12, R-13, R-24)`);
  }

  // Railpack build pack from a public repository (R-13): the Go gin example (its image has no curl/wget, so no health check), reached through the proxy on /user/e2e (Traefik answers /ping itself).
  if (want('railpack')) {
    const rp = await api('POST', '/applications/public', { project_uuid: state.project, environment_name: 'production', server_uuid: local.uuid, git_repository: 'https://github.com/coollabsio/coolify-examples', git_branch: 'main', name: 'git-railpack', build_pack: 'railpack', base_directory: '/go/gin', ports_exposes: '3000', domains: 'http://railpack.127.0.0.1.sslip.io' });
    state.gitApps = [...(state.gitApps ?? []), rp.uuid]; save();
    await api('POST', `/applications/${rp.uuid}/envs`, { key: 'BUILD_SECRET_E2E', value: 'railpack-secret-value', is_buildtime: true });
    const r = await api('POST', `/applications/${rp.uuid}/start`);
    const d = await waitDeployment(r.deployment_uuid, 1500);
    const out = (d.logs as any[]).map((l) => l.output as string);
    if (d.status !== 'finished') printLog(d);
    check(d.status === 'finished' && out.includes('Generating Railpack build plan.') && out.includes('Building docker image with Railpack.'), `public repo + railpack pack deployed (${d.status}) (R-13)`);
    check(!out.some((o) => o.includes('railpack-secret-value')), 'build-time value redacted from the Railpack log (R-23)');
    const name = (await sh(`docker ps --filter label=coolify.applicationUuid=${rp.uuid} --format '{{.Names}}'`)).trim().split('\n')[0] ?? '';
    const history = await sh(`docker history --no-trunc --format '{{.CreatedBy}}' ${rp.uuid}:${d.commit}`);
    let pong = ''; for (let i = 0; i < 15 && !pong.includes('"user":"e2e"'); i++) { pong = await sh("curl -s -m 5 -H 'Host: railpack.127.0.0.1.sslip.io' http://127.0.0.1/user/e2e"); if (!pong.includes('e2e')) await sleep(1000); }
    check(name && pong.includes('"user":"e2e"') && !history.includes('railpack-secret-value'), `Railpack image ${rp.uuid}:${String(d.commit).slice(0, 7)} runs as ${name}, answers /user/e2e through the proxy (${pong.trim()}); secret absent from image history (R-11, R-13, R-24)`);
  }

  // A remote server over SSH (R-5, R-6, R-7, R-34): a throwaway sshd + Docker CLI container on 127.0.0.1:2222 that drives
  // the Mac's Docker engine through its socket. Host keys are regenerated on every container start.
  if (want('ssh')) {
    const { execSync } = await import('node:child_process');
    const dockerfile = 'FROM docker:cli\nRUN apk add --no-cache openssh-server bash && sed -i "s/^root:!/root:*/" /etc/shadow\nCMD ["sh","-c","ssh-keygen -A >/dev/null && mkdir -p /root/.ssh && printf \'%s\\\\n\' \\"$AUTH_KEY\\" > /root/.ssh/authorized_keys && chmod 700 /root/.ssh && chmod 600 /root/.ssh/authorized_keys && exec /usr/sbin/sshd -D -e -o PermitRootLogin=prohibit-password"]\n';
    execSync('docker build -q -t coolify-macos-sshtest:1 -', { input: dockerfile, stdio: ['pipe', 'ignore', 'inherit'], env: { ...process.env, BUILDX_CONFIG: new URL('../.state/buildx', import.meta.url).pathname } });
    const key = await api('POST', '/security/keys', { name: 'e2e ssh key' });
    const pub = (await api('GET', `/security/keys/${key.uuid}`)).public_key as string;
    const startSshd = async () => {
      await sh('docker rm -f coolify-macos-sshtest');
      execSync(`docker run -d --name coolify-macos-sshtest -p 127.0.0.1:2222:22 -v /var/run/docker.sock:/var/run/docker.sock -e AUTH_KEY='${pub.trim()}' coolify-macos-sshtest:1`, { stdio: 'ignore' });
      await sleep(2500);
    };
    await startSshd();
    const srv = await api('POST', '/servers', { name: 'ssh-e2e', ip: '127.0.0.1', port: 2222, user: 'root', private_key_uuid: key.uuid, proxy_type: 'none' });
    state.sshServer = srv.uuid; state.sshKey = key.uuid; save();
    const v1 = await api('POST', `/servers/${srv.uuid}/validate`, { wait: true });
    console.log('   validation:', v1.logs.replace(/\n/g, ' | '));
    const s1 = await api('GET', `/servers/${srv.uuid}`);
    check(v1.uptime && v1.is_usable && s1.is_reachable && s1.is_usable, 'remote server validated over SSH: reachable and usable (R-6)');
    check(/^SHA256:/.test(s1.settings.ssh_host_key_fingerprint ?? ''), `host key pinned on first contact (${s1.settings.ssh_host_key_fingerprint}) (R-6)`);
    const dirs = await sh('docker exec coolify-macos-sshtest ls /data/coolify');
    check(['applications', 'databases', 'services', 'backups', 'proxy'].every((d) => dirs.includes(d)), `upstream data layout created on the server: ${dirs.trim().split('\n').join(' ')} (R-34)`);
    await startSshd(); // new host keys
    const v2 = await api('POST', `/servers/${srv.uuid}/validate`, { wait: true });
    const s2 = await api('GET', `/servers/${srv.uuid}`);
    check(!v2.uptime && /Host key verification failed/.test(v2.error ?? '') && s2.settings.ssh_host_key_pending_fingerprint && s2.settings.ssh_host_key_fingerprint === s1.settings.ssh_host_key_fingerprint, 'changed host key refused, kept pending, pinned key unchanged (R-6)');
    check(!s2.is_reachable, 'server not functional after host key mismatch (R-7)');
    await api('POST', `/servers/${srv.uuid}/host-key/trust`);
    const v3 = await api('POST', `/servers/${srv.uuid}/validate`, { wait: true });
    check(v3.uptime && v3.is_usable, 'validation passes after trusting the new key (R-6)');
    // Deploy over SSH.
    const app = await api('POST', '/applications/dockerimage', { project_uuid: state.project, environment_name: 'production', server_uuid: srv.uuid, name: 'ssh-nginx', docker_registry_image_name: 'nginx', docker_registry_image_tag: 'alpine', ports_exposes: '80', health_check_enabled: true, health_check_interval: 2, health_check_start_period: 1, health_check_retries: 15 });
    state.sshApp = app.uuid; save();
    const r = await api('POST', `/applications/${app.uuid}/start`);
    const d = await waitDeployment(r.deployment_uuid);
    if (d.status !== 'finished') printLog(d);
    const files = await sh(`docker exec coolify-macos-sshtest ls /data/coolify/applications/${app.uuid}`);
    check(d.status === 'finished' && files.includes('docker-compose.yaml'), `docker image deployed through the SSH server; compose file at /data/coolify/applications/${app.uuid} (R-6, R-34)`);
  }

  if (want('cleanup')) {
    if (state.sshApp) await api('DELETE', `/applications/${state.sshApp}`).catch(() => undefined);
    if (state.sshServer) { await sleep(3000); await api('DELETE', `/servers/${state.sshServer}`).catch(() => undefined); await sh('docker rm -f coolify-macos-sshtest'); }
    for (const uuid of state.gitApps ?? []) await api('DELETE', `/applications/${uuid}`).catch(() => undefined);
    if (state.service) { await api('DELETE', `/services/${state.service}`).catch(() => undefined); let nets = ''; for (let i = 0; i < 20; i++) { nets = await sh(`docker network ls -q --filter name=^${state.service}$`); if (!nets.trim()) break; await sleep(1000); } check(!nets.trim(), 'deleting a service removes its containers and its network (R-26, R-28)'); }
    if (state.db) await api('DELETE', `/databases/${state.db}`).catch(() => undefined);
    if (state.app) await api('DELETE', `/applications/${state.app}`).catch(() => undefined);
    await api('POST', `/servers/${local.uuid}/proxy/stop`).catch(() => undefined);
    console.log('cleaned up');
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
