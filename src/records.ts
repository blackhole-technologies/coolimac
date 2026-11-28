// The run record: what is known about how to run each repository, kept when the repository's files are deleted.
//
// The owner, 28 November 2026: "a record is kept of what works and what doesnt. we MAKE the repos work ... we are
// gathering log data of how to run repos. we should have a way of being able to run a repo once, log the data,
// delete the repo. retain the data. when it is needed again uploaded and repo and run it again. if it has changed
// use the previous version. if the version is newer a new scan takes place in order to create the snashop."
//
// One record per repository (and folder inside it), holding one entry per version (commit) that was run: how it was
// run, what was changed to make it run (a start command of the person's own, files changed here, a database), how it
// ended, what its page answered, and the end of what it printed.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ctx } from './context.ts';
import type { RunPlan } from './detect.ts';
import type { Trial } from './types.ts';

export interface RunVersion {
  /** The commit that was run. */
  version: string;
  at: string;
  /** How it ended: running, ready, failed, cannot, exited. */
  outcome: string;
  /** Whether that is a way of running it that works: it opened its page, or is ready to be typed to. */
  worked: boolean;
  /** How it was run. Null when no way was found. */
  plan: RunPlan | null;
  /** What was changed to make it run. */
  start_with: string | null;
  database: boolean;
  /** Which kind: sqlite, postgres or mysql. Absent in records made before the kinds were offered (those are SQLite). */
  database_kind?: 'sqlite' | 'postgres' | 'mysql' | null;
  edits: Array<{ path: string; content: string }>;
  note: string | null;
  /** What its page answered when it ran: the status and the page's title. */
  page: { status: number; title: string | null } | null;
  /** The end of what it printed. */
  log: string;
  seconds: number | null;
  /** How many times this version has been run. */
  runs: number;
}
export interface RunRecord { key: string; team_id: number; repo: string; directory: string; branch: string; versions: RunVersion[] }

const file = (): string => join(ctx().dataDir, 'records.json');
function load(): RunRecord[] { try { return JSON.parse(readFileSync(file(), 'utf8')) as RunRecord[]; } catch { return []; } }
function save(all: RunRecord[]): void { writeFileSync(file(), JSON.stringify(all, null, 1)); }
const keyOf = (t: Pick<Trial, 'team_id' | 'repo' | 'directory'>): string => Buffer.from(`${t.team_id}\n${t.repo}\n${t.directory}`).toString('base64url');

export function recordsOf(teamId: number): RunRecord[] { return load().filter((r) => r.team_id === teamId); }
export function recordOf(t: Pick<Trial, 'team_id' | 'repo' | 'directory'>): RunRecord | null { return load().find((r) => r.key === keyOf(t)) ?? null; }
/** The entry for one version, or null. */
export function versionOf(t: Pick<Trial, 'team_id' | 'repo' | 'directory'>, version: string | null | undefined): RunVersion | null {
  return (version && recordOf(t)?.versions.find((v) => v.version === version)) || null;
}
/** The newest version on record that worked, or null. */
export function workingVersion(t: Pick<Trial, 'team_id' | 'repo' | 'directory'>): RunVersion | null {
  return [...(recordOf(t)?.versions ?? [])].sort((a, b) => b.at.localeCompare(a.at)).find((v) => v.worked) ?? null;
}

/** Changes the entry for a trial's version, making the record and the entry when they are not there yet. */
function change(t: Trial, with_: (v: RunVersion) => void): void {
  if (!t.version) return; // the version could not be read from the download: nothing can be recorded against it
  const all = load();
  let rec = all.find((r) => r.key === keyOf(t));
  if (!rec) { rec = { key: keyOf(t), team_id: t.team_id, repo: t.repo, directory: t.directory, branch: t.branch, versions: [] }; all.push(rec); }
  let v = rec.versions.find((x) => x.version === t.version);
  if (!v) { v = { version: t.version, at: new Date().toISOString(), outcome: t.state, worked: false, plan: null, start_with: null, database: false, edits: [], note: null, page: null, log: '', seconds: null, runs: 0 }; rec.versions.push(v); }
  with_(v);
  save(all);
}
/** Writes down how a run ended. A version that has worked is not marked as not working by a later failure of the same version: the failure is kept in its note. */
export function recordOutcome(t: Trial, plan: RunPlan | null, log: string, page: RunVersion['page'], seconds: number | null, counts: boolean): void {
  change(t, (v) => {
    const works = t.state === 'running' || t.state === 'ready';
    v.at = new Date().toISOString();
    if (counts) v.runs += 1;
    if (works || !v.worked) { v.outcome = t.state; v.plan = plan ?? v.plan; v.note = t.note; v.log = log.slice(-6000); v.seconds = seconds; if (page) v.page = page; }
    else v.note = `It worked before. On ${v.at.slice(0, 10)} the same version ended as "${t.state}": ${t.note ?? ''}`.slice(0, 1200);
    v.worked = v.worked || works;
  });
}
export const recordStartWith = (t: Trial, command: string): void => change(t, (v) => { v.start_with = command; });
export const recordDatabase = (t: Trial, kind: 'sqlite' | 'postgres' | 'mysql' | null): void => change(t, (v) => { v.database = kind !== null; v.database_kind = kind; });
export function recordEdit(t: Trial, path: string, content: string): void {
  change(t, (v) => { v.edits = [...v.edits.filter((e) => e.path !== path), { path, content }]; });
}
