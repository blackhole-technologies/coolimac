// Try a repo: paste a public GitHub address and it runs directly on this Mac, with no machine under it.
// How it runs is chosen from its files (detect.ts): a plain web page is served as its files; a Node, Python, Go or
// Rust program is installed and started sealed by macOS (native.ts); a command-line tool is installed and given a
// sealed terminal. A repository that needs Docker is turned away with the reason, because Docker needs a Linux
// machine.
//
// This file asks GitHub's interface for the default branch and the licence, then downloads the files. Nothing of
// the repository is run outside the seal.
import type { Server as HttpServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, sep } from 'node:path';
import { ctx } from './context.ts';
import { HttpError } from './teams.ts';
import { detect, type NoPlan, type RunPlan, keptPrefix } from './detect.ts';
import { dockerLanguages, runInDocker } from './dockerlang.ts';
import { recordDatabase, recordEdit, recordOutcome, recordStartWith, versionOf, workingVersion, type RunVersion } from './records.ts';
import { answers, pageHost, archive, download, githubApi, installed, lastLines, listening, listeningPorts, memoryLimitMb, memoryMb, nativeDir, removeNativeDir, sealedShell, servePage, startProgram, stopRun, type NativeRun, emptyTrash } from './native.ts';
import { stopEgress } from './egress.ts';
import { spawnSync } from 'node:child_process';
import { asksClaude, findVideos, forThisMac, remember } from './catalog.ts';
import type { Trial } from './types.ts';
import { grant, guarded, type Hooks } from './guard.ts';
import { allowClaude } from './native.ts';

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

// ---------- GitHub

interface GitHubFacts { branch: string; licence: string | null; description: string | null; }

