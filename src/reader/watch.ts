// The code reader's last layer: once a program runs, where it really connects is compared with where the reading
// of its code said it would. ("Knowing what it does and what it should be doing", the owner, 28 November 2026.)
//
// The proxy (egress.ts) already sees every name a sealed program asks for, because the seal leaves it no other
// way out. This file decides which names are expected: the ones the reading found, and the ones every install
// uses to fetch packages. A name that is not expected is reported on the trial; a person who asks for it can have
// such names held back instead (the proxy then refuses them), which never widens what the program may do.
import { egressSeen, expect } from '../egress.ts';

/** Where package tools fetch from. Asking these is what installing is. A leading `*.` means any name under it. */
const FETCHING = [
  'registry.npmjs.org', 'registry.yarnpkg.com', 'registry.npmmirror.com', 'npm.pkg.github.com', 'nodejs.org', 'bun.sh', 'jsr.io', 'npm.jsr.io', 'deno.land',
  'pypi.org', 'files.pythonhosted.org', 'astral.sh', '*.astral.sh', 'python-build-standalone.astral.sh',
  'proxy.golang.org', 'sum.golang.org', 'go.dev', 'dl.google.com', 'golang.org', 'gopkg.in', 'storage.googleapis.com',
  'crates.io', 'static.crates.io', 'index.crates.io', 'static.rust-lang.org',
  'github.com', 'api.github.com', 'codeload.github.com', '*.githubusercontent.com', 'release-assets.githubusercontent.com', 'gitlab.com',
];

const under = (host: string, pattern: string): boolean => (pattern.startsWith('*.') ? host === pattern.slice(2) || host.endsWith(pattern.slice(1)) : host === pattern);

/** Whether a name is expected, given the names the reading of the code gave. */
export function expected(host: string, read: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (FETCHING.some((p) => under(h, p))) return true;
  // A name the reading gave covers the names under it too: api.example.org is expected when example.org was read.
  return read.some((r) => { const p = r.toLowerCase(); return under(h, p) || h.endsWith(`.${p.replace(/^\*\./, '')}`); });
}

/** Gives a trial's door the names its reading expects. `hold` asks the proxy to refuse the others while it runs. */
export function watch(key: string, read: string[], hold: boolean): void {
  expect(key, (host) => expected(host, read), hold);
}

export interface Seen {
  /** Names it asked for while running that the reading did not expect: how often, whether any was reached, whether it was held back. */
  unexpected: Array<{ host: string; times: number; held: boolean; reached: boolean }>;
  /** Every name it reached, for the record. */
  reached: string[];
  /** Names the proxy refused for being private or not public (the seal's own rule), which is itself worth knowing. */
  refused: string[];
}
/** One name a program asked its door for (egress.ts: EgressEntry, or the Mac app's own record of the same). */
export interface Asked { host: string; ok: boolean; reason?: string | null; phase?: 'install' | 'run' }

/**
 * What a door has seen, set against what was expected. Only names asked for while the program was running count
 * as unexpected: while it is being installed, packages fetch what packages fetch, and install-time code has its
 * own reading. A name that was asked for and could not be reached counts too: that the program tried is the fact.
 */
export function judge(entries: Asked[], read: string[]): Seen {
  const unexpected = new Map<string, { times: number; held: boolean; reached: boolean }>();
  const reached = new Set<string>(); const refused = new Set<string>();
  for (const e of entries) {
    const held = !e.ok && (e.reason ?? '').startsWith('held');
    if (e.ok) reached.add(e.host);
    else if (!held) refused.add(e.host);
    if (e.phase === 'run' && !expected(e.host, read)) {
      const u = unexpected.get(e.host) ?? { times: 0, held: false, reached: false };
      u.times++; u.held = u.held || held; u.reached = u.reached || e.ok;
      unexpected.set(e.host, u);
    }
  }
  return { unexpected: [...unexpected].map(([host, u]) => ({ host, ...u })).sort((a, b) => b.times - a.times), reached: [...reached].sort(), refused: [...refused].sort() };
}
/** What a trial's door (egress.ts) has seen, judged. */
export function seen(key: string, read: string[]): Seen { return judge(egressSeen(key), read); }

/** What was seen, as one plain sentence for the trial, or null when there is nothing to say. */
export function seenLine(s: Seen): string | null {
  if (!s.unexpected.length) return null;
  const names = s.unexpected.slice(0, 5).map((u) => u.host).join(', ');
  const more = s.unexpected.length > 5 ? `, and ${s.unexpected.length - 5} more` : '';
  if (s.unexpected.some((u) => u.reached)) return `While running it reached ${names}${more}, which the reading of its code did not expect.`;
  return s.unexpected.every((u) => u.held)
    ? `It tried to reach ${names}${more}, which the reading of its code did not expect. That was held back.`
    : `While running it tried to reach ${names}${more}, which the reading of its code did not expect; it did not get through.`;
}
