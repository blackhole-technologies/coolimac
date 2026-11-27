// Try a repo: paste a public GitHub address and it runs directly on this Mac, with no machine under it.
// A plain web page is served as its files. A Node project runs as a Mac program sealed by macOS (native.ts).
// Anything that needs Docker is turned away with the reason, because Docker needs a Linux machine.
//
// This file asks GitHub's interface for the default branch, the licence and the names of the files at the top of
// the repository, then downloads the files. Nothing of the repository is run outside the seal.
import type { Server as HttpServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ctx } from './context.ts';
import { HttpError } from './teams.ts';
import { answers, chooseNativePlan, download, lastLines, nativeDir, removeNativeDir, servePage, startNode, stopRun, type NativeRun } from './native.ts';
import { stopEgress } from './egress.ts';
import type { BuildPack, Trial } from './types.ts';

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

// ---------- trying

/** What is running for each trial in this process: a page's file server or a sealed program. */
const live = new Map<number, { server?: HttpServer; run?: NativeRun }>();

function setTrial(id: number, patch: Partial<Trial>): void {
  if (ctx().store.get('trials', id)) ctx().store.update('trials', id, patch);
}

/** Starts a trial: reads the repository's facts, chooses how to run it, downloads it and starts it. */
export async function startTrial(teamId: number, input: string): Promise<Trial> {
  const { store } = ctx();
  const ref = parseRepoUrl(input);
  const facts = await readRepo(ref);
  const full = `${ref.owner}/${ref.repo}`;
  const base = { team_id: teamId, repo: full, branch: facts.defaultBranch, directory: ref.directory, licence: facts.licence, description: facts.description, application_id: null };
  const plan = chooseNativePlan(facts.files);
  if ('cannot' in plan) return store.insert('trials', { ...base, pack: null, why: null, state: 'cannot', note: plan.cannot, urls: [] });
  const trial = store.insert('trials', { ...base, pack: plan.kind === 'page' ? 'static' : 'railpack', why: plan.why, state: 'building', note: 'Downloading.', urls: [] });
  void run(trial, ref.owner, ref.repo, plan.kind).catch((e) => setTrial(trial.id, { state: 'failed', note: e instanceof Error ? e.message : String(e) }));
  return trial;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function run(trial: Trial, owner: string, repo: string, kind: 'page' | 'node'): Promise<void> {
  const dir = nativeDir(trial.uuid);
  await download(owner, repo, trial.branch, dir);
  if (!ctx().store.get('trials', trial.id)) { removeNativeDir(trial.uuid); return; } // removed while downloading
  const folder = join(dir, 'src', trial.directory === '/' ? '' : trial.directory);
  if (kind === 'page') {
    const { server, port } = await servePage(folder);
    live.set(trial.id, { server });
    setTrial(trial.id, { state: 'running', note: null, urls: [`http://127.0.0.1:${port}/`] });
    return;
  }
  setTrial(trial.id, { note: 'Installing and starting, sealed by macOS.' });
  const started = await startNode(dir, folder);
  live.set(trial.id, { run: started });
  let exited: number | null | undefined;
  started.child.on('exit', (code) => { exited = code; });
  for (let i = 0; i < 600; i++) {
    if (!ctx().store.get('trials', trial.id)) { stopRun(started); return; }
    if (await answers(started.port)) { setTrial(trial.id, { state: 'running', note: null, urls: [`http://127.0.0.1:${started.port}/`] }); watch(trial.id, started); return; }
    if (exited !== undefined) break;
    await sleep(1000);
  }
  stopRun(started);
  live.delete(trial.id);
  const last = lastLines(started.log);
  if (exited === 0) setTrial(trial.id, { state: 'exited', note: `It ran and finished without opening a page, which is what a command-line tool does.${last ? ` It ended with: ${last}` : ''}` });
  else if (exited !== undefined) setTrial(trial.id, { state: 'failed', note: `It stopped while installing or starting (exit code ${exited}).${last ? ` The last thing it printed: ${last}` : ''}` });
  else setTrial(trial.id, { state: 'failed', note: 'It did not open a page within ten minutes.' });
}

/** Marks a running trial as stopped when its program ends by itself. */
function watch(trialId: number, started: NativeRun): void {
  started.child.on('exit', (code) => {
    if (live.get(trialId)?.run !== started) return;
    live.delete(trialId);
    setTrial(trialId, { state: 'exited', urls: [], note: `Its program stopped (exit code ${code ?? 'none'}). ${lastLines(started.log)}`.trim() });
  });
}

export function trialsOf(teamId: number): Array<Trial & { application_path: string | null; status: string | null; output: boolean }> {
  return ctx().store.all('trials').filter((t) => t.team_id === teamId).sort((a, b) => b.id - a.id)
    .map((t) => ({ ...t, application_path: null, status: null, output: t.pack === 'railpack' }));
}

/** What a trial's program has printed, for the page's Output link. */
export function trialOutput(teamId: number, uuid: string): string {
  const trial = ctx().store.byUuid('trials', uuid);
  if (!trial || trial.team_id !== teamId) throw new HttpError(404, 'Not found.');
  try { return readFileSync(join(nativeDir(trial.uuid), 'output.log'), 'utf8').slice(-200000) || '(nothing printed yet)'; } catch { return '(no output)'; }
}

function stop(trialId: number): void {
  const l = live.get(trialId);
  if (!l) return;
  live.delete(trialId);
  if (l.run) stopRun(l.run);
  l.server?.close();
}

/** Removes a trial: stops it and deletes its folder and its record. */
export async function removeTrial(teamId: number, uuid: string): Promise<void> {
  const { store } = ctx();
  const trial = store.byUuid('trials', uuid);
  if (!trial || trial.team_id !== teamId) throw new HttpError(404, 'Not found.');
  stop(trial.id);
  removeNativeDir(trial.uuid);
  store.delete('trials', trial.id);
}

/** Stops everything this process started. Called when the app closes, so no program outlives it. */
export function stopAllTrials(): void {
  for (const id of [...live.keys()]) stop(id);
  stopEgress();
}

/** At start: a trial left as running or building by an app that has since closed is no longer running. */
export function settleTrialsAtStart(): void {
  for (const t of ctx().store.all('trials')) {
    if (t.state === 'running' || t.state === 'building') setTrial(t.id, { state: 'exited', urls: [], note: 'It stopped when the app was closed. Remove it and try it again.' });
  }
}