async function readRepo(ref: RepoRef): Promise<GitHubFacts> {
  const repo = await fetch(`${githubApi()}/repos/${ref.owner}/${ref.repo}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'coolimac', 'x-github-api-version': '2022-11-28' }, signal: AbortSignal.timeout(15000) })
    .catch(() => { throw new HttpError(502, 'GitHub could not be reached.'); });
  if (repo.status === 404) throw new HttpError(404, 'GitHub has no public repository at that address.');
  if (repo.status === 403 || repo.status === 429) throw new HttpError(429, 'GitHub is limiting how often this Mac may ask. Try again in a while.');
  if (!repo.ok) throw new HttpError(502, `GitHub answered ${repo.status}.`);
  const facts = await repo.json() as { default_branch: string; description: string | null; license: { spdx_id: string | null } | null };
  return { branch: ref.branch ?? facts.default_branch, licence: facts.license?.spdx_id ?? null, description: facts.description };
}

// ---------- trying

/** What is running for each trial in this process: a page's file server or a sealed program. */
const live = new Map<number, { server?: HttpServer; run?: NativeRun }>();

/** A plain reason for a failure that the program's own output names in its own terms, or null. */
export function plainReason(output: string): string | null {
  if (/EBADPLATFORM|npm error notsup/i.test(output)) return 'One of the packages it needs is made for another system than the Mac (the package itself says so), so it cannot be installed here.';
  if (/could not create temp file .*rustup|toolchain '[^']+' is not installed/i.test(output)) {
    const want = /syncing channel updates for ([\w.-]+?)-(?:aarch64|x86_64)/.exec(output)?.[1] ?? /toolchain '([^'-]+)/.exec(output)?.[1];
    return `It asks for a version of Rust this Mac does not have${want ? ` (${want})` : ''}. Coolimac does not install Rust versions; you can, with: rustup toolchain install ${want ?? '<the version it names>'}`;
  }
  return null;
}

function setTrial(id: number, patch: Partial<Trial>): void {
  const before = ctx().store.get('trials', id);
  if (!before) return;
  if (patch.state === 'failed' && patch.note) {
    const reason = plainReason((() => { try { return readFileSync(join(nativeDir(before.uuid), 'output.log'), 'utf8').slice(-12000); } catch { return ''; } })());
    if (reason) patch = { ...patch, note: `${reason} What it printed: ${patch.note}` };
  }
  ctx().store.update('trials', id, patch);
  if (patch.state === 'running' || patch.state === 'ready' || patch.state === 'failed' || patch.state === 'cannot') void afterOutcome(id).catch(() => undefined);
  // The catalog keeps what each repository turned out to be and how its last try ended.
  if (patch.state || patch.videos || patch.why) remember(ctx().store.get('trials', id)!);
}
const alive = (id: number): boolean => ctx().store.get('trials', id) !== undefined;

const counted = new Set<number>();
/**
 * Once a try has an outcome it is written into the repository's run record: how it was run, how it ended, what its
 * page answered, the end of what it printed. A try asked to run once then has its files deleted; the record stays.
 */
async function afterOutcome(id: number): Promise<void> {
  const t = ctx().store.get('trials', id);
  if (!t || !t.version) return;
  const log = (() => { try { return readFileSync(join(nativeDir(t.uuid), 'output.log'), 'utf8'); } catch { return ''; } })();
  let page: RunVersion['page'] = null;
  if (t.state === 'running' && t.urls[0]) {
    try {
      const r = await fetch(t.urls[0], { headers: { accept: 'text/html,application/xhtml+xml', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' }, signal: AbortSignal.timeout(8000) });
      page = { status: r.status, title: /<title>([^<]*)<\/title>/i.exec(await r.text())?.[1]?.trim() ?? null };
    } catch { /* it did not answer in time: recorded without a page */ }
  }
  recordOutcome(t, (t.plan as RunPlan | undefined) ?? null, log, page, t.started_at ? Math.round((Date.now() - t.started_at) / 1000) : null, !counted.has(id));
  counted.add(id);
  if (t.run_once && alive(id)) { await sleep(300); if (alive(id)) await removeTrial(t.team_id, t.uuid); }
}

/** Starts a trial: reads the repository's facts, downloads it, chooses how to run it and starts it. */
export async function startTrial(teamId: number, input: string, onMac = false, online = false, more: { fresh?: boolean; runOnce?: boolean; version?: string } = {}): Promise<Trial> {
  if (more.version !== undefined && !/^[0-9a-f]{40}$/.test(more.version)) throw new HttpError(422, 'That is not a recorded version.');
  const ref = parseRepoUrl(input);
  const facts = await readRepo(ref);
  const trial = ctx().store.insert('trials', {
    team_id: teamId, repo: `${ref.owner}/${ref.repo}`, branch: facts.branch, directory: ref.directory, licence: facts.licence, description: facts.description,
    application_id: null, pack: null, why: null, state: 'building', note: 'Downloading.', urls: [], stack: null, kind: null, tools: [], hint: null, on_mac: onMac, fresh: more.fresh === true, run_once: more.runOnce === true, pinned: more.version ?? null, started_at: Date.now(),
  });
  if (online) setTrial(trial.id, { online: true, address: freeAddress(teamId, `${ref.repo}`) });
  remember(trial, true);
  void run(trial, ref).catch((e) => setTrial(trial.id, { state: 'failed', note: e instanceof Error ? e.message : String(e) }));
  return trial;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The project's folder inside a trial's download, checked to be inside it. */
function projectOf(trial: Pick<Trial, 'uuid' | 'directory'>): string {
  const src = realpathSync(join(nativeDir(trial.uuid), 'src'));
  const folder = realpathSync(join(src, trial.directory === '/' ? '' : trial.directory));
  if (folder !== src && !folder.startsWith(src + sep)) throw new HttpError(422, 'That folder is not inside the repository.');
  return folder;
}

/** Waits for a sealed program to end and gives its exit code; null when the trial was removed meanwhile. */
async function finished(trialId: number, started: NativeRun, seconds: number): Promise<number | 'timeout' | null> {
  let exited: number | null | undefined;
  started.child.on('exit', (code) => { exited = code; });
  for (let i = 0; i < seconds * 2; i++) {
    if (!alive(trialId)) { stopRun(started); return null; }
    if (exited !== undefined) return exited ?? 1;
    await sleep(500);
  }
  stopRun(started);
  return 'timeout';
}

async function serve(trial: Trial, project: string, plan: RunPlan): Promise<void> {
  const folder = plan.pageFolders.map((f) => join(project, f)).find((f) => existsSync(join(f, 'index.html')));
  if (!folder) { setTrial(trial.id, { state: 'failed', note: `It was built, but no page (index.html) was found in ${plan.pageFolders.map((f) => f || 'its folder').join(', ')}.` }); return; }
  const { server, port } = await servePage(folder);
  live.set(trial.id, { server });
  setTrial(trial.id, { state: 'running', note: null, urls: [`http://127.0.0.1:${port}/`] });
}

async function run(first: Trial, ref: RepoRef): Promise<void> {
  let trial = first;
  const dir = nativeDir(trial.uuid);
  let version = await download(ref.owner, ref.repo, trial.pinned ?? trial.branch, dir);
  if (!alive(trial.id)) { removeNativeDir(trial.uuid); return; }
  // The run record. The same version that worked before is run the way the record says. When the repository has
  // changed since, the version that worked is fetched and run instead, and the trial says a newer one exists; a
  // fresh scan (asked for with `fresh`) is what makes a record for the newer version.
  let recorded: RunVersion | null = null;
  if (!trial.fresh) {
    const same = versionOf(trial, version);
    recorded = same?.worked ? same : trial.pinned ? null : workingVersion(trial);
    if (recorded && recorded.version !== version) {
      rmSync(join(dir, 'src'), { recursive: true, force: true });
      const newer = version;
      version = await download(ref.owner, ref.repo, recorded.version, dir);
      setTrial(trial.id, { newer });
      if (!alive(trial.id)) { removeNativeDir(trial.uuid); return; }
    }
  }
  setTrial(trial.id, { version, from_record: recorded !== null });
  trial = ctx().store.get('trials', trial.id)!;
  const project = projectOf(trial);
  if (recorded) {
    // What was changed to make it run is put back: the files changed here, and its database.
    for (const e of recorded.edits) { try { writeFileSync(trialFile(trial.team_id, trial.uuid, e.path, false), e.content); } catch { /* a path that no longer fits this version is left out */ } }
    if (recorded.database) {
      mkdirSync(join(dir, 'data'), { recursive: true });
      const kind = recorded.database_kind ?? 'sqlite';
      if (kind === 'sqlite') { if (!existsSync(join(dir, 'data', 'app.db'))) writeFileSync(join(dir, 'data', 'app.db'), ''); }
      else {
        // A Postgres or MySQL is started again in Docker; it starts empty, with the repository's seed.
        setTrial(trial.id, { note: `Starting its ${kind === 'postgres' ? 'Postgres' : 'MySQL'} database in Docker, as its record says.` });
        try {
          const s = startServed(trial.uuid, kind);
          writeFileSync(servedFile(trial.uuid), JSON.stringify(s), { mode: 0o600 });
          if (existsSync(join(project, 'db', 'seed.sql'))) queryServed(trial.team_id, trial.uuid, readFileSync(join(project, 'db', 'seed.sql'), 'utf8'));
        } catch (e) { appendFileSync(join(dir, 'output.log'), `[its record says it had a ${kind} database, which could not be started: ${e instanceof Error ? e.message : String(e)}]\n`); }
      }
    }
  }
  // Videos its README points to, and videos YouTube's own search finds that are about it, looked up while it is
  // being set up. (With a stand-in for GitHub, in the tests, YouTube is not asked.)
  void findVideos(project, process.env.COOLIMAC_GITHUB_API ? undefined : { owner: ref.owner, name: ref.repo, description: trial.description }, undefined, asksClaude(trial.team_id)).then((videos) => { if (videos.length) setTrial(trial.id, { videos }); });
  const known = recorded?.plan ?? null;
  const plan: RunPlan | NoPlan = known
    ? { ...known, start: recorded!.start_with ?? known.start, kind: recorded!.start_with ? 'server' : known.kind, why: `Run the way its record says this version (${version!.slice(0, 7)}) ran on ${recorded!.at.slice(0, 10)}. ${known.why.replace(/^Run the way its record says[^.]*\. /, '')}` }
    : detect(project, installed, !trial.on_mac);
  if ('cannot' in plan) {
    setTrial(trial.id, { state: 'cannot', note: plan.cannot });
    removeNativeDir(trial.uuid);
    return;
  }
  setTrial(trial.id, { plan, why: plan.why, stack: plan.stack, kind: plan.kind, tools: plan.tools, hint: plan.hint, pack: plan.stack === 'page' ? 'static' : 'railpack' });

  // From here the guard takes it (guard.ts): its code is read before any of it runs, where it connects is watched,
  // and a run that fails is repaired where it can be.
  return guarded({ trial, dir, project, plan }, HOOKS);
}

/** What the guard is lent: this file's own ways of changing a trial, waiting for a program and bringing one up. */
const HOOKS: Hooks = {
  set: setTrial, get: (id) => ctx().store.get('trials', id), finished, bringUp, serve,
  track: (id, run) => { if (run) live.set(id, { run }); else live.delete(id); },
};

/**
 * Lets a repository use the person's Claude in place of its own OpenAI or Anthropic key, and starts it again that
 * way: it is given a bridge of its own (bridge/), reachable only by it, with a token made for it. `on` false takes
 * that away again. It still runs inside the seal, and its reading is not done again.
 */
export async function useClaude(teamId: number, uuid: string, on: boolean): Promise<Trial> {
  const trial = owned(teamId, uuid);
  notHeld(trial);
  const plan = trial.plan as RunPlan | undefined;
  if (!plan || !existsSync(join(nativeDir(trial.uuid), 'src'))) throw new HttpError(410, 'Its files are no longer there. Remove it and try it again.');
  stop(trial.id);
  allowClaude(nativeDir(trial.uuid), on);
  setTrial(trial.id, { claude: on, wants_claude: false, state: 'building', urls: [], note: on ? 'Starting it again, using your Claude in place of its own AI key.' : 'Starting it again, without your Claude.' });
  void guarded({ trial: ctx().store.get('trials', trial.id)!, dir: nativeDir(trial.uuid), project: projectOf(trial), plan, approved: true }, HOOKS).catch((e) => setTrial(trial.id, { state: 'failed', note: e instanceof Error ? e.message : String(e) }));
  return ctx().store.get('trials', trial.id)!;
}

/**
 * Allows the names a repository was refused because its setup did not name them, and runs it again with them let
 * through. They are kept for that repository from then on (guard.ts: grant). It still runs inside the seal.
 */
export async function allowNames(teamId: number, uuid: string): Promise<Trial> {
  const trial = owned(teamId, uuid);
  notHeld(trial);
  const names = trial.wants_names ?? [];
  if (!names.length) throw new HttpError(409, 'It is not waiting for names to be allowed.');
  const plan = trial.plan as RunPlan | undefined;
  if (!plan || !existsSync(join(nativeDir(trial.uuid), 'src'))) throw new HttpError(410, 'Its files are no longer there. Remove it and try it again.');
  stop(trial.id);
  grant(trial.repo, names);
  setTrial(trial.id, { wants_names: [], state: 'building', urls: [], note: `Starting it again, with ${names.join(', ')} let through, as you said.` });
  void guarded({ trial: ctx().store.get('trials', trial.id)!, dir: nativeDir(trial.uuid), project: projectOf(trial), plan, approved: true }, HOOKS).catch((e) => setTrial(trial.id, { state: 'failed', note: e instanceof Error ? e.message : String(e) }));
  return ctx().store.get('trials', trial.id)!;
}

/** Goes on with a trial the reading of its code had stopped: the person has seen why and said to run it. It still runs inside the seal. */
export async function goOn(teamId: number, uuid: string): Promise<Trial> {
  const trial = owned(teamId, uuid);
  if (trial.state !== 'held') throw new HttpError(409, 'It is not waiting for you to decide.');
  const plan = trial.plan as RunPlan | undefined;
  if (!plan || !existsSync(join(nativeDir(trial.uuid), 'src'))) throw new HttpError(410, 'Its files are no longer there. Remove it and try it again.');
  setTrial(trial.id, { state: 'building', note: 'Going on, as you said. It still runs inside the seal.' });
  void guarded({ trial, dir: nativeDir(trial.uuid), project: projectOf(trial), plan, approved: true }, HOOKS).catch((e) => setTrial(trial.id, { state: 'failed', note: e instanceof Error ? e.message : String(e) }));
  return ctx().store.get('trials', trial.id)!;
}

/** Waits for a started program to answer, and records how that went. */
async function bringUp(trial: Trial, started: NativeRun, kind: RunPlan['kind']): Promise<void> {
  let startedAt: number | undefined;
  // A server: it is up when its own port answers, or when any port it opened answers (a program that ignores $PORT).
  let exited: number | null | undefined;
  started.child.on('exit', (code) => { exited = code; });
  for (let i = 0; i < 1800; i++) {
    if (!alive(trial.id)) { stopRun(started); return; }
    let port: number | null = (await answers(started.port)) ? started.port : null;
    if (port === null && i % 3 === 2) for (const p of listeningPorts(started)) if (await answers(p)) { port = p; break; }
    if (port !== null) {
      const wide = listening(started).some((l) => l.wide);
      setTrial(trial.id, { state: 'running', urls: [`http://${(await pageHost(port)) ?? '127.0.0.1'}:${port}/`], note: kind === 'tab' ? 'It runs in the browser tab: nothing was installed into it, and none of its code runs on this Mac. If it does not look right, run it on the Mac instead.' : wide ? 'While it runs, other devices on your network can reach it: it listens on every network address, and macOS has no way to stop a program doing that.' : null });
      watch(trial.id, started);
      return;
    }
    if (exited !== undefined) break;
    // A start command that only builds or watches files never opens a page. Once it has been started for two and
    // a half minutes with nothing of it listening, it is stopped and left ready to be typed to.
    if (i % 10 === 9) {
      const text = (() => { try { return readFileSync(started.log, 'utf8'); } catch { return ''; } })();
      if (text.includes('[starting]')) startedAt ??= Date.now(); 
      if (startedAt && Date.now() - startedAt > 150000 && listening(started).length === 0) {
        stopRun(started); live.delete(trial.id);
        setTrial(trial.id, { state: 'ready', kind: 'tool', note: `It was started, but opened no page in two and a half minutes: its start command may only build or watch files. It is ready to be typed to in its terminal. It printed: ${lastLines(started.log)}` });
        return;
      }
    }
    // A program that finds its port taken may say so and carry on without ever opening a page.
    if (i % 5 === 4 && /address already in use|EADDRINUSE/i.test((() => { try { return readFileSync(started.log, 'utf8').slice(-6000); } catch { return ''; } })())) {
      stopRun(started); live.delete(trial.id);
      setTrial(trial.id, { state: 'failed', note: `It insists on a port of its own, and something else on this Mac is already using that port (often another copy of the same repository). Stop the other one and try again. It printed: ${lastLines(started.log)}` });
      return;
    }
    await sleep(1000);
  }
  stopRun(started);
  live.delete(trial.id);
  const last = lastLines(started.log);
  if (exited === 0) setTrial(trial.id, { state: 'ready', note: `It ran and finished without opening a page, which is what a command-line tool does. Open its terminal to run it again.${last ? ` It ended with: ${last}` : ''}` });
  // A program that ignores the port it is given and finds its own port taken says so in its own words.
  else if (exited !== undefined && /address already in use|EADDRINUSE/i.test((() => { try { return readFileSync(started.log, 'utf8').slice(-6000); } catch { return ''; } })())) setTrial(trial.id, { state: 'failed', note: `It insists on a port of its own, and something else on this Mac is already using that port (often another copy of the same repository). Stop the other one and try again. It printed: ${last}` });
  // A Go or Rust program that was built but stops without opening a page is a command-line tool that wanted
  // something (an argument, a folder to work in): it is there to be typed to, not a failure.
  else if (exited !== undefined && ['go', 'rust'].includes(ctx().store.get('trials', trial.id)?.stack ?? '') && /\[starting\]/.test((() => { try { return readFileSync(started.log, 'utf8'); } catch { return ''; } })())) setTrial(trial.id, { state: 'ready', kind: 'tool', why: 'A command-line tool. It is built, and you type to it in its terminal.', hint: './.coolimac-app --help', note: `It was built, and it stopped without opening a page. It may be a command-line tool, or it may need something first (a settings file, an argument). Open its terminal to use it. It printed: ${last}` });
  else if (exited !== undefined) setTrial(trial.id, { state: 'failed', note: `It stopped while installing or starting (exit code ${exited}).${last ? ` The last thing it printed: ${last}` : ''}` });
  else setTrial(trial.id, { state: 'failed', note: 'It did not open a page within thirty minutes.' });
}

/** Marks a running trial as stopped when its program ends by itself, and stops it if it uses more memory than one trial may. */
function watch(trialId: number, started: NativeRun): void {
  let lastUsed = Date.now();
  const guard = setInterval(() => {
    if (live.get(trialId)?.run !== started) { clearInterval(guard); return; }
    // Sleeping, after compiler's sleeping pens: a program nobody has a connection to for a while is stopped to free
    // memory. Its files and what it installed are kept, so waking it is only starting it again.
    const port = Number(/:(\d+)\//.exec(ctx().store.get('trials', trialId)?.urls[0] ?? '')?.[1] ?? 0);
    // Something that is online on this Mac is kept up: it is never put to sleep.
    if ((port && inUse(port)) || ctx().store.get('trials', trialId)?.online) lastUsed = Date.now();
    else if (sleepAfterMs() > 0 && Date.now() - lastUsed > sleepAfterMs()) {
      clearInterval(guard);
      live.delete(trialId);
      stopRun(started);
      setTrial(trialId, { state: 'asleep', urls: [], note: `Asleep: nobody used it for ${Math.round(sleepAfterMs() / 60000)} minutes, so its program was stopped to free memory. Its files are kept. Wake it to use it again.` });
      return;
    }
    const used = memoryMb(started);
    if (used <= memoryLimitMb()) return;
    clearInterval(guard);
    live.delete(trialId);
    stopRun(started);
    setTrial(trialId, { state: 'exited', urls: [], note: `It was stopped because it was using ${used} MB of memory, more than the ${memoryLimitMb()} MB one trial may use.` });
  }, 5000);
  guard.unref();
  started.child.on('exit', (code) => {
    clearInterval(guard);
    if (live.get(trialId)?.run !== started) return;
    live.delete(trialId);
    const t = ctx().store.get('trials', trialId);
    // Online on this Mac: a program that stops is started again, up to five times in ten minutes.
    if (t?.online) {
      const now = Date.now();
      const recent = (restarts.get(trialId) ?? []).filter((at) => now - at < 600000);
      if (recent.length < 5) {
        restarts.set(trialId, [...recent, now]);
        setTrial(trialId, { state: 'asleep', urls: [], note: `Its program stopped (exit code ${code ?? 'none'}); it is online, so it is being started again.` });
        setTimeout(() => void wakeTrial(t.team_id, t.uuid).catch(() => undefined), 2000).unref();
        return;
      }
      setTrial(trialId, { state: 'exited', urls: [], note: `Its program stopped five times in ten minutes, so it was not started again. The last time: exit code ${code ?? 'none'}. ${lastLines(started.log)}`.trim() });
      return;
    }
    setTrial(trialId, { state: 'exited', urls: [], note: `Its program stopped (exit code ${code ?? 'none'}). ${lastLines(started.log)}`.trim() });
  });
}

// ---------- online on this Mac (what Coolimac is for: it is the server; no other machine is needed)

const restarts = new Map<number, number[]>();
const ADDRESS = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
/** An address nothing else online is using, made from a name: `<name>.localhost`, then `<name>-2.localhost`, and so on. */
function freeAddress(teamId: number, name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'app';
  const taken = new Set(ctx().store.all('trials').filter((t) => t.online && t.address).map((t) => t.address));
  for (let n = 1; ; n++) { const a = `${base}${n === 1 ? '' : `-${n}`}.localhost`; if (!taken.has(a)) return a; }
}
/**
 * Puts a tried repository online on this Mac: from now on it is kept running (started when Coolimac starts,
 * started again if it stops, never put to sleep) and answers at its own address through Coolimac's own port.
 */
export async function putOnline(teamId: number, uuid: string, address?: string): Promise<Trial> {
  const trial = owned(teamId, uuid);
  notHeld(trial);
  if (trial.kind !== 'server' && trial.kind !== 'tab') throw new HttpError(409, 'Only something that opens a page can be put online.');
  if (trial.state === 'building' || trial.state === 'cannot') throw new HttpError(409, 'It is not ready to be put online.');
  const wanted = (address ?? '').trim().toLowerCase() || freeAddress(teamId, trial.repo.split('/')[1] ?? 'app');
  if (!ADDRESS.test(wanted) || wanted.length > 200) throw new HttpError(422, 'Give an address like name.localhost or app.example.com.');
  if (ctx().store.all('trials').some((t) => t.online && t.address === wanted && t.id !== trial.id)) throw new HttpError(409, 'Something else online is already at that address.');
  setTrial(trial.id, { online: true, address: wanted });
  if (trial.state !== 'running') return wakeTrial(teamId, uuid);
  return ctx().store.get('trials', trial.id)!;
}
export function takeOffline(teamId: number, uuid: string): Trial {
  const trial = owned(teamId, uuid);
  setTrial(trial.id, { online: false, address: null });
  return ctx().store.get('trials', trial.id)!;
}
/** Where a request for an address should be sent: the port of the running program that is online at it, or null. */
export function onlineTarget(host: string): { port: number; host: string } | null {
  const t = ctx().store.all('trials').find((x) => x.online && x.address === host && x.state === 'running');
  const m = /^http:\/\/([^:/]+):(\d+)\//.exec(t?.urls[0] ?? '');
  return m ? { host: m[1]!, port: Number(m[2]) } : null;
}
/** Whether an address belongs to something online that is not running right now. */
export const onlineButDown = (host: string): boolean => ctx().store.all('trials').some((x) => x.online && x.address === host && x.state !== 'running');

/** Whether anything has a connection open to a port on this Mac right now. */
function inUse(port: number): boolean {
  return spawnSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:ESTABLISHED', '-t'], { encoding: 'utf8' }).stdout.trim() !== '';
}
/** How long a running program may go unused before it is put to sleep. COOLIMAC_SLEEP_MINUTES sets it; 0 means never. */
export function sleepAfterMs(): number {
  const n = Number(process.env.COOLIMAC_SLEEP_MINUTES ?? 20);
  return Number.isFinite(n) && n >= 0 ? n * 60000 : 20 * 60000;
}

/** The longest one command may run. COOLIMAC_RUN_SECONDS sets it. */
export const runSeconds = (): number => { const n = Number(process.env.COOLIMAC_RUN_SECONDS ?? 600); return Number.isFinite(n) && n > 0 ? n : 600; };

/**
 * Runs one command in a trial's folder, inside its seal, and gives back what it printed: a single run with limits,
 * after compiler's single runs. It is stopped if it takes too long or uses more memory than one trial may.
 */
export async function runOnce(teamId: number, uuid: string, command: string): Promise<{ output: string; code: number | null; stopped: string | null }> {
  const trial = owned(teamId, uuid);
  notHeld(trial);
  if (!command.trim() || command.length > 2000) throw new HttpError(422, 'Give one command to run.');
  if (!trial.stack || trial.stack === 'page' || trial.state === 'building' || trial.state === 'cannot') throw new HttpError(409, 'There is nothing to run a command in.');
  const dir = nativeDir(trial.uuid);
  if (!existsSync(join(dir, 'src'))) throw new HttpError(410, 'Its files are no longer there. Remove it and try it again.');
  return limited(dir, { stack: trial.stack as RunPlan['stack'], kind: 'tool', why: '', install: null, start: command, pageFolders: [], tools: trial.tools ?? [], hint: null }, projectOf(trial));
}

/** Runs a plan's start command once inside the seal, with the time and memory limits, and gives back what it printed. */
async function limited(dir: string, plan: RunPlan, project?: string): Promise<{ output: string; code: number | null; stopped: string | null }> {
  const log = join(dir, 'output.log');
  const before = existsSync(log) ? readFileSync(log).length : 0;
  const started = await startProgram(dir, plan, 'run', project);
  let code: number | null | undefined; let stopped: string | null = null;
  started.child.on('exit', (c) => { code = c; });
  const began = Date.now();
  while (code === undefined) {
    await sleep(250);
    if (Date.now() - began > runSeconds() * 1000) stopped = `It was stopped: it ran longer than ${Math.round(runSeconds() / 60)} minutes, the most one run may take.`;
    else if (memoryMb(started) > memoryLimitMb()) stopped = `It was stopped: it was using more than the ${memoryLimitMb()} MB one run may use.`;
    if (stopped) { stopRun(started); break; }
  }
  await sleep(150);
  const output = readFileSync(log).subarray(before).toString('utf8').replace(/^\[starting\]\n/, '');
  return { output: output.slice(-200_000), code: code ?? null, stopped };
}

// ---------- a database of its own (compiler's pen databases, the one that needs no server: SQLite)

export type DatabaseKind = 'sqlite' | 'postgres' | 'mysql';
interface Served { kind: 'postgres' | 'mysql'; container: string; port: number; password: string; env: Record<string, string> }
const servedFile = (uuid: string): string => join(nativeDir(uuid), 'data', 'database.json');
const served = (uuid: string): Served | null => { try { return JSON.parse(readFileSync(servedFile(uuid), 'utf8')) as Served; } catch { return null; } };
/** Which database a trial has been given, or null. */
export const databaseOf = (uuid: string): DatabaseKind | null => { try { return served(uuid)?.kind ?? (existsSync(join(nativeDir(uuid), 'data', 'app.db')) ? 'sqlite' : null); } catch { return null; } };
export const hasDatabase = (uuid: string): boolean => databaseOf(uuid) !== null;

const docker = (args: string[], input?: string): { code: number; out: string; err: string } => {
  const r = spawnSync('docker', args, { encoding: 'utf8', input, timeout: 300000, env: { ...process.env, PATH: `${process.env.PATH ?? ''}:/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin` } });
  return { code: r.status ?? 1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? String(r.error ?? '')).trim() };
};
/** Stops and deletes a trial's database container, and what is in it. */
function dropServed(uuid: string): void {
  const s = served(uuid);
  if (s && /^coolimac-db-[a-z0-9]+$/.test(s.container)) docker(['rm', '-f', '-v', s.container]);
}
/**
 * Starts a Postgres or MySQL of a trial's own in Docker (compiler's pen databases; Docker was allowed for these by
 * the owner on 28 November 2026). It listens on this Mac only, on a port the Mac chooses; it has one database and
 * one user, both called `pen`, with a password made for it.
 */
function startServed(uuid: string, kind: 'postgres' | 'mysql'): Served {
  if (docker(['version', '--format', '{{.Server.Version}}']).code !== 0) throw new HttpError(503, 'Docker is not running on this Mac, and a Postgres or MySQL database needs it. Start Docker, or use SQLite, which needs nothing.');
  const container = `coolimac-db-${uuid.slice(0, 16)}`;
  const password = randomUUID().replace(/-/g, '');
  docker(['rm', '-f', '-v', container]);
  const run = kind === 'postgres'
    ? ['run', '-d', '--name', container, '--label', 'coolimac=database', '-e', 'POSTGRES_USER=pen', '-e', `POSTGRES_PASSWORD=${password}`, '-e', 'POSTGRES_DB=pen', '-p', '127.0.0.1::5432', '--memory', '512m', 'postgres:17-alpine']
    : ['run', '-d', '--name', container, '--label', 'coolimac=database', '-e', 'MYSQL_DATABASE=pen', '-e', 'MYSQL_USER=pen', '-e', `MYSQL_PASSWORD=${password}`, '-e', `MYSQL_ROOT_PASSWORD=${password}`, '-p', '127.0.0.1::3306', '--memory', '1g', 'mysql:8'];
  const started = docker(run);
  if (started.code !== 0) throw new HttpError(502, `Docker could not start the database: ${started.err.split('\n').pop()}`);
  const port = Number(/:(\d+)\s*$/m.exec(docker(['port', container, kind === 'postgres' ? '5432/tcp' : '3306/tcp']).out)?.[1] ?? 0);
  if (!port) { docker(['rm', '-f', '-v', container]); throw new HttpError(502, 'The database started, but its port could not be read.'); }
  // It is ready when its own client can ask it something.
  const ask = kind === 'postgres' ? ['exec', container, 'pg_isready', '-U', 'pen', '-d', 'pen', '-h', '127.0.0.1'] : ['exec', '-e', `MYSQL_PWD=${password}`, container, 'mysql', '-upen', '-h127.0.0.1', '-e', 'select 1', 'pen'];
  let ready = false;
  for (let i = 0; i < 90 && !ready; i++) { ready = docker(ask).code === 0; if (!ready) spawnSync('/bin/sleep', ['1']); }
  if (!ready) { docker(['rm', '-f', '-v', container]); throw new HttpError(504, 'The database did not become ready within a minute and a half.'); }
  const env: Record<string, string> = kind === 'postgres'
    ? { DATABASE_URL: `postgres://pen:${password}@127.0.0.1:${port}/pen`, PGHOST: '127.0.0.1', PGPORT: String(port), PGUSER: 'pen', PGPASSWORD: password, PGDATABASE: 'pen' }
    : { DATABASE_URL: `mysql://pen:${password}@127.0.0.1:${port}/pen`, MYSQL_HOST: '127.0.0.1', MYSQL_PORT: String(port), MYSQL_USER: 'pen', MYSQL_PASSWORD: password, MYSQL_DATABASE: 'pen' };
  return { kind, container, port, password, env };
}
/** Runs SQL against a trial's Postgres or MySQL with the database's own client, inside its container. */
export function queryServed(teamId: number, uuid: string, sql: string): { output: string; code: number } {
  const s = served(owned(teamId, uuid).uuid);
  if (!s) throw new HttpError(409, 'It has no Postgres or MySQL database.');
  const r = s.kind === 'postgres' ? docker(['exec', '-i', '-e', `PGPASSWORD=${s.password}`, s.container, 'psql', '-X', '-q', '-U', 'pen', '-d', 'pen', '-h', '127.0.0.1', '-v', 'ON_ERROR_STOP=1'], sql) : docker(['exec', '-i', '-e', `MYSQL_PWD=${s.password}`, s.container, 'mysql', '-upen', '-h127.0.0.1', '--table', 'pen'], sql);
  return { output: `${r.out}${r.err ? `\n${r.err}` : ''}`.trim().slice(-100_000), code: r.code };
}

/**
 * Gives a tried repository a database of its own, or takes it away. SQLite is a file in its folder. Postgres and
 * MySQL each run in Docker beside it. Either way its program is told through DATABASE_URL (and the usual names for
 * that kind) from its next start, a `db/seed.sql` in the repository is run into it once, and a running program is
 * started again so that it sees the change. Taking it away deletes what is in it.
 */
export async function setDatabase(teamId: number, uuid: string, want: boolean | DatabaseKind | 'none'): Promise<{ database: DatabaseKind | null; seeded: boolean }> {
  const trial = owned(teamId, uuid);
  notHeld(trial);
  if (!trial.stack || trial.stack === 'page' || trial.state === 'building' || trial.state === 'cannot') throw new HttpError(409, 'There is nothing here to give a database to.');
  const kind: DatabaseKind | null = want === true ? 'sqlite' : want === false || want === 'none' ? null : want;
  if (kind !== null && !['sqlite', 'postgres', 'mysql'].includes(kind)) throw new HttpError(422, 'That is not a kind of database offered here.');
  const dir = nativeDir(trial.uuid);
  const project = projectOf(trial);
  let seeded = false;
  if (databaseOf(trial.uuid) !== kind) {
    // Whatever it had is taken away first.
    dropServed(trial.uuid);
    rmSync(join(dir, 'data'), { recursive: true, force: true });
    if (kind) mkdirSync(join(dir, 'data'), { recursive: true });
    const seed = existsSync(join(project, 'db', 'seed.sql')) ? readFileSync(join(project, 'db', 'seed.sql'), 'utf8') : null;
    if (kind === 'sqlite') {
      writeFileSync(join(dir, 'data', 'app.db'), '');
      if (seed !== null) seeded = (await limited(dir, { stack: trial.stack as RunPlan['stack'], kind: 'tool', why: '', install: null, start: 'sqlite3 "$SQLITE_PATH" < db/seed.sql', pageFolders: [], tools: trial.tools ?? [], hint: null }, project)).code === 0;
    } else if (kind) {
      const s = startServed(trial.uuid, kind);
      writeFileSync(servedFile(trial.uuid), JSON.stringify(s), { mode: 0o600 });
      if (seed !== null) seeded = queryServed(teamId, uuid, seed).code === 0;
    }
  }
  recordDatabase(trial, kind);
  // A program that is running is started again, so that it is told about the database (or no longer is).
  if (trial.state === 'running' && (trial.kind === 'server' || trial.kind === 'tab')) { stop(trial.id); setTrial(trial.id, { state: 'asleep', urls: [] }); await wakeTrial(teamId, uuid); }
  return { database: kind, seeded };
}

// ---------- a tried repository's files, to read and change (compiler's editor, kept plain)

const NOT_SOURCE = new Set(['node_modules', '.venv', 'venv', '.git', 'target', 'dist', 'build', '.next', '__pycache__', '.cache', 'vendor']);
/** The text files of a trial's project, as paths inside it. What tools put there (packages, builds) is left out. */
export function trialFiles(teamId: number, uuid: string): string[] {
  const project = projectOf(owned(teamId, uuid));
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    let entries: import('node:fs').Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (found.length >= 1500) return;
      const p = join(dir, e.name);
      if (e.isDirectory()) { if (depth < 8 && !NOT_SOURCE.has(e.name) && e.name !== '.coolimac-app') walk(p, depth + 1); }
      else if (e.isFile() && statSync(p).size <= 1_000_000 && !/\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp[34]|wav|ogg|webm|zip|gz|pdf|glb|hdr|bin|wasm|lockb)$/i.test(e.name) && e.name !== '.coolimac-app') found.push(p.slice(project.length + 1));
    }
  };
  walk(project, 0);
  return found;
}
/** A file of a trial's project by its path inside it, checked to be inside it and not a link out of it. */
function trialFile(teamId: number, uuid: string, path: string, mustExist: boolean): string {
  const project = projectOf(owned(teamId, uuid));
  if (!path || path.startsWith('/') || path.split('/').some((part) => part === '..' || part === '')) throw new HttpError(422, 'That is not a file of this repository.');
  const file = join(project, path);
  const parent = realpathSync(join(file, '..'));
  if (parent !== project && !parent.startsWith(project + sep)) throw new HttpError(422, 'That is not a file of this repository.');
  if (existsSync(file)) { const real = realpathSync(file); if (real !== join(parent, path.split('/').pop()!) || !statSync(real).isFile()) throw new HttpError(422, 'That is not a file of this repository.'); }
  else if (mustExist) throw new HttpError(404, 'There is no such file.');
  return file;
}
export function readTrialFile(teamId: number, uuid: string, path: string): { path: string; content: string } {
  const data = readFileSync(trialFile(teamId, uuid, path, true));
  if (data.length > 1_000_000 || data.subarray(0, 8000).includes(0)) throw new HttpError(422, 'That file is not text, or is too large to change here.');
  return { path, content: data.toString('utf8') };
}
export function writeTrialFile(teamId: number, uuid: string, path: string, content: string): { path: string; bytes: number } {
  if (content.length > 1_000_000) throw new HttpError(422, 'That is too large to save here.');
  writeFileSync(trialFile(teamId, uuid, path, false), content);
  // A file changed here is part of how this version is made to run: it goes into the run record.
  recordEdit(owned(teamId, uuid), path, content);
  return { path, bytes: Buffer.byteLength(content) };
}

