// What happens between "how to run it has been worked out" and "it is running": the code is read before it runs
// (reader/), where it connects is watched (reader/watch.ts), and a run that fails is repaired where it can be
// (repair.ts). tryrepo.ts hands a trial over to `guarded` once it has a plan.
//
// The order, and why:
//   1. The repository's own code is read before anything at all is run.
//   2. Its packages are fetched with their install scripts held back, where the package tool can do that
//      (npm; `go mod download` and `cargo fetch` run nothing in any case), and read. Only then do install scripts run.
//   3. After installing, everything is read once more, before the program is started: whatever arrived during the
//      install is read then. Units already read are remembered, so this costs nothing for them.
//   4. A reading that says "stop" holds the trial: nothing more is run until the person says to go on.
//   5. The program is started. Its door on the proxy is told which names the reading expects.
//   6. If it fails, the cause is named; where another way could cure it, one is asked for, checked and tried,
//      three attempts in all.
// Every step that runs anything runs inside the trial's seal. Nothing here loosens it.
//
// Where a package tool is not known to hold install scripts back and run them afterwards (bun, yarn and Python's
// tools: not checked), step 2 is skipped: install scripts then run, sealed, before they have been read, and the
// card says so. npm and pnpm are known to (see `prefetch`), and npm's install is swapped for pnpm's (`withPnpm`).
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { ctx } from './context.ts';
import { NPM_INSTALL, olderNodePart, type RunPlan } from './detect.ts';
import { closeEgress, egressPhase, egressSeen, expect } from './egress.ts';
import { allows, readSetup, setupLine, type Setup } from './setup.ts';
import { allowClaude, installed, startProgram, stopRun, type NativeRun } from './native.ts';
import { asker, type Ask } from './reader/ai.ts';
import { aiReads, readCode, type Card } from './reader/index.ts';
import { memoryFor } from './reader/memory.ts';
import { seen, seenLine, type Seen } from './reader/watch.ts';
import { MAX_ATTEMPTS, nameCause, propose, type Attempt, type Way } from './repair.ts';
import type { Trial } from './types.ts';

/** What tryrepo.ts lends: its own ways of changing a trial, waiting for a program and bringing one up. */
export interface Hooks {
  set(id: number, patch: Partial<Trial>): void;
  get(id: number): Trial | undefined;
  finished(id: number, run: NativeRun, seconds: number): Promise<number | 'timeout' | null>;
  bringUp(trial: Trial, run: NativeRun, kind: RunPlan['kind']): Promise<void>;
  serve(trial: Trial, project: string, plan: RunPlan): Promise<void>;
  /** Tells tryrepo.ts which program is the trial's, so Stop and Remove reach it; null when there is none. */
  track(id: number, run: NativeRun | null): void;
}
export interface Job {
  trial: Trial;
  /** The trial's folder. */
  dir: string;
  /** The project's folder inside it. */
  project: string;
  plan: RunPlan;
  /** The person has seen the reading and said to go on. */
  approved?: boolean;
  /** How Claude is asked (the tests give their own). */
  ask?: Ask;
}

