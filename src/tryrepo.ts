// Try a repo (sealed-engine plan, step E): paste a public GitHub address, the way to run it is chosen by rule,
// it is deployed in the engine machine, and it is removed again when the person is done.
//
// The repository is never cloned on the Mac. This file asks GitHub's interface for the default branch and the
// names of the files at the top of the repository, and nothing else; the clone and the build happen in the machine.
import { ctx } from './context.ts';
import { HttpError } from './teams.ts';
import { createProject } from './projects.ts';
import { appContainers, createApplication, deleteApplication, deployApplication, updateApplication } from './applications.ts';
import { upsertEnv } from './envvars.ts';
import { localhostServer, isFunctionalAfterRecheck } from './servers.ts';
import { startProxy } from './proxy.ts';
import { q, run } from './shell.ts';
import { doorList, syncDoors } from './doors.ts';
import { FINAL_STATUSES } from './queue.ts';
import type { Application, BuildPack, Trial } from './types.ts';

export const TRIAL_PROJECT = 'Tried repos';

// ---------- the address

export interface RepoRef { owner: string; repo: string; branch: string | null; directory: string; }

/** Reads `owner/repo`, a github.com address, or one that points at a branch and folder (`…/tree/<branch>/<folder>`). */
export function parseRepoUrl(input: string): RepoRef {
  const text = String(input ?? '').trim().replace(/^git\+/, '');
  const m = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/(?:tree\/([^/?#]+)((?:\/[^?#]*)?))?)?\/?(?:[?#].*)?$/.exec(text);
  if (!m || m[2] === '.' || m[2] === '..') throw new HttpError(422, 'Paste the address of a public GitHub repository, like https://github.com/owner/name.');
  const directory = (m[4] ?? '').replace(/\/+$/, '');
  if (directory.split('/').includes('..')) throw new HttpError(422, 'That folder is not inside the repository.');
  return { owner: m[1]!, repo: m[2]!, branch: m[3] ?? null, directory: directory || '/' };
}

// ---------- the rule

export interface Plan { pack: BuildPack; port: number | null; composeFile?: string; why: string; }
export interface NoPlan { cannot: string; }

const COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];
const PROJECT_FILES = ['package.json', 'requirements.txt', 'pyproject.toml', 'Pipfile', 'go.mod', 'Cargo.toml', 'Gemfile', 'composer.json', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'deno.json', 'deno.jsonc', 'mix.exs', 'bun.lockb', 'bun.lock', 'index.php', 'Staticfile', 'main.py', 'app.py', 'manage.py'];

/** Chooses how to run a repository from the names of the files at its top: its own Dockerfile first, then its compose file, a plain web page, then Railpack. */
export function choosePlan(files: string[]): Plan | NoPlan {
  const has = (name: string): boolean => files.includes(name);
  if (has('Dockerfile')) return { pack: 'dockerfile', port: null, why: 'It has its own Dockerfile.' };
  const compose = COMPOSE_FILES.find(has);
  if (compose) return { pack: 'dockercompose', port: null, composeFile: `/${compose}`, why: `It has a compose file (${compose}).` };
  if (has('index.html') && !has('package.json')) return { pack: 'static', port: 80, why: 'It is a plain web page (index.html).' };
  const project = PROJECT_FILES.find(has);
  if (project) return { pack: 'railpack', port: 3000, why: `It has ${project}; Railpack works out the rest.` };
  return { cannot: 'There is no Dockerfile, compose file, web page or project file at the top of this repository, so there is no known way to run it. It may need to be installed on your own machine.' };
}

/** The first port a Dockerfile says it listens on. */
export function exposedPort(dockerfile: string): number | null {
  const m = /^\s*EXPOSE\s+(\d{1,5})/im.exec(dockerfile);
  return m ? Number(m[1]) : null;
}

// ---------- GitHub

interface GitHubFacts { defaultBranch: string; files: string[]; licence: string | null; description: string | null; }

async function github(path: string): Promise<Response> {
  return fetch(`https://api.github.com${path}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'coolify-macos', 'x-github-api-version': '2022-11-28' }, signal: AbortSignal.timeout(15000) });
}

async function readRepo(ref: RepoRef): Promise<GitHubFacts> {
  const base = `/repos/${ref.owner}/${ref.repo}`;
  const repo = await github(base).catch(() => { throw new HttpError(502, 'GitHub could not be reached.'); });
  if (repo.status === 404) throw new HttpError(404, 'GitHub has no public repository at that address.');
  if (repo.status === 403 || repo.status === 429) throw new HttpError(429, 'GitHub is limiting how often this Mac may ask. Try again in a while.');
  if (!repo.ok) throw new HttpError(502, `GitHub answered ${repo.status}.`);
  const facts = await repo.json() as { default_branch: string; description: string | null; license: { spdx_id: string | null } | null };
  const branch = ref.branch ?? facts.default_branch;
  const dir = ref.directory === '/' ? '' : ref.directory;
  const list = await github(`${base}/contents${dir.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`).catch(() => { throw new HttpError(502, 'GitHub could not be reached.'); });
  if (list.status === 404) throw new HttpError(404, `That branch or folder was not found in the repository.`);
  if (!list.ok) throw new HttpError(502, `GitHub answered ${list.status}.`);
  const entries = await list.json() as Array<{ name: string; type: string }> | { name: string };
  if (!Array.isArray(entries)) throw new HttpError(422, 'That address points at a file, not a folder.');
  return { defaultBranch: branch, files: entries.filter((e) => e.type === 'file').map((e) => e.name), licence: facts.license?.spdx_id ?? null, description: facts.description };
}

async function readDockerfilePort(ref: RepoRef, branch: string): Promise<number | null> {
  const dir = ref.directory === '/' ? '' : ref.directory;
  try {
    const r = await fetch(`https://raw.githubusercontent.com/${ref.owner}/${ref.repo}/${encodeURIComponent(branch)}${dir}/Dockerfile`, { signal: AbortSignal.timeout(15000) });
    return r.ok ? exposedPort((await r.text()).slice(0, 200000)) : null;
  } catch { return null; }
}

// ---------- trying

function trialProject(teamId: number) {
  const { store } = ctx();
  const existing = store.all('projects').find((p) => p.team_id === teamId && p.name === TRIAL_PROJECT) ?? createProject(teamId, TRIAL_PROJECT, 'Repositories being tried. Remove one when you are done with it.');
  const environment = store.all('environments').find((e) => e.project_id === existing.id)!;
  return { project: existing, environment };
}

function setTrial(id: number, patch: Partial<Trial>): void {
  if (ctx().store.get('trials', id)) ctx().store.update('trials', id, patch);
}

/** Starts a trial: reads the repository's facts, chooses the plan, creates the application and queues its deployment. */
export async function startTrial(teamId: number, input: string): Promise<Trial> {
  const { store } = ctx();
  const ref = parseRepoUrl(input);
  const server = localhostServer();
  if (server.team_id !== teamId) throw new HttpError(403, 'Repositories are tried on this Mac\'s engine machine, which belongs to another team.');
  const facts = await readRepo(ref);
  const full = `${ref.owner}/${ref.repo}`;
  const base = { team_id: teamId, repo: full, branch: facts.defaultBranch, directory: ref.directory, licence: facts.licence, description: facts.description };
  const plan = choosePlan(facts.files);
  if ('cannot' in plan) return store.insert('trials', { ...base, application_id: null, pack: null, why: null, state: 'cannot', note: plan.cannot, urls: [] });
  if (!(await isFunctionalAfterRecheck(server))) throw new HttpError(503, 'The engine machine is not ready. Open the localhost server page and validate it.');
  const port = plan.pack === 'dockerfile' ? (await readDockerfilePort(ref, facts.defaultBranch)) ?? 80 : plan.port;
  const { environment } = trialProject(teamId);
  const destination = store.all('destinations').find((d) => d.server_id === server.id)!;
  let app = createApplication(environment, destination, {
    source_type: 'public', name: full, git_repository: `https://github.com/${full}`, git_branch: facts.defaultBranch,
    build_pack: plan.pack, base_directory: ref.directory, ports_exposes: String(port ?? 80),
    ...(plan.composeFile ? { docker_compose_location: plan.composeFile } : {}),
    ...(plan.pack === 'static' ? { publish_directory: '/' } : {}),
  });
  if (plan.pack !== 'dockercompose') app = updateApplication(app, { fqdn: `http://${ref.repo.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'app'}-${app.uuid.slice(0, 8)}.127.0.0.1.sslip.io` });
  if (plan.pack === 'railpack') upsertEnv('application', app.id, { key: 'PORT', value: '3000' });
  const trial = store.insert('trials', { ...base, application_id: app.id, pack: plan.pack, why: plan.why, state: 'building', note: null, urls: [] });
  const queued = deployApplication(app, {});
  void settle(trial.id, app.id, 'deployment_uuid' in queued ? queued.deployment_uuid : null, true).catch((e) => setTrial(trial.id, { state: 'failed', note: e instanceof Error ? e.message : String(e) }));
  return trial;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const CANDIDATE_PORTS = [3000, 8080, 80, 8000, 5000, 5173, 4321, 4000, 8888, 9000, 3001, 8501, 7860];

/** The ports of `candidates` on which the container accepts a TCP connection, asked from the machine. */
async function listeningPorts(app: Application, container: string, candidates: number[]): Promise<number[]> {
  const server = localhostServer();
  const ip = (await run(server, `docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' ${q(container)}`, { timeoutMs: 15000 })).stdout.trim().split(/\s+/)[0];
  if (!ip || !/^[\d.]+$/.test(ip)) return [];
  const r = await run(server, `for p in ${candidates.join(' ')}; do nc -z -w 1 ${ip} $p 2>/dev/null && echo $p; done; true`, { timeoutMs: 60000 });
  void app;
  return r.stdout.split('\n').map(Number).filter((n) => n > 0);
}

async function imagePorts(container: string): Promise<number[]> {
  const r = await run(localhostServer(), `docker inspect --format '{{range $p, $_ := .Config.ExposedPorts}}{{$p}} {{end}}' ${q(container)}`, { timeoutMs: 15000 });
  return r.stdout.split(/\s+/).map((p) => Number(p.replace('/tcp', ''))).filter((n) => n > 0 && n < 65536);
}

/** Follows a trial's deployment to its end and works out where the app answers; redeploys once when it listens on another port than the one first assumed. */
async function settle(trialId: number, appId: number, deploymentUuid: string | null, mayRetry: boolean): Promise<void> {
  const { store } = ctx();
  const server = localhostServer();
  if (!deploymentUuid) { setTrial(trialId, { state: 'failed', note: 'The deployment could not be queued.' }); return; }
  for (;;) {
    const d = store.all('deployments').find((x) => x.deployment_uuid === deploymentUuid);
    if (!store.get('trials', trialId) || !d) return; // removed meanwhile
    if (FINAL_STATUSES.includes(d.status)) {
      if (d.status !== 'finished') { setTrial(trialId, { state: 'failed', note: d.status === 'failed' ? 'It could not be built or started. The deployment log has the reason.' : 'The deployment was cancelled.' }); return; }
      break;
    }
    await sleep(1000);
  }
  const app = store.get('applications', appId);
  if (!app) return;
  if (app.build_pack === 'dockercompose') {
    await syncDoors(server).catch(() => undefined);
    const names = (await appContainers(app)).filter((c) => c.state === 'running').map((c) => c.name);
    const ports = new Set<number>();
    for (const name of names) {
      const r = await run(server, `docker port ${q(name)}`, { timeoutMs: 15000 });
      for (const m of r.stdout.matchAll(/->\s*(?:0\.0\.0\.0|\[::\]):(\d+)/g)) ports.add(Number(m[1]));
    }
    const open = doorList().filter((d) => d.state === 'open' && ports.has(d.port)).map((d) => `http://127.0.0.1:${d.local}/`);
    if (!names.length) setTrial(trialId, { state: 'failed', note: 'Its containers started and then stopped. The logs have the reason.' });
    else setTrial(trialId, { state: 'running', urls: open, note: open.length ? null : 'It is running but its compose file publishes no port, so there is no page to open. Its containers have a terminal.' });
    return;
  }
  // One web container: find the port it really listens on.
  const assumed = Number(app.ports_exposes.split(',')[0]) || 80;
  let container = '';
  let listening: number[] = [];
  let crashes = 0;
  for (let i = 0; i < 30; i++) {
    const all = await appContainers(app);
    const running = all.filter((c) => c.state === 'running');
    // The container is set to start again when it stops, so one that cannot stay up shows as restarting.
    const looping = all.find((c) => c.state === 'restarting' || /^Restarting/.test(c.status));
    if (looping && ++crashes >= 2) {
      const code = Number(/^Restarting \((\d+)\)/.exec(looping.status)?.[1] ?? 1);
      const last = (await run(server, `docker logs --tail 3 ${q(looping.name)} 2>&1`, { timeoutMs: 15000 })).stdout.trim().split('\n').pop()?.slice(0, 200) ?? '';
      if (code === 0) setTrial(trialId, { state: 'exited', note: `It runs, finishes and is started again, which is what a command-line tool does. Its output shows what it printed${last ? `, ending: ${last}` : '.'}` });
      else setTrial(trialId, { state: 'failed', note: `It was built but stops as soon as it starts (exit code ${code}).${last ? ` The last thing it printed: ${last}` : ''}` });
      return;
    }
    if (!running.length && i >= 5) break;
    container = running[0]?.name ?? '';
    if (container) {
      const candidates = [...new Set([assumed, ...(await imagePorts(container)), ...CANDIDATE_PORTS])];
      listening = await listeningPorts(app, container, candidates);
      if (listening.length) break;
    }
    await sleep(2000);
  }
  if (!container) { setTrial(trialId, { state: 'exited', note: 'It ran and then stopped, which is what a command-line tool does. Its logs show what it printed.' }); return; }
  if (!listening.length) { setTrial(trialId, { state: 'running', urls: [], note: 'It is running but no web page answers. It may be a command-line tool or a worker: open its terminal.' }); return; }
  if (!listening.includes(assumed) && mayRetry) {
    setTrial(trialId, { note: `It listens on port ${listening[0]}, not ${assumed}. Starting it again on the right port.` });
    const fixed = updateApplication(app, { ports_exposes: String(listening[0]) });
    const again = deployApplication(fixed, { force: false });
    return settle(trialId, appId, 'deployment_uuid' in again ? again.deployment_uuid : null, false);
  }
  if (server.proxy.type !== 'NONE' && server.proxy.status !== 'running') await startProxy(server).catch(() => undefined);
  setTrial(trialId, { state: 'running', urls: app.fqdn ? [app.fqdn.split(',')[0]!.trim() + '/'] : [], note: null });
}

export function trialsOf(teamId: number): Array<Trial & { application_path: string | null; status: string | null }> {
  const { store } = ctx();
  return store.all('trials').filter((t) => t.team_id === teamId).sort((a, b) => b.id - a.id).map((t) => {
    const app = t.application_id === null ? undefined : store.get('applications', t.application_id);
    const env = app ? store.get('environments', app.environment_id) : undefined;
    const project = env ? store.get('projects', env.project_id) : undefined;
    return { ...t, application_path: app && env && project ? `/project/${project.uuid}/environment/${env.uuid}/application/${app.uuid}` : null, status: app?.status ?? null };
  });
}

/** Removes a trial: its containers, its image, its files in the machine and its records. */
export async function removeTrial(teamId: number, uuid: string): Promise<void> {
  const { store } = ctx();
  const trial = store.byUuid('trials', uuid);
  if (!trial || trial.team_id !== teamId) throw new HttpError(404, 'Not found.');
  const app = trial.application_id === null ? undefined : store.get('applications', trial.application_id);
  if (app) {
    const server = localhostServer();
    // Its own image is `<uuid>:<commit>`; images a compose file builds are `<uuid>-<service>:latest`.
    const images = (await run(server, "docker images --format '{{.Repository}}:{{.Tag}}'", { timeoutMs: 20000 })).stdout.split('\n').filter((l) => l.startsWith(`${app.uuid}:`) || l.startsWith(`${app.uuid}-`));
    await deleteApplication(app);
    if (images.length) await run(server, `docker rmi -f ${images.map((i) => q(i)).join(' ')}`, { timeoutMs: 60000 });
    await syncDoors(server).catch(() => undefined);
  }
  store.delete('trials', trial.id);
}