// ---------- write code and run it (compiler's editor-and-run, in the languages this Mac has, inside the seal)

interface Language { id: string; name: string; tool: string; file: string; run: string; sample: string }
const LANGUAGES: Language[] = [
  { id: 'javascript', name: 'JavaScript', tool: 'node', file: 'main.js', run: 'node main.js', sample: 'console.log("Hello from JavaScript");' },
  { id: 'typescript', name: 'TypeScript', tool: 'node', file: 'main.ts', run: 'node main.ts', sample: 'const who: string = "TypeScript";\nconsole.log(`Hello from ${who}`);' },
  { id: 'python', name: 'Python', tool: 'python3', file: 'main.py', run: 'python3 main.py', sample: 'print("Hello from Python")' },
  { id: 'go', name: 'Go', tool: 'go', file: 'main.go', run: 'go run main.go', sample: 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("Hello from Go")\n}' },
  { id: 'rust', name: 'Rust', tool: 'cargo', file: 'main.rs', run: 'rustc -O -o main main.rs && ./main', sample: 'fn main() {\n    println!("Hello from Rust");\n}' },
  { id: 'swift', name: 'Swift', tool: 'swiftc', file: 'main.swift', run: 'swiftc -O -o main main.swift && ./main', sample: 'print("Hello from Swift")' },
  { id: 'c', name: 'C', tool: 'cc', file: 'main.c', run: 'cc -O2 -o main main.c && ./main', sample: '#include <stdio.h>\n\nint main(void) {\n    puts("Hello from C");\n    return 0;\n}' },
  { id: 'cpp', name: 'C++', tool: 'cc', file: 'main.cpp', run: 'c++ -std=c++17 -O2 -o main main.cpp && ./main', sample: '#include <iostream>\n\nint main() {\n    std::cout << "Hello from C++" << std::endl;\n}' },
  { id: 'ruby', name: 'Ruby', tool: 'ruby', file: 'main.rb', run: 'ruby main.rb', sample: 'puts "Hello from Ruby"' },
  { id: 'perl', name: 'Perl', tool: 'perl', file: 'main.pl', run: 'perl main.pl', sample: 'print "Hello from Perl\\n";' },
  { id: 'php', name: 'PHP', tool: 'php', file: 'main.php', run: 'php main.php', sample: '<?php\necho "Hello from PHP\\n";' },
  { id: 'bash', name: 'Bash', tool: 'bash', file: 'main.sh', run: 'bash main.sh', sample: 'echo "Hello from Bash"' },
  { id: 'java', name: 'Java', tool: 'java', file: 'Main.java', run: 'java Main.java', sample: 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from Java");\n    }\n}' },
  { id: 'lua', name: 'Lua', tool: 'lua', file: 'main.lua', run: 'lua main.lua', sample: 'print("Hello from Lua")' },
  { id: 'deno', name: 'Deno', tool: 'deno', file: 'main.ts', run: 'deno run main.ts', sample: 'console.log("Hello from Deno");' },
  { id: 'bun', name: 'Bun', tool: 'bun', file: 'main.ts', run: 'bun run main.ts', sample: 'console.log("Hello from Bun");' },
];
/** Whether a language's tool is really on this Mac. macOS ships a `java` that only says Java is not installed. */
const usable = (l: Language): boolean => installed(l.tool) && (l.tool !== 'java' || spawnSync('/usr/libexec/java_home', [], { stdio: 'ignore' }).status === 0);
/**
 * The languages code can be written in here: the ones whose tool is on this Mac, and after them the ones compiler
 * runs in Docker whose image is on this Mac (said in their name).
 */
export function languages(): Array<Pick<Language, 'id' | 'name' | 'sample'>> {
  const own = LANGUAGES.filter(usable).map(({ id, name, sample }) => ({ id, name, sample }));
  return [...own, ...dockerLanguages().filter((d) => !own.some((l) => l.id === d.id)).map(({ id, name, sample }) => ({ id, name: `${name} (in Docker)`, sample }))];
}
/** Runs a piece of code once, in a folder of its own that is removed afterwards: inside the seal, or, for a language this Mac has no tool for, in compiler's Docker image for it. */
export async function runCode(language: string, code: string): Promise<{ output: string; code: number | null; stopped: string | null }> {
  const lang = LANGUAGES.find((l) => l.id === language && usable(l));
  const inDocker = lang ? undefined : dockerLanguages().find((l) => l.id === language);
  if (!lang && !inDocker) throw new HttpError(422, 'That language is not on this Mac.');
  if (!code.trim() || code.length > 200_000) throw new HttpError(422, 'Give some code to run.');
  const uuid = `scratch${randomUUID().replace(/-/g, "")}`.slice(0, 39);
  const dir = nativeDir(uuid);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', (lang ?? inDocker!).file), code);
  try {
    if (inDocker) return await runInDocker(inDocker, realpathSync(join(dir, 'src')), runSeconds(), memoryLimitMb());
    return await limited(dir, { stack: 'node', kind: 'tool', why: '', install: null, start: lang!.run, pageFolders: [], tools: [lang!.tool], hint: null });
  } finally { removeNativeDir(uuid); }
}

/** Wakes a sleeping (or stopped) trial: its program is started again from the files already there; nothing is installed again. */
export async function wakeTrial(teamId: number, uuid: string, command?: string): Promise<Trial> {
  const trial = owned(teamId, uuid);
  notHeld(trial);
  allowClaude(nativeDir(trial.uuid), trial.claude === true);
  // With a command of the person's own (as GitTube lets a start command be changed), anything that is not busy
  // can be started; without one, only what is asleep or stopped.
  if (command !== undefined && (!command.trim() || command.length > 2000)) throw new HttpError(422, 'Give the command to start it with.');
  if (command ? (trial.state === 'building' || trial.state === 'cannot' || !trial.stack || trial.stack === 'page') : (trial.state !== 'asleep' && trial.state !== 'exited')) throw new HttpError(409, command ? 'It cannot be started with a command now.' : 'It is not asleep.');
  stop(trial.id);
  if (!existsSync(join(nativeDir(trial.uuid), 'src'))) throw new HttpError(410, 'Its files are no longer there. Remove it and try it again.');
  const project = projectOf(trial);
  const worked = detect(project, installed, !trial.on_mac);
  const plan: RunPlan | null = command ? { stack: (trial.stack ?? 'node') as RunPlan['stack'], kind: 'server', why: trial.why ?? '', install: null, start: `${keptPrefix((trial.plan as RunPlan | undefined)?.start ?? (trial.plan as RunPlan | undefined)?.install)}${command}`, pageFolders: [], tools: trial.tools ?? [], hint: null } : 'cannot' in worked ? null : worked;
  if (!plan || !plan.start) throw new HttpError(422, 'There is nothing to start for it.');
  if (command) recordStartWith(trial, command);
  setTrial(trial.id, { state: 'building', urls: [], note: command ? `Starting it with: ${command}` : 'Waking.', ...(command ? { kind: 'server' as const, why: `Started with a command of your own: ${command}` } : {}) });
  const started = await startProgram(nativeDir(trial.uuid), { ...plan, install: null }, 'run', project);
  live.set(trial.id, { run: started });
  void bringUp(trial, started, plan.kind).catch((e) => setTrial(trial.id, { state: 'failed', note: e instanceof Error ? e.message : String(e) }));
  return ctx().store.get('trials', trial.id)!;
}

export function trialsOf(teamId: number): Array<Trial & { application_path: string | null; status: string | null; output: boolean; terminal: boolean; files: boolean }> {
  return ctx().store.all('trials').filter((t) => t.team_id === teamId).sort((a, b) => b.id - a.id)
    .map((t) => ({ ...t, database: (() => { try { return databaseOf(t.uuid); } catch { return null; } })(), videos: t.videos ? forThisMac(teamId, t.videos) : t.videos, application_path: null, status: null, output: !!t.stack && t.stack !== 'page', terminal: !!t.stack && t.stack !== 'page' && t.state !== 'building' && t.state !== 'cannot' && t.state !== 'held', files: !!t.stack && t.state !== 'building' && t.state !== 'cannot' }));
}

/** A trial the reading of its code stopped runs nothing until the person says to go on (`goOn`): every other way of starting something in it is refused. */
function notHeld(trial: Trial): void {
  if (trial.state === 'held') throw new HttpError(409, 'The reading of its code stopped it. Nothing of it is run until you choose "Run it anyway" on its row.');
}

function owned(teamId: number, uuid: string): Trial {
  const trial = ctx().store.byUuid('trials', uuid);
  if (!trial || trial.team_id !== teamId) throw new HttpError(404, 'Not found.');
  return trial;
}

/** What a trial's program has printed, for the page's Output link. */
export function trialOutput(teamId: number, uuid: string): string {
  const trial = owned(teamId, uuid);
  try { return readFileSync(join(nativeDir(trial.uuid), 'output.log'), 'utf8').slice(-200000) || '(nothing printed yet)'; } catch { return '(no output)'; }
}

/** What to start a sealed shell in a trial's folder with. The shell is under the same seal as the program. */
export async function trialShell(teamId: number, uuid: string): Promise<{ file: string; args: string[]; cwd: string; env: Record<string, string> }> {
  const trial = owned(teamId, uuid);
  notHeld(trial);
  if (!trial.stack || trial.stack === 'page' || !existsSync(nativeDir(trial.uuid))) throw new HttpError(400, 'This trial has no terminal.');
  return sealedShell(nativeDir(trial.uuid), { tools: trial.tools ?? [] }, projectOf(trial));
}

/** A trial's files as a .tar.gz stream, and a name for it. */
export function trialArchive(teamId: number, uuid: string): { stream: NodeJS.ReadableStream; name: string } {
  const trial = owned(teamId, uuid);
  if (!existsSync(join(nativeDir(trial.uuid), 'src'))) throw new HttpError(404, 'Its files are no longer here.');
  return { stream: archive(nativeDir(trial.uuid)).stdout!, name: `${trial.repo.split('/').pop()}.tar.gz` };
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
  const trial = owned(teamId, uuid);
  stop(trial.id);
  dropServed(trial.uuid); // its database container, if it has one, goes with it
  removeNativeDir(trial.uuid);
  ctx().store.delete('trials', trial.id);
}

/** Stops everything this process started. Called when the app closes, so no program outlives it. */
export function stopAllTrials(): void {
  for (const id of [...live.keys()]) stop(id);
  stopEgress();
}

/** At start: a trial left as running or building by an app that has since closed is no longer running. */
export function settleTrialsAtStart(): void {
  emptyTrash(); // what a closed run of the app had not finished deleting
  for (const t of ctx().store.all('trials')) {
    if (t.online && (t.kind === 'server' || t.kind === 'tab')) {
      // What is online on this Mac is started again with Coolimac.
      setTrial(t.id, { state: 'asleep', urls: [], note: 'It is online: it is being started again now that Coolimac has started.' });
      setTimeout(() => void wakeTrial(t.team_id, t.uuid).catch((e) => setTrial(t.id, { state: 'failed', note: e instanceof Error ? e.message : String(e) })), 800).unref();
    } else if (t.state === 'running' && (t.kind === 'server' || t.kind === 'tab')) setTrial(t.id, { state: 'asleep', urls: [], note: 'Asleep: its program stopped when the app was closed. Its files are kept. Wake it to use it again.' });
    else if (t.state === 'running' || t.state === 'building') setTrial(t.id, { state: 'exited', urls: [], note: 'It stopped when the app was closed. Remove it and try it again.' });
  }
}
