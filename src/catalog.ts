// Two things taken from GitTube. The catalog: every repository that has been tried is remembered, with what it
// turned out to be and how the last try ended, so it can be tried again without finding its address. And videos:
// the YouTube videos a repository's own README points to, each checked with YouTube's oEmbed address (which needs
// no key, as GitTube's apps/server/src/videos/youtube.ts does) so only ones that exist and can be played are shown.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { ctx } from './context.ts';
import type { Trial } from './types.ts';

/** `from` says how it was found: named in the README, found by search, or among the newest of the project's own channel. */
export interface Video { id: string; title: string; author: string; short?: boolean; from?: 'readme' | 'search' | 'channel' }
export interface CatalogEntry {
  key: string; team_id: number; repo: string; branch: string; directory: string; description: string | null; licence: string | null;
  stack: string | null; kind: string | null; why: string | null; last_state: string; last_note: string | null; times: number; tried_at: string; videos: Video[];
  /** The person's own notes on its videos, by video id (GitTube's video notes). */
  notes?: Record<string, string>;
}

// ---------- made for this Mac (the owner's rule of 2026-11-28: the product is for the Mac; what is made for another
// system is filtered out, and can be looked at later through a setting in the web app)

const MAC = /\b(mac|macos|mac os|osx|os x|macbook|apple silicon|homebrew|brew)\b/i;
const OTHER = /\b(windows|win ?1[01]|win32|win64|powershell|wsl2?|linux|ubuntu|debian|fedora|centos|arch linux|linux mint|raspberry pi|raspbian|android|termux|chromebook|proxmox|synology|unraid|truenas|steam deck)\b|\.exe\b/i;
/**
 * Whether a video is made for another system than the Mac: its title names Windows, Linux, Android or the like and
 * does not name the Mac. "No Linux needed" does not count as naming Linux.
 */
