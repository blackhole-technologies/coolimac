// What a person is shown of the reading of a repository's code (src/reader/) and of the attempts made to get it
// running (src/repair.ts): one line that says how the reading went, opening to the whole card in plain words.
// Everything shown here came from a stranger's repository or from an AI's answer about it, so every piece of it
// goes through `esc` before it is put in the page.
import { esc } from './lib.ts';

interface Reading {
  level: 'ok' | 'warn' | 'stop'; covers: 'own' | 'installed'; says: string | null; does: string | null; matches: boolean | null;
  reasons: string[]; hosts: string[]; ai: 'read' | 'off' | 'failed'; seconds: number; problems: string[];
  own: { files: number; lines: number; given_to_ai: number; left_out: number; marks: string[]; install_scripts: string[] };
  packages: { total: number; lines: number; remembered: number; read_now: number; read_by_ai: number; waiting_for_ai: number; compiled: number; with_install_scripts: number; flagged: Array<{ name: string; version: string | null; level: string; why: string }> };
  seen?: { unexpected: Array<{ host: string; times: number; held: boolean; reached?: boolean }>; reached: string[]; refused: string[] };
}
interface Attempt { n: number; install: string | null; start: string | null; ended: string; cause: string | null; change: string | null }

const many = (n: number): string => n.toLocaleString('en');
const WORD: Record<Reading['level'], [string, string]> = { ok: ['ok', 'Read before running: nothing stood in the way'], warn: ['warn', 'Read before running: a warning'], stop: ['err', 'Read before running: stopped'] };

/** The reading and the attempts of one trial, for its row. '' when there is neither. */
export function readingHtml(t: { reading?: Reading | null; attempts?: Attempt[] | null; read_ok?: boolean; setup?: { line?: string; held?: boolean } | null }): string {
  const r = t.reading; const tries = t.attempts ?? [];
  if (!r && !tries.length) return '';
  let out = '';
  // Its isolated space, as built for its setup (src/setup.ts).
  if (t.setup?.line) out += `<div class="dim" style="margin-top:4px;max-width:420px;white-space:normal">${esc(t.setup.held === false ? t.setup.line.replace(' Any other name is held back and you are asked.', ' Other names are only watched: holding them back is turned off.') : t.setup.line)}</div>`;
  if (r) {
    const [cls, said] = WORD[r.level] ?? WORD.warn;
    const word = r.level === 'stop' && t.read_ok ? `${said}; you said to run it anyway` : said;
    const unexpected = r.seen?.unexpected ?? [];
    const lines: string[] = [];
    if (r.says) lines.push(`<div><span class="dim">What it says it is:</span> ${esc(r.says)}</div>`);
    if (r.does) lines.push(`<div><span class="dim">What its code does:</span> ${esc(r.does)}</div>`);
    if (r.matches === false) lines.push('<div class="warn">Those two do not agree.</div>');
    if (r.reasons.length) lines.push(`<ul style="margin:4px 0 4px 18px;padding:0">${r.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`);
    if (unexpected.length) lines.push(`<div class="warn">While running it ${unexpected.some((u) => u.reached) ? 'reached' : 'tried to reach'} ${unexpected.slice(0, 8).map((u) => `<span class="mono">${esc(u.host)}</span>`).join(', ')}${unexpected.length > 8 ? `, and ${unexpected.length - 8} more` : ''}, which the reading did not expect.${unexpected.some((u) => u.held) ? ' That was held back.' : ''}</div>`);
    else if (r.seen?.reached.length) lines.push(`<div class="dim">While running it has reached only names the reading expected (${r.seen.reached.length}).</div>`);
    if (r.seen?.refused.length) lines.push(`<div class="dim">Refused by the seal's proxy for not being public addresses: ${r.seen.refused.slice(0, 6).map((h) => `<span class="mono">${esc(h)}</span>`).join(', ')}.</div>`);
    const read = [`${many(r.own.files)} of its own files (${many(r.own.lines)} lines)`];
    if (r.covers === 'installed') read.push(`${many(r.packages.total)} package${r.packages.total === 1 ? '' : 's'} (${many(r.packages.lines)} lines): ${many(r.packages.remembered)} remembered unchanged, ${many(r.packages.read_now)} read now, ${many(r.packages.read_by_ai)} read by an AI${r.packages.compiled ? `, ${many(r.packages.compiled)} holding compiled programs that cannot be read line by line` : ''}`);
    lines.push(`<div class="dim">Read in ${esc(r.seconds)} seconds: ${read.join('; ')}. ${r.ai === 'read' ? `An AI read ${many(r.own.given_to_ai)} of its own files${r.own.left_out ? ` (${many(r.own.left_out)} did not fit and were read by the rules only)` : ''} and every package that was marked.` : r.ai === 'off' ? 'The AI reading is off: ordinary rules read all of it.' : 'The AI could not be asked: ordinary rules read all of it.'}</div>`);
    if (r.own.install_scripts.length) lines.push(`<div class="dim">Runs when installed: ${r.own.install_scripts.map((s) => `<span class="mono">${esc(s)}</span>`).join(' · ')}</div>`);
    if (r.own.marks.length) lines.push(`<div class="dim">Its own code ${esc(r.own.marks.join('; '))}.</div>`);
    if (r.hosts.length) lines.push(`<div class="dim">Names it is expected to reach: ${r.hosts.slice(0, 14).map((h) => `<span class="mono">${esc(h)}</span>`).join(', ')}${r.hosts.length > 14 ? `, and ${r.hosts.length - 14} more` : ''}.</div>`);
    if (r.problems.length) lines.push(`<div class="dim">Could not be read: ${esc(r.problems.slice(0, 3).join(' '))}</div>`);
    out += `<details style="margin-top:4px;max-width:420px;white-space:normal"><summary style="cursor:pointer"><span class="badge ${cls}"><i></i>${word}${unexpected.length ? ' · reached names it was not expected to' : ''}</span></summary><div class="stack" style="gap:4px;margin-top:4px;font-size:12.5px">${lines.join('')}</div></details>`;
  }
  if (tries.length) {
    // A person is shown how it was started each time; how it was installed is shown only where that changed.
    const item = (a: Attempt, i: number): string => {
      const installChanged = i > 0 && a.install !== tries[i - 1]!.install;
      return `<li><div>Started with <span class="mono">${esc(a.start ?? '(nothing)')}</span>${installChanged ? `, installed with <span class="mono">${esc(a.install ?? '(nothing)')}</span>` : ''}</div><div>${esc(a.ended)}</div>${a.cause ? `<div class="dim">${esc(a.cause)}</div>` : ''}${a.change ? `<div class="dim">Next: ${esc(a.change)}</div>` : ''}</li>`;
    };
    out += `<details style="margin-top:4px;max-width:420px;white-space:normal"><summary style="cursor:pointer"><span class="badge ${tries[tries.length - 1]!.ended === 'It worked.' ? 'ok' : 'warn'}"><i></i>${tries.length} way${tries.length === 1 ? '' : 's'} of running it tried</span></summary><ol style="margin:4px 0 0 18px;padding:0;font-size:12.5px">${tries.map(item).join('')}</ol></details>`;
  }
  return out;
}

