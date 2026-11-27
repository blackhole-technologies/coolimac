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
// ---------- videos about a repository, found by searching YouTube (after GitTube's youtube.ts and judge.ts)

export interface Subject { owner: string; name: string; description: string | null }
interface SearchVideo { id: string; title: string; channel: string; snippet: string; short: boolean }
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  'accept-language': 'en-US,en;q=0.9',
  // Skips the cookie-consent page YouTube shows some regions in place of the results.
  cookie: 'SOCS=CAI; CONSENT=YES+1',
};
const text = (o: unknown): string => {
  const t = o as { simpleText?: string; runs?: Array<{ text?: string }> } | undefined;
  return t?.simpleText ?? t?.runs?.map((r) => r.text ?? '').join('') ?? '';
};
/** The videos in a YouTube results page, from the data it starts with (`ytInitialData`), in its order. */
export function parseSearch(html: string): SearchVideo[] {
  const m = /var ytInitialData = (\{.*?\});<\/script>/s.exec(html);
  if (!m) return [];
  const out: SearchVideo[] = [];
  const walk = (o: unknown): void => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    const v = (o as Record<string, unknown>).videoRenderer as Record<string, unknown> | undefined;
    if (v && typeof v.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(v.videoId)) {
      const snippets = v.detailedMetadataSnippets as Array<{ snippetText?: unknown }> | undefined;
      out.push({ id: v.videoId, title: text(v.title), channel: text(v.ownerText ?? v.longBylineText), snippet: text(snippets?.[0]?.snippetText ?? v.descriptionSnippet), short: !!(v.navigationEndpoint as Record<string, unknown> | undefined)?.reelWatchEndpoint });
      return;
    }
    Object.values(o).forEach(walk);
  };
  try { walk(JSON.parse(m[1]!)); } catch { return []; }
  return out;
}
const letters = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const COMMON = new Set('the and for with your you that this from into are was its any all not can use using app apps open source based built tool tools new one more like make run runs web code free simple fast easy project'.split(' '));
const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !COMMON.has(w));
/** A name nobody would write by chance: a dot in it, or a word of five letters or more mixing case or digits. */
const madeUpName = (name: string): boolean => name.includes('.') || name.split(/[-_\s]+/).some((t) => t.length >= 5 && /[a-z][A-Z]|[A-Za-z]\d|\d[A-Za-z]/.test(t));
/**
 * Whether a search result is about a repository: its title or description names it as a word. A name of plain
 * words must also come with its owner, GitHub, its own channel or two words of its description, or a video about
 * paper clips would count for a repository called paperclip.
 */
export function aboutRepo(v: Pick<SearchVideo, 'title' | 'snippet' | 'channel'>, repo: Subject): boolean {
  const hay = `${v.title} ${v.snippet}`;
  const spaced = ` ${hay.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const name = repo.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (letters(repo.name).length < 3) return false;
  const named = spaced.includes(` ${name} `) || (name.includes(' ') && letters(hay).includes(letters(repo.name)));
  if (!named) return false;
  if (madeUpName(repo.name)) return true;
  const own = letters(repo.owner).length >= 4 && (letters(v.channel).includes(letters(repo.owner)) || letters(hay).includes(letters(repo.owner)));
  if (own || spaced.includes(' github ')) return true;
  const context = new Set(words(repo.description ?? '').slice(0, 12).filter((w) => w !== letters(repo.name)));
  return [...context].filter((w) => spaced.includes(` ${w} `) || spaced.includes(` ${w}s `)).length >= 2;
}
/** YouTube's results for a repository's name, kept only where the result is about it. Shorts are left out. */
export async function searchVideos(repo: Subject, results = 'https://www.youtube.com/results'): Promise<string[]> {
  try {
    const res = await fetch(`${results}?search_query=${encodeURIComponent(`${repo.name} ${repo.owner} github`)}&hl=en&gl=US`, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return [];
    return parseSearch(await res.text()).filter((v) => !v.short && aboutRepo(v, repo)).map((v) => v.id).slice(0, 6);
  } catch { return []; }
}

/** The videos among them that exist and can be played, with their real titles, as YouTube's oEmbed answers. */
export async function findVideos(dir: string, repo?: Subject, oembed = 'https://www.youtube.com/oembed'): Promise<Video[]> {
  const found: Video[] = [];
  const ids = videoIds(dir);
  if (repo) for (const id of await searchVideos(repo)) if (!ids.includes(id)) ids.push(id);
  for (const id of ids.slice(0, 10)) {
    try {
      const res = await fetch(`${oembed}?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const j = await res.json() as { title?: string; author_name?: string };
      if (j.title) found.push({ id, title: j.title, author: j.author_name ?? '' });
    } catch { /* YouTube could not be reached: no videos are shown */ }
  }
  return found;
}
