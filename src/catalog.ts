// Two things taken from GitTube. The catalog: every repository that has been tried is remembered, with what it
// turned out to be and how the last try ended, so it can be tried again without finding its address. And videos:
// the YouTube videos a repository's own README points to, each checked with YouTube's oEmbed address (which needs
// no key, as GitTube's apps/server/src/videos/youtube.ts does) so only ones that exist and can be played are shown.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ctx } from './context.ts';
import type { Trial } from './types.ts';

export interface Video { id: string; title: string; author: string }
export interface CatalogEntry {
  key: string; team_id: number; repo: string; branch: string; directory: string; description: string | null; licence: string | null;
  stack: string | null; kind: string | null; why: string | null; last_state: string; last_note: string | null; times: number; tried_at: string; videos: Video[];
}

const file = (): string => join(ctx().dataDir, 'catalog.json');
function load(): CatalogEntry[] { try { return JSON.parse(readFileSync(file(), 'utf8')) as CatalogEntry[]; } catch { return []; } }
function save(all: CatalogEntry[]): void { writeFileSync(file(), JSON.stringify(all, null, 1)); }
const keyOf = (t: Pick<Trial, 'team_id' | 'repo' | 'directory'>): string => Buffer.from(`${t.team_id}\n${t.repo}\n${t.directory}`).toString('base64url');

/** Notes a trial in the catalog: made on its first try, brought up to date as the try goes on. */
export function remember(t: Trial, started = false): void {
  const all = load();
  const key = keyOf(t);
  let e = all.find((x) => x.key === key);
  if (!e) { e = { key, team_id: t.team_id, repo: t.repo, branch: t.branch, directory: t.directory, description: null, licence: null, stack: null, kind: null, why: null, last_state: t.state, last_note: null, times: 0, tried_at: new Date().toISOString(), videos: [] }; all.push(e); }
  if (started) { e.times += 1; e.tried_at = new Date().toISOString(); }
  Object.assign(e, { branch: t.branch, description: t.description ?? e.description, licence: t.licence ?? e.licence, stack: t.stack ?? e.stack, kind: t.kind ?? e.kind, why: t.why ?? e.why, last_state: t.state, last_note: t.note, videos: t.videos?.length ? t.videos : e.videos });
  save(all);
}
export function catalogOf(teamId: number): CatalogEntry[] { return load().filter((e) => e.team_id === teamId).sort((a, b) => b.tried_at.localeCompare(a.tried_at)); }
export function forget(teamId: number, key: string): void { save(load().filter((e) => !(e.team_id === teamId && e.key === key))); }

const VIDEO = /(?:youtube\.com\/(?:watch\?(?:[^\s"')>]*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/g;
/** The YouTube video ids a repository's own README files name, in the order they appear. */
export function videoIds(dir: string): string[] {
  const ids: string[] = [];
  const names = (() => { try { return readdirSync(dir).filter((n) => /^readme(\.[a-z-]+)?(\.md|\.rst|\.txt)?$/i.test(n)).slice(0, 4); } catch { return []; } })();
  for (const n of names) {
    const p = join(dir, n);
    if (!existsSync(p)) continue;
    for (const m of readFileSync(p, 'utf8').slice(0, 600_000).matchAll(VIDEO)) if (!ids.includes(m[1]!)) ids.push(m[1]!);
  }
  return ids.slice(0, 8);
}
/** The videos among them that exist and can be played, with their real titles, as YouTube's oEmbed answers. */
export async function findVideos(dir: string, oembed = 'https://www.youtube.com/oembed'): Promise<Video[]> {
  const found: Video[] = [];
  for (const id of videoIds(dir)) {
    try {
      const res = await fetch(`${oembed}?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const j = await res.json() as { title?: string; author_name?: string };
      if (j.title) found.push({ id, title: j.title, author: j.author_name ?? '' });
    } catch { /* YouTube could not be reached: no videos are shown */ }
  }
  return found;
}