/** The button a trial that wants an AI key is given: it can use the person's Claude instead. */
export const claudeButton = (t: { uuid: string; wants_claude?: boolean; claude?: boolean; state: string }): string =>
  t.wants_claude && !t.claude && t.state !== 'building' ? `<button class="btn small primary" data-claude="${esc(t.uuid)}">Let it use your Claude</button>` : t.claude ? '<span class="badge ok"><i></i>Uses your Claude</span>' : '';

/** The button a trial refused names its setup did not name is given: allow them and run it again. */
export const namesButton = (t: { uuid: string; wants_names?: string[]; state: string }): string =>
  t.wants_names?.length && t.state !== 'building' ? `<button class="btn small primary" data-allow-names="${esc(t.uuid)}" data-names="${esc(t.wants_names.join(', '))}">Allow ${t.wants_names.length === 1 ? 'this name' : 'these names'}</button>` : '';

/** The button a held trial is given. */
export const goOnButton = (t: { state: string; uuid: string }): string => (t.state === 'held' ? `<button class="btn small danger" data-go-on="${esc(t.uuid)}">Run it anyway</button>` : '');

/** The two switches of the reading, for the Try page. */
export function readingSettingsHtml(s: { ai: boolean; claude: boolean; hold: boolean; remembered: number }): string {
  return `<div class="stack" style="gap:6px"><label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" data-reader-ai ${s.ai ? 'checked' : ''} ${s.claude ? '' : 'disabled'}> <span>An AI reads the code before it runs, and works out another way when a repository does not start. Each reading spends your Claude usage; what has been read once is remembered and not read again. ${s.claude ? '' : '<span class="warn">Claude was not found on this Mac, so only the rules read.</span>'}</span></label><label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" data-reader-hold ${s.hold ? 'checked' : ''}> <span>Build each repository's space for its setup. While it installs and while it runs, it reaches only the package sites its kind of project uses and the names its code was read to contact; any other name is held back and you are asked. Off, such names are let through and shown on the repository's row.</span></label><div class="dim">${s.remembered.toLocaleString('en')} package${s.remembered === 1 ? '' : 's'} and repositor${s.remembered === 1 ? 'y' : 'ies'} read so far ${s.remembered === 1 ? 'is' : 'are'} remembered by their exact bytes.</div></div>`;
}