export function forOtherSystem(title: string): boolean {
  const said = title.replace(/\b(?:no|without|not)\b(?:\s+[\w.]+){0,3}/gi, ' ');
  return OTHER.test(said) && !MAC.test(title);
}
const settingsFile = (): string => join(ctx().dataDir, 'video-settings.json');
/** Whether this team has asked to see videos made for other systems too. Off unless switched on. */
export function showsOtherSystems(teamId: number): boolean {
  try { return (JSON.parse(readFileSync(settingsFile(), 'utf8')) as Record<string, boolean>)[String(teamId)] === true; } catch { return false; }
}
/** Whether this team has switched on asking Claude about found videos (it spends the owner's Claude usage). COOLIMAC_AI_JUDGE=1 switches it on for everyone. */
export function asksClaude(teamId: number): boolean {
  if (process.env.COOLIMAC_AI_JUDGE === '1') return true;
  try { return (JSON.parse(readFileSync(settingsFile(), 'utf8')) as Record<string, boolean>)[`${teamId}:judge`] === true; } catch { return false; }
}
export function setAsksClaude(teamId: number, on: boolean): void {
  let all: Record<string, boolean> = {};
  try { all = JSON.parse(readFileSync(settingsFile(), 'utf8')) as Record<string, boolean>; } catch { /* none yet */ }
  all[`${teamId}:judge`] = on;
  writeFileSync(settingsFile(), JSON.stringify(all));
}
export function setShowsOtherSystems(teamId: number, on: boolean): void {
  let all: Record<string, boolean> = {};
  try { all = JSON.parse(readFileSync(settingsFile(), 'utf8')) as Record<string, boolean>; } catch { /* none yet */ }
  all[String(teamId)] = on;
  writeFileSync(settingsFile(), JSON.stringify(all));
}
/** A list of videos as this team should see it: without the ones made for other systems, unless asked for. */
export function forThisMac<T extends { title: string }>(teamId: number, videos: T[]): T[] {
  return showsOtherSystems(teamId) ? videos : videos.filter((v) => !forOtherSystem(v.title));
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
export function catalogOf(teamId: number): CatalogEntry[] { return load().filter((e) => e.team_id === teamId).sort((a, b) => b.tried_at.localeCompare(a.tried_at)).map((e) => ({ ...e, videos: forThisMac(teamId, e.videos) })); }
/** Keeps (or, with empty text, drops) the person's note on one of a repository's videos. */
export function setNote(teamId: number, key: string, videoId: string, text: string): void {
  const all = load();
  const e = all.find((x) => x.team_id === teamId && x.key === key);
  if (!e || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;
  e.notes = { ...(e.notes ?? {}) };
  if (text.trim()) e.notes[videoId] = text.slice(0, 2000); else delete e.notes[videoId];
  save(all);
}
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
interface SearchVideo { id: string; title: string; channel: string; snippet: string; short: boolean; channelId: string | null }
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
      const owner = ((v.ownerText ?? v.longBylineText) as { runs?: Array<{ navigationEndpoint?: { browseEndpoint?: { browseId?: string } } }> } | undefined)?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId;
      out.push({ id: v.videoId, title: text(v.title), channel: text(v.ownerText ?? v.longBylineText), snippet: text(snippets?.[0]?.snippetText ?? v.descriptionSnippet), short: !!(v.navigationEndpoint as Record<string, unknown> | undefined)?.reelWatchEndpoint, channelId: owner && /^UC[A-Za-z0-9_-]{22}$/.test(owner) ? owner : null });
      return;
    }
    // A Short, as the results page lists them now (checked on the page itself on 2026-11-28).
    const short = (o as Record<string, unknown>).shortsLockupViewModel as { accessibilityText?: string; overlayMetadata?: { primaryText?: { content?: string } }; onTap?: { innertubeCommand?: { reelWatchEndpoint?: { videoId?: string } } } } | undefined;
    const shortId = short?.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId;
    if (short && typeof shortId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(shortId)) {
      out.push({ id: shortId, title: short.overlayMetadata?.primaryText?.content ?? (short.accessibilityText ?? '').replace(/,[^,]*- play Short$/, ''), channel: '', snippet: '', short: true, channelId: null });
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
/** Whether a channel is the project's own: its name holds the repository's owner, or its name when that is made up. */
export function officialChannel(channel: string, repo: Pick<Subject, 'owner' | 'name'>): boolean {
  const ch = letters(channel);
  return !!ch && [repo.owner, ...(madeUpName(repo.name) ? [repo.name] : [])].some((n) => letters(n).length >= 4 && ch.includes(letters(n)));
}
interface Found { id: string; short: boolean; from: 'search' | 'channel' }
/**
 * YouTube's results for a repository's name, kept only where the result is about it: videos, a few Shorts, and
 * (when one of the results comes from the project's own channel) that channel's newest uploads from its public feed.
 */
export async function searchVideos(repo: Subject, results = 'https://www.youtube.com/results', feeds = 'https://www.youtube.com/feeds/videos.xml'): Promise<Found[]> {
  try {
    const res = await fetch(`${results}?search_query=${encodeURIComponent(`${repo.name} ${repo.owner} github`)}&hl=en&gl=US`, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return [];
    const all = parseSearch(await res.text());
    // A Short carries only a title, so the repository's description words do not count towards it: its title must
    // name the repository together with its owner or GitHub, or the name must be one nobody writes by chance.
    const about = all.filter((v) => aboutRepo(v, v.short ? { ...repo, description: null } : repo));
    const found: Found[] = [...about.filter((v) => !v.short).slice(0, 6), ...about.filter((v) => v.short).slice(0, 3)].map((v) => ({ id: v.id, short: v.short, from: 'search' as const }));
    const own = all.find((v) => v.channelId && officialChannel(v.channel, repo))?.channelId;
    if (own) {
      const feed = await fetch(`${feeds}?channel_id=${own}`, { headers: HEADERS, signal: AbortSignal.timeout(15000) }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
      for (const m of [...feed.matchAll(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/g)].slice(0, 4)) if (!found.some((f) => f.id === m[1])) found.push({ id: m[1]!, short: false, from: 'channel' });
    }
    return found;
  } catch { return []; }
}

/**
 * The AI judge, as GitTube asks Claude Code (its claude-json.ts): which of the found videos are really about this
 * repository. It is off unless COOLIMAC_AI_JUDGE=1, because each use spends the owner's Claude usage. Videos the
 * README itself names are never asked about. If Claude cannot be asked, the list is kept as the rules left it.
 */
export async function aiJudge(repo: Subject, videos: Video[], claude = process.env.COOLIMAC_CLAUDE ?? 'claude'): Promise<Video[]> {
  const asked = videos.filter((v) => v.from !== 'readme');
  if (!asked.length) return videos;
  const schema = { type: 'object', properties: { about: { type: 'array', items: { type: 'string' }, description: 'The ids of the videos that are about this repository' } }, required: ['about'] };
  const prompt = `A GitHub repository: ${repo.owner}/${repo.name}. Its description: ${repo.description ?? '(none)'}.\n\nThese YouTube videos were found by searching for its name. Say which of them are about THIS repository or the software it holds, and not about something else that merely shares its name or subject. Answer only with their ids.\n\n${asked.map((v) => `${v.id} | ${v.title} | channel: ${v.author}${v.short ? ' | a Short' : ''}`).join('\n')}`;
  const folder = join(ctx().dataDir, 'judge');
  mkdirSync(folder, { recursive: true });
  try {
    const out = await new Promise<string>((done, fail) => {
      const child = spawn(claude, ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(schema), '--tools', '', '--setting-sources', 'user', '--no-session-persistence'], { cwd: folder, stdio: ['pipe', 'pipe', 'ignore'] });
      let text = '';
      const timer = setTimeout(() => { child.kill('SIGKILL'); fail(new Error('timeout')); }, 180000);
      child.stdout.on('data', (b: Buffer) => { text += b.toString(); });
      child.on('error', fail);
      child.on('exit', (code) => { clearTimeout(timer); if (code === 0) done(text); else fail(new Error(`claude ended with ${code}`)); });
      child.stdin.end(prompt);
    });
    const answer = JSON.parse(out) as { is_error?: boolean; structured_output?: { about?: unknown }; result?: unknown };
    const about = answer.structured_output?.about ?? (typeof answer.result === 'string' ? (JSON.parse(answer.result.slice(answer.result.indexOf('{'), answer.result.lastIndexOf('}') + 1)) as { about?: unknown }).about : undefined);
    if (answer.is_error || !Array.isArray(about)) return videos;
    return videos.filter((v) => v.from === 'readme' || about.includes(v.id));
  } catch { return videos; }
}

/** The videos among them that exist and can be played, with their real titles, as YouTube's oEmbed answers. */
export async function findVideos(dir: string, repo?: Subject, oembed = 'https://www.youtube.com/oembed', judge = process.env.COOLIMAC_AI_JUDGE === '1'): Promise<Video[]> {
  const found: Video[] = [];
  const wanted: Array<{ id: string; short: boolean; from: Video['from'] }> = videoIds(dir).map((id) => ({ id, short: false, from: 'readme' as const }));
  if (repo) for (const f of await searchVideos(repo)) if (!wanted.some((w) => w.id === f.id)) wanted.push(f);
  for (const { id, short, from } of wanted.slice(0, 16)) {
    try {
      const res = await fetch(`${oembed}?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const j = await res.json() as { title?: string; author_name?: string };
      if (j.title) found.push({ id, title: j.title, author: j.author_name ?? '', ...(short ? { short: true } : {}), from });
    } catch { /* YouTube could not be reached: no videos are shown */ }
  }
  return repo && judge ? aiJudge(repo, found) : found;
}

// ---------- the videos page: every video of every repository tried, and a few picked for today (GitTube's feeds
// and daily picks, by rule instead of by an AI judge)

export interface FeedVideo extends Video { repo: string; key: string }
const picksFile = (): string => join(ctx().dataDir, 'picks.json');
const dayKey = (d = new Date()): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** How many are picked for a day, how many of them one repository may give, and how long a pick is not repeated. */
export const PICKS = { videos: 10, shorts: 8, perRepo: 3, avoidDays: 30 };

/** Every video of every repository in the catalog, newest-tried repository first. */
export function feedOf(teamId: number): FeedVideo[] {
  return catalogOf(teamId).flatMap((e) => e.videos.map((v) => ({ ...v, repo: e.repo, key: e.key })));
}
/**
 * Today's picks, chosen once per day and then kept for that day: up to ten videos and eight Shorts, at most three
 * from one repository, leaving out what was picked in the last thirty days unless nothing else is left.
 */
export function picksOf(teamId: number, day = dayKey()): FeedVideo[] {
  let kept: Record<string, Record<string, string[]>> = {};
  try { kept = JSON.parse(readFileSync(picksFile(), 'utf8')) as typeof kept; } catch { /* none yet */ }
  const mine = (kept[String(teamId)] ??= {});
  const feed = feedOf(teamId);
  if (!mine[day]) {
    const cutoff = dayKey(new Date(Date.now() - PICKS.avoidDays * 86400000));
    const recent = new Set(Object.entries(mine).filter(([d]) => d >= cutoff && d < day).flatMap(([, ids]) => ids));
    const choose = (pool: FeedVideo[], count: number): string[] => {
      const out: string[] = []; const perRepo = new Map<string, number>();
      // Repositories take turns, so one with many videos does not fill the day.
      for (const fresh of [true, false]) for (let round = 0; round < PICKS.perRepo && out.length < count; round++) for (const repo of [...new Set(pool.map((v) => v.repo))]) {
        if (out.length >= count || (perRepo.get(repo) ?? 0) >= PICKS.perRepo) continue;
        const next = pool.find((v) => v.repo === repo && !out.includes(v.id) && (fresh ? !recent.has(v.id) : true));
        if (next) { out.push(next.id); perRepo.set(repo, (perRepo.get(repo) ?? 0) + 1); }
      }
      return out;
    };
    mine[day] = [...choose(feed.filter((v) => !v.short), PICKS.videos), ...choose(feed.filter((v) => v.short), PICKS.shorts)];
    if (mine[day]!.length) writeFileSync(picksFile(), JSON.stringify(kept, null, 1));
  }
  return (mine[day] ?? []).map((id) => feed.find((v) => v.id === id)).filter((v): v is FeedVideo => v !== undefined);
}