/** Whether a Node project lists a package that comes straight from a git repository rather than from the registry. */
export function gitPackages(project: string): boolean {
  try {
    const fd = openSync(join(project, 'package.json'), constants.O_RDONLY | constants.O_NOFOLLOW);
    let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    try { const buf = Buffer.alloc(Math.min(fstatSync(fd).size, 1_000_000)); readSync(fd, buf, 0, buf.length, 0); pkg = JSON.parse(buf.toString('utf8')) as typeof pkg; } finally { closeSync(fd); }
    return Object.values({ ...pkg.dependencies, ...pkg.devDependencies }).some((v) => typeof v === 'string' && /^(?:github:|gitlab:|bitbucket:|git\+|git:\/\/|https?:\/\/[^ ]+\.git\b|[\w.-]+\/[\w.-]+(?:#.*)?$)/.test(v));
  } catch { return false; }
}

/** What a trial carries from here, beside its usual fields. */
export interface Guarded { reading?: Card & { seen?: Seen }; attempts?: Attempt[]; read_ok?: boolean }

/**
 * Whether names its setup does not name are held back. On unless a person turns it off (since 29 November 2026: the
 * isolated space is built for the setup; before, names were only watched unless a person asked for them held).
 */
export const holdsUnexpected = (teamId: number): boolean => memoryFor(ctx().dataDir).setting(`hold:${teamId}`) !== '0';
/** The names a person has allowed for a repository after it was refused them. */
export function grantedFor(repo: string): string[] {
  try { const v = JSON.parse(memoryFor(ctx().dataDir).setting(`granted:${repo.toLowerCase()}`) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}
/** Allows names for a repository from now on: each must be a host name, at most twenty in all. */
export function grant(repo: string, names: string[]): string[] {
  const ok = names.map((n) => n.toLowerCase().trim()).filter((n) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(n) && n.length <= 253);
  const all = [...new Set([...grantedFor(repo), ...ok])].slice(0, 20);
  memoryFor(ctx().dataDir).setSetting(`granted:${repo.toLowerCase()}`, JSON.stringify(all));
  return all;
}
export function setHoldsUnexpected(teamId: number, on: boolean): void { memoryFor(ctx().dataDir).setSetting(`hold:${teamId}`, on ? '1' : '0'); }

const PNPM_ALL = '--config.dangerously-allow-all-builds=true';
/** pnpm told to lay packages out flat, the way npm does: a project written for npm often uses packages it does not list itself. */
const PNPM_FLAT = '--config.node-linker=hoisted';
const PNPM_FOR_NPM = `pnpm install ${PNPM_ALL} --config.strict-dep-builds=false ${PNPM_FLAT}`;
/** A project that ships npm's list of exact versions has it turned into pnpm's first, so the same versions are fetched. */
const PNPM_IMPORT = '(test ! -f package-lock.json || test -f pnpm-lock.yaml || pnpm import || true)';

/**
 * npm's install swapped for pnpm's, wherever a plan would install with npm and pnpm is on this Mac.
 * (The owner, 28 November 2026: "any npm install script should be swapped out for a pnpm install script".)
 * Checked on pnpm 11.7.0: with the flat layout it installs a project written for npm, including one that uses a
 * package it does not list; with pnpm's own layout such a project fails. If pnpm cannot install it, npm is used
 * after all, so nothing that ran before stops running. Scripts are still run with the project's own script names.
 */
export function withPnpm(plan: RunPlan, has: (tool: string) => boolean = installed): RunPlan {
  const install = plan.install ?? '';
  // Already swapped (a trial that is gone on with, or woken, comes through here again): left as it is.
  // An old project that is given an older Node keeps that Node's own npm: this Mac's pnpm does not run on it.
  if (!install.includes(NPM_INSTALL) || install.includes(PNPM_FOR_NPM) || install.includes('$HOME/.tools') || olderNodePart(install) || !has('pnpm')) return plan;
  return {
    ...plan,
    install: install.replaceAll(NPM_INSTALL, `(${PNPM_IMPORT} && ${PNPM_FOR_NPM}) || (${NPM_INSTALL})`),
    tools: plan.tools.includes('pnpm') ? plan.tools : [...plan.tools, 'pnpm'],
    why: plan.why.replace(/using npm\b/, 'using npm, installed with pnpm in its place'),
  };
}

/**
 * How to fetch a plan's packages without running any of their code, and what then runs the install scripts that
 * were held back; null where the package tool is not known to do both. Checked on this Mac, offline, with a
 * package whose install script leaves a mark: npm 11.20.0 (`--ignore-scripts`, then `npm rebuild`) and pnpm 11.7.0
 * (`--ignore-scripts`, then `pnpm rebuild` told to allow builds and told the layout) both hold the script back and
 * run it afterwards. A plain `pnpm rebuild` does not run it, and neither does a second `pnpm install`.
 */
export function prefetch(plan: Pick<RunPlan, 'stack' | 'install'>, project?: string): { fetch: string; finish: string | null } | null {
  const install = plan.install ?? '';
  // A package taken straight from a git repository is built when it arrives, by an install script of its own
  // (`prepare`); held back, that build never happens and nothing runs it afterwards (Doodle3D-Transform: two such
  // packages arrived without their built files). A project with one is installed in one step, as bun's and yarn's are.
  if (plan.stack === 'node' && project && gitPackages(project)) return null;
  if (!install || install.includes('$HOME/.tools')) return null; // a package tool that is itself fetched first
  if (plan.stack === 'node' && install.includes(PNPM_FOR_NPM)) return { fetch: `${PNPM_IMPORT} && ${PNPM_FOR_NPM} --ignore-scripts`, finish: `pnpm rebuild ${PNPM_ALL} ${PNPM_FLAT}` };
  if (plan.stack === 'node' && install.includes(NPM_INSTALL)) return { fetch: `${olderNodePart(install)}${NPM_INSTALL.replaceAll('npm install ', 'npm install --ignore-scripts ')}`, finish: `${olderNodePart(install)}npm rebuild --no-audit --no-fund` };
  const pnpm = /^pnpm install( [^&|;]*)?/.exec(install);
  if (plan.stack === 'node' && pnpm) return { fetch: `${pnpm[0].trim()} --ignore-scripts`, finish: `pnpm rebuild${pnpm[0].includes(PNPM_ALL) ? ` ${PNPM_ALL}` : ''}` };
  if (plan.stack === 'go' && /^go (?:build|mod download)\b/.test(install)) return { fetch: 'go mod download', finish: null };
  if (plan.stack === 'rust' && /^cargo build\b/.test(install)) return { fetch: 'cargo fetch', finish: null };
  return null;
}

/** The end of a file, read without following a link (a sealed program can put a link where its log is). */
export function safeTail(file: string, bytes: number): string {
  let fd: number;
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return ''; }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return '';
    const n = Math.min(bytes, st.size);
    const buf = Buffer.allocUnsafe(n);
    return buf.subarray(0, readSync(fd, buf, 0, n, st.size - n)).toString('utf8');
  } catch { return ''; } finally { closeSync(fd); }
}
const lastOf = (log: string): string => log.trim().split('\n').slice(-3).join(' | ').slice(0, 300);

/** The package tools a changed command may call that are on this Mac. */
const TOOLS = ['node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'python3', 'uv', 'go', 'cargo', 'make'];
const toolsFor = (plan: RunPlan, way: Way): string[] => [...new Set([...plan.tools, ...TOOLS.filter((t) => new RegExp(`(^|[\\s&|;])${t}(\\s|$)`).test(`${way.install ?? ''} ${way.start ?? ''}`) && installed(t))])];

/** What a development server prints when its build of the page has failed, and when it has worked (webpack, Create React App). */
const BUILD_FAILED = /webpack: Failed to compile\.|(?:^|\n)Failed to compile\.\s*(?:\n|$)/;
const BUILD_WORKED = /webpack: Compiled successfully|Compiled successfully|compiled successfully|ready in \d+|Local:\s+http/;

/** `soft`: it did not open a page but was left in a usable state (ready to type to), which it goes back to if no better way of starting it is found. */
type Ended = { ok: true } | { ok: false; ended: string; timedOut: boolean; log: string; soft?: Partial<Pick<Trial, 'state' | 'note' | 'kind' | 'why' | 'hint'>> } | 'held' | 'gone';

export async function guarded(job: Job, h: Hooks): Promise<void> {
  const { trial, dir, project } = job;
  const plan = withPnpm(job.plan);
  // A repository the person has let use their Claude is given its bridge (native.ts, bridge/).
  allowClaude(dir, trial.claude === true);
  const id = trial.id;
  const key = realpathSync(dir);
  const dataDir = ctx().dataDir;
  const ai = aiReads(dataDir, trial.team_id);
  const ask = job.ask ?? asker(join(dataDir, 'reader', 'asking'));
  const log = join(key, 'output.log');
  const alive = (): boolean => h.get(id) !== undefined;
  const set = (patch: Partial<Trial> & Guarded): void => h.set(id, patch as Partial<Trial>);
  let card: Card | null = null;
  // A trial asked to "run once" has its files deleted as soon as it has an outcome (tryrepo.ts). While attempts
  // remain, a failure is not yet its outcome: the mark is taken off for the duration and put back at the end,
  // and the outcome is then said once more so that it is written down and the files are deleted as asked.
  const runOnce = trial.run_once === true;
  if (runOnce) set({ run_once: false });
  const settle = (): void => { if (!runOnce) return; const t = h.get(id); if (t) { set({ run_once: true }); set({ state: t.state }); } };

  /** Reads the code and puts the card on the trial. A reading that cannot be done is said, and does not stop the run: the seal is what protects. */
  const read = async (covers: Card['covers'], unreadInstall = false): Promise<'go' | 'held' | 'gone'> => {
    try {
      const earlier: Card | null = card;
      card = await readCode({ dataDir, trialDir: key, project, covers, repo: { name: trial.repo, description: trial.description }, ai, ask, onStep: (text) => set({ note: text }) });
      // A trial is read more than once (before installing, after fetching, before starting). The card speaks for
      // the whole trial: what an earlier reading of this same trial read counts as read now, not as remembered.
      if (earlier) {
        card.seconds = Math.round((card.seconds + earlier.seconds) * 10) / 10;
        if (earlier.covers === 'installed') { const n = Math.min(earlier.packages.read_now, card.packages.remembered); card.packages.remembered -= n; card.packages.read_now += n; }
      }
      if (unreadInstall && card.packages.with_install_scripts > 0) card.reasons.push(`${card.packages.with_install_scripts} of its packages ran code while being installed, inside the seal, before that code could be read: its package tool cannot hold those back.`);
    } catch (e) {
      set({ note: `Its code could not be read before running (${e instanceof Error ? e.message : String(e)}). It runs inside the seal all the same.` });
      return alive() ? 'go' : 'gone';
    }
    if (!alive()) return 'gone';
    set({ reading: card });
    if (card.level === 'stop' && !job.approved) {
      if (runOnce) set({ run_once: true });
      set({ state: 'held' as Trial['state'], urls: [], note: `Stopped before ${covers === 'own' ? 'anything was installed or run' : 'it was started'}, for you to decide. ${card.reasons[0] ?? 'The reading of its code said to stop.'}` });
      return 'held';
    }
    return 'go';
  };

  /** Runs one command inside the seal and waits for it to end. */
  const step = async (p: RunPlan, command: string): Promise<'ok' | 'failed' | 'timeout' | 'gone'> => {
    const run = await startProgram(dir, { ...p, install: command, start: null }, 'install', project);
    h.track(id, run);
    const code = await h.finished(id, run, 1800);
    h.track(id, null);
    return code === null ? 'gone' : code === 0 ? 'ok' : code === 'timeout' ? 'timeout' : 'failed';
  };

  if (plan !== job.plan) set({ plan: plan as unknown as Trial['plan'], why: plan.why, tools: plan.tools });
  if (job.approved) set({ read_ok: true });
  // 1. Its own code, before anything is run.
  const first = await read('own');
  if (first !== 'go') return;
  if (plan.kind === 'page' && !plan.install) { await h.serve(trial, project, plan); return settle(); }

  /**
   * Its isolated space, built for its setup: the door on the proxy passes only the names the setup names (setup.ts).
   * Built again whenever the reading or the way of running it changes, so it always follows both.
   */
  const build = (p: RunPlan): void => {
    const s: Setup = readSetup(project, p, card?.hosts ?? [], grantedFor(trial.repo));
    const hold = holdsUnexpected(trial.team_id);
    expect(key, (host) => allows(s, host), hold);
    set({ setup: { ...s, held: hold, line: setupLine(s) } });
  };
  let since = Date.now();

  const once = async (p: RunPlan, install: boolean): Promise<Ended> => {
    const serves = p.kind === 'server' || p.kind === 'tab';
    since = Date.now();
    build(p);
    egressPhase(key, 'install');
    if (install && p.install) {
      // 2. Packages fetched with their install scripts held back, and read.
      const pre = prefetch(p, project);
      let held = false;
      if (pre) {
        set({ note: 'Fetching its packages. Their install scripts are held back until they have been read.' });
        const fetched = await step(p, pre.fetch);
        if (fetched === 'gone') return 'gone';
        if (fetched === 'ok') { held = true; const r = await read('installed'); if (r !== 'go') return r; build(p); }
      }
      set({ note: 'Installing, sealed by macOS.' });
      const did = await step(p, held && pre?.finish ? `${pre.finish} && ${p.install}` : p.install);
      if (did === 'gone') return 'gone';
      if (did !== 'ok') { const text = safeTail(log, 16_000); return { ok: false, timedOut: did === 'timeout', log: text, ended: did === 'timeout' ? 'Installing took more than thirty minutes and was stopped.' : `Installing failed. The last thing it printed: ${lastOf(text)}` }; }
      // 3. Everything that is there now, before it is started.
      const r = await read('installed', !held);
      if (r !== 'go') return r;
    }
    if (!serves) {
      if (p.kind === 'page') { await h.serve(trial, project, p); return h.get(id)?.state === 'failed' ? { ok: false, timedOut: false, log: safeTail(log, 16_000), ended: h.get(id)?.note ?? 'No page was found.' } : { ok: true }; }
      set({ state: 'ready', note: p.hint ? `Installed. Open its terminal and try: ${p.hint}` : 'Installed. Open its terminal to use it.' });
      return { ok: true };
    }
    // 5. Started, with its space built again from the setup as read now (the installed packages have been read too).
    build(p);
    set({ note: p.kind === 'tab' ? 'Preparing it for the browser tab. Nothing is installed into it.' : 'Starting, sealed by macOS.' });
    egressPhase(key, 'run');
    const run = await startProgram(dir, { ...p, install: null }, 'run', project);
    h.track(id, run);
    await h.bringUp(h.get(id) ?? trial, run, p.kind);
    const now = h.get(id);
    if (!now) return 'gone';
    if (now.state === 'failed') return { ok: false, timedOut: /thirty minutes/.test(now.note ?? ''), log: safeTail(log, 16_000), ended: now.note ?? 'It failed.' };
    // A program that was to serve a page and stopped without opening one is left "ready to type to" by tryrepo.ts.
    // Where what it printed says what it wanted (a settings file, an argument, a file that is not there), that is
    // worth another way of starting it (glance: "reading glance.yml: no such file", with an example file in its
    // docs folder). If no other way is found it stays as it was left: ready, not failed.
    if (now.state === 'ready' && p.kind === 'server') {
      const text = safeTail(log, 16_000);
      const since = text.slice(Math.max(0, text.lastIndexOf('[starting]')));
      const wanted = nameCause(since).id;
      if (wanted === 'needs-argument' || wanted === 'nothing-to-run') return { ok: false, timedOut: false, log: since, ended: now.note ?? 'It stopped without opening a page.', soft: { state: now.state, note: now.note, kind: now.kind, why: now.why, hint: now.hint } };
    }
    // A development server answers on its port even when its own build of the page has failed, and then shows an
    // empty page (Doodle3D-Transform: "webpack: Failed to compile", a blank page that read "Running"). Its own
    // verdict is waited for a short while; a failed build is a failure, so that it is repaired or said plainly.
    if (now.state === 'running' && p.kind === 'server') {
      const from = Date.now();
      for (;;) {
        // Only what was printed since this start: an earlier attempt's verdict is further up the same log.
        const all = safeTail(log, 24_000);
        const text = all.slice(Math.max(0, all.lastIndexOf('[starting]')));
        if (BUILD_FAILED.test(text)) {
          stopRun(run); h.track(id, null);
          set({ state: 'building', urls: [] });
          // Only what it printed since it was started names the cause: what the install printed before is another matter.
          return { ok: false, timedOut: false, log: text, ended: `It started, but its own build of the page failed, so the page would be empty. ${lastOf(text.replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => /ERROR in|Module (?:build failed|not found)|Cannot find|Error:/.test(l)).slice(0, 3).join('\n'))}` };
        }
        // webpack's own old server says when it is serving long before its first build ends: its verdict is waited for longer.
        if (BUILD_WORKED.test(text) || Date.now() - from > (/webpack output is served from/.test(text) ? 420_000 : 30_000)) break;
        await new Promise((r) => setTimeout(r, 1000));
        if (!alive()) return 'gone';
      }
    }
    return { ok: true };
  };

  // 6. Up to three attempts.
  const attempts: Attempt[] = [];
  const tried: Array<Way & { ended: string }> = [];
  let way: Way = { install: plan.install, start: plan.start, kind: plan.kind };
  let p = plan;
  let install = true;
  for (let n = 1; ; n++) {
    const ended = await once(p, install);
    if (ended === 'gone' || ended === 'held') return;
    if (ended.ok) {
      if (n > 1) {
        attempts.push({ n, install: way.install, start: way.start, ended: 'It worked.', cause: null, change: null });
        // The way that worked is the trial's plan from now on, so its run record keeps it for this version.
        set({ attempts, plan: p as unknown as Trial['plan'], kind: p.kind, tools: p.tools, why: `${plan.why} It did not run the first way; attempt ${n} worked: ${attempts[n - 2]?.change ?? 'another way of running it'}` });
      }
      settle();
      if (p.kind === 'server' || p.kind === 'tab') later(key, card, (s) => { const t = h.get(id); if (t && card) set({ reading: { ...card, seen: s } }); });
      return;
    }
    // A name it was refused because its setup did not name it: the person is asked, not the AI. A changed way of
    // running it would be refused the same name.
    const refused = [...new Set(egressSeen(key).filter((e) => e.t >= since && !e.ok && (e.reason ?? '').startsWith('held')).map((e) => e.host))];
    if (refused.length) {
      attempts.push({ n, install: way.install, start: way.start, ended: ended.ended.slice(0, 400), cause: `It was refused ${refused.slice(0, 6).join(', ')}, which its setup does not name.`, change: null });
      if (runOnce) set({ run_once: true });
      set({ state: 'failed', urls: [], attempts, wants_names: refused.slice(0, 20), note: `It did not run: it tried to reach ${refused.slice(0, 6).join(', ')}${refused.length > 6 ? ` and ${refused.length - 6} more` : ''}, which its setup does not name, and was refused. If you allow ${refused.length === 1 ? 'it' : 'them'}, it is run again with ${refused.length === 1 ? 'that name' : 'those names'} let through.` });
      return;
    }
    const cause = nameCause(ended.log, ended.timedOut);
    attempts.push({ n, install: way.install, start: way.start, ended: ended.ended.slice(0, 400), cause: cause.plain, change: null });
    tried.push({ ...way, ended: ended.ended.slice(0, 200) });
    // tryrepo.ts already says these two causes in its own words when it marks a trial failed.
    const said = cause.id === 'other-system' || cause.id === 'rust-version' || cause.id === 'port-taken';
    // It wants an OpenAI or Anthropic key: it could use the person's Claude instead, if they press the button for it.
    if (cause.id === 'needs-key' && /OPENAI|ANTHROPIC|CLAUDE|LLM|AI_API/i.test(cause.plain) && trial.claude !== true) set({ wants_claude: true });
    const fail = (why: string): void => { if (runOnce) set({ run_once: true }); if (ended.soft) { attempts[attempts.length - 1]!.change ??= why.slice(0, 400); set({ ...ended.soft, urls: [], attempts }); return; } set({ state: 'failed', urls: [], attempts, note: `${said ? '' : `${cause.plain} `}${why}`.trim() }); };
    const printed = `What it printed: ${lastOf(ended.log) || '(nothing)'}`;
    if (!cause.curable) return fail(printed);
    if (n >= MAX_ATTEMPTS) return fail(`${n} ways of running it were tried and none worked. ${printed}`);
    if (!ai) return fail(`${printed} (Working out another way to run it needs the AI, which is off.)`);
    set({ state: 'building', urls: [], attempts, note: `It did not run: ${cause.plain} Working out another way to run it (attempt ${n + 1} of ${MAX_ATTEMPTS}).` });
    // A package its build names as missing is simply added, with the project's own package tool: no AI is needed
    // to see that (Doodle3D-Transform's build wanted babel-core, which its package list leaves out).
    const older = olderNodePart(plan.install) || olderNodePart(plan.start);
    const missing = cause.id === 'missing-package' && p.stack === 'node' ? /Cannot find (?:module|package) '((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)'/.exec(ended.log)?.[1] : undefined;
    const add = missing && way.install && !way.install.includes(` ${missing}`) ? `${way.install} && ${older}npm install --no-save --no-audit --no-fund ${missing}` : null;
    const next = add
      ? { proposal: { giveUp: false, install: add, start: null, kind: null, reason: `Its build could not find the package ${missing}, which its own package list leaves out; it is added.` } }
      : await propose({ repo: trial.repo, stack: p.stack, why: plan.why, now: way, cause, log: ended.log, tools: TOOLS.filter(installed), tried, project }, ask);
    if (!alive()) return;
    if ('refused' in next) return fail(`No other way to run it was found (${next.refused}). ${printed}`);
    if (next.proposal.giveUp) return fail(`${next.proposal.reason} ${printed}`);
    attempts[attempts.length - 1]!.change = next.proposal.reason;
    install = next.proposal.install !== null || !ended.ok && /^Installing/.test(ended.ended);
    // An old project stays on its older Node whatever else is changed.
    const keep = (c: string | null): string | null => (c !== null && older && !c.includes(older) ? `${older}${c}` : c);
    way = { install: keep(next.proposal.install) ?? way.install, start: keep(next.proposal.start) ?? way.start, kind: next.proposal.kind ?? way.kind };
    p = { ...plan, install: way.install, start: way.start, kind: way.kind, hint: way.kind === 'tool' ? (plan.hint ?? way.start) : plan.hint, tools: toolsFor(plan, way) };
    set({ attempts, note: `Attempt ${n + 1} of ${MAX_ATTEMPTS}: ${next.proposal.reason}` });
  }
}

/** A little after a program is up, and again later, what its door has seen is set against what was expected. */
function later(key: string, card: Card | null, put: (s: Seen) => void): void {
  for (const ms of [20_000, 120_000, 600_000]) setTimeout(() => { try { const s = seen(key, card?.hosts ?? []); if (s.reached.length || s.unexpected.length || s.refused.length) put(s); } catch { /* the trial is gone */ } }, ms).unref();
}

/** What a trial's door has seen, now, as a sentence; null when nothing was unexpected. */
export function seenNow(dir: string, card: Card | null): string | null {
  try { return seenLine(seen(realpathSync(dir), card?.hosts ?? [])); } catch { return null; }
}

/** Closes a trial's door when the trial is removed. */
export function forget(dir: string): void { try { closeEgress(realpathSync(dir)); } catch { /* its folder is already gone */ } }
