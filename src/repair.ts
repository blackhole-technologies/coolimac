// Self-repair: when a repository does not install or start, the reason is named from what it printed, and where the
// reason is one that a different way of running it could cure, another way is worked out and tried.
//
// The owner, 28 November 2026: "If the upload worked it worked, if it didn't, reads its own logs, and corrects itself."
//
// How it is kept safe and honest:
// - Whether a run worked is decided by code, not by opinion: its page answers, or its install ends cleanly (tryrepo.ts).
// - The cause is named by code first, from a fixed list (`CAUSES`). A cause that no change of command can cure
//   (it needs a key nobody gave it, it is made for another system, the seal refused it) is said plainly and nothing
//   is retried: the seal is never loosened and a key is never made up.
// - Only for the rest is an AI asked, with the end of the log, for one changed way of installing and starting. What
//   the program printed is a stranger's text: the AI is given nothing to act with (reader/ai.ts), and its answer is
//   checked here, word by word, against what a command may contain (`check`) before it is used.
// - Every attempt runs inside the same seal as the first, at most three in all, and each is written down.
// - A way that works is kept by the run record (records.ts) for that version, so the next try is instant.
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_NOTE, str, type Ask } from './reader/ai.ts';

export const MAX_ATTEMPTS = 3;

export interface Cause {
  id: string;
  /** The reason in plain words. */
  plain: string;
  /** Whether running it another way could cure it. */
  curable: boolean;
}

interface Rule { id: string; re: RegExp; curable: boolean; plain: (m: RegExpExecArray) => string }
/** The fixed list of causes, most telling first. The first rule whose pattern is found in what was printed names the cause. */
const CAUSES: Rule[] = [
  { id: 'over-limit', curable: false, re: /Coolimac stopped it: ([^\n]+)/,
    plain: (m) => `Coolimac stopped it: ${m[1]} That limit keeps one repository from taking over this Mac.` },
  { id: 'other-system', curable: false, re: /EBADPLATFORM|npm (?:error|ERR!) notsup|Unsupported platform|is not supported on (?:darwin|macos)|only supports? (?:linux|windows)/i,
    plain: () => 'One of the packages it needs is made for another system than the Mac (the package itself says so), so it cannot be installed here.' },
  { id: 'port-taken', curable: false, re: /EADDRINUSE|address already in use/i,
    plain: () => 'It insists on a port of its own, and something else on this Mac is already using that port (often another copy of the same repository). Stop the other one and try again.' },
  { id: 'seal-refused', curable: false, re: /(?:EPERM|EACCES)[^\n]{0,120}(?:\/Users\/|\/Volumes\/|\/private\/|\/Library\/)|Operation not permitted[^\n]{0,160}(?:\/Users\/|\/Volumes\/|\/Library\/)|sandbox-exec: |deny\(1\) /,
    plain: () => 'It tried to reach something outside its own folder and the seal refused it. That is the seal doing its work; it is not loosened.' },
  { id: 'needs-key', curable: false, re: /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*(?:_KEY|_TOKEN|_SECRET|_PASSWORD|_API_KEY|_DSN|DATABASE_URL))\b[^\n]{0,60}(?:is (?:not set|required|missing|undefined)|must be (?:set|provided|defined)|not (?:found|set|provided|defined)|environment variable)|(?:Missing|Required|No) (?:environment variable|env(?:ironment)? var|API key|api key|credentials?)[^\n]{0,40}?\b([A-Z][A-Z0-9_]{3,})?|KeyError: '([A-Z][A-Z0-9_]{3,})'/,
    plain: (m) => `It needs a setting or key of your own${m[1] || m[2] || m[3] ? ` (${m[1] || m[2] || m[3]})` : ''} that nobody has given it. Coolimac never makes one up.` },
  { id: 'needs-service', curable: false, re: /ECONNREFUSED[^\n]{0,40}:(5432|3306|6379|27017|9200|5672|11434)\b|(?:could not connect to server|Connection refused)[^\n]{0,120}(postgres|redis|mysql|mongo|rabbit|elastic)|MongoNetworkError|MongoServerSelectionError|Redis connection[^\n]{0,40}(?:failed|refused)|PrismaClientInitializationError|P1001/i,
    plain: (m) => `It needs a database or another service running beside it${m[1] ? ` (it looked for one on port ${m[1]})` : m[2] ? ` (${m[2]})` : ''}, and none is there. A SQLite database can be given to it with its Database button; other servers are not on this Mac.` },
  { id: 'rust-version', curable: false, re: /could not create temp file [^\n]*rustup|toolchain '([^']+)' is not installed/i,
    plain: (m) => `It asks for a version of Rust this Mac does not have${m[1] ? ` (${m[1].replace(/-(?:aarch64|x86_64).*$/, '')})` : ''}. Coolimac does not install Rust versions; you can, with: rustup toolchain install ${m[1]?.replace(/-(?:aarch64|x86_64).*$/, '') ?? '<the version it names>'}` },
  { id: 'out-of-memory', curable: false, re: /JavaScript heap out of memory|MemoryError\b|Cannot allocate memory|ENOMEM/,
    plain: () => 'It ran out of memory while installing or starting.' },
  { id: 'proxy-refused', curable: true, re: /Refused: (?:port \d+ is not a web port|not a public|resolves to a private|name does not resolve|held)|tunneling socket could not be established|Received HTTP code 403 from proxy|ProxyError|proxy[^\n]{0,30}\b403\b/i,
    plain: () => 'Something it tried to fetch was refused by Coolimac\'s proxy, which passes only public web addresses.' },
  { id: 'old-native-part', curable: true, re: /node-gyp|gyp ERR!|error: command '[^']*(?:clang|gcc|cc)[^']*' failed|fatal error: '?[\w/.+-]+\.h'? (?:file )?not found|ld: (?:library|framework) not found|make: \*\*\* \[[^\]]*\] Error/,
    plain: () => 'A part of it written in C or C++ did not build on this Mac. This is often an old package that does not fit the newer tools here.' },
  { id: 'needs-other-node', curable: true, re: /engine "?node"? is incompatible|Unsupported engine|requires? (?:a )?Node(?:\.js)?(?: version)? ?(?:v|>=|\^|~)?\s*(\d+)|The engine "node" is incompatible|ERR_OSSL_EVP_UNSUPPORTED|digital envelope routines::unsupported/i,
    plain: (m) => `It was written for another version of Node${m[1] ? ` (it names ${m[1]})` : ''} than the one on this Mac.` },
  { id: 'needs-other-python', curable: true, re: /requires-python|Requires-Python|python_requires|No matching distribution found for|Could not find a version that satisfies|ResolutionImpossible|No solution found when resolving/,
    plain: () => 'Its Python packages could not be matched to the Python it was given: it was written for another version, or two of its packages disagree.' },
  { id: 'versions-disagree', curable: true, re: /\bERESOLVE\b|Could not resolve dependency|unable to resolve dependency tree|peer dep(?:endency)? (?:missing|conflict)|Conflicting peer dependency|ERR_PNPM_PEER_DEP_ISSUES|ERR_PNPM_OUTDATED_LOCKFILE|lockfile[^\n]{0,60}(?:out of date|not up to date|needs to be updated)|frozen-lockfile/i,
    plain: () => 'The packages it asks for do not agree with each other on versions, or do not match the list it ships.' },
  { id: 'missing-script', curable: true, re: /Missing script:? "?([\w:.-]+)"?|Command "([\w:.-]+)" not found|error: script "([\w:.-]+)" not found|ERR_PNPM_NO_SCRIPT/,
    plain: (m) => `It has no "${m[1] || m[2] || m[3] || 'that'}" script, which is what was tried to start it.` },
  { id: 'missing-command', curable: true, re: /(?:^|\n)(?:\/bin\/)?(?:sh|zsh|bash): (?:line \d+: )?([\w@./-]+): (?:command )?not found|command not found: ([\w@./-]+)|spawn ([\w@./-]+) ENOENT|exec: "([\w@./-]+)": executable file not found/,
    plain: (m) => `It called a program that is not there (${m[1] || m[2] || m[3] || m[4]}).` },
  { id: 'missing-package', curable: true, re: /Cannot find (?:module|package) '([^'/][^']*)'|ModuleNotFoundError: No module named '([^']+)'|ImportError: cannot import name|Failed to resolve import "([^"]+)"|could not import ([\w./-]+)/,
    plain: (m) => `It could not find a package it uses${m[1] || m[2] || m[3] || m[4] ? ` (${m[1] || m[2] || m[3] || m[4]})` : ''}: it was not installed, or was installed somewhere it does not look.` },
  { id: 'type-check', curable: true, re: /error TS\d{3,5}:|vue-tsc|Type error:|Found \d+ errors? in \d+ files?/,
    plain: () => 'Its build stopped at a check of its own code (a type-check) that newer tools fail.' },
  { id: 'nothing-to-run', curable: true, re: /can't open file '[^']+'|No such file or directory[^\n]{0,80}\.(?:py|js|mjs|ts)\b|Cannot find module '\/[^']+'|no Go files in|could not find `Cargo\.toml`|no such file or directory, open '[^']*package\.json'|no required module provides package/,
    plain: () => 'The file or folder it was started from is not where it was looked for.' },
  { id: 'needs-argument', curable: true, re: /(?:^|\n)\s*(?:Usage|usage|USAGE):|required (?:argument|flag|option)|missing required|the following arguments are required|config(?:uration)? file[^\n]{0,60}(?:not found|does not exist|no such file)|no configuration file|(?:reading|loading|parsing|open)[^\n]{0,80}\.(?:ya?ml|toml|json|ini|conf|cfg)\b[^\n]{0,80}(?:no such file|not found|does not exist)/,
    plain: () => 'It wants to be started with something more: an argument, or a settings file.' },
  { id: 'its-own-fault', curable: true, re: /SyntaxError\b|ReferenceError\b|TypeError\b|Traceback \(most recent call last\)|panic: |error\[E\d{4}\]|undefined: \w+/,
    plain: () => 'Its own code stopped with an error.' },
];

/** Names the cause of a failure from the end of what was printed. `timedOut` is a cause of its own. */
export function nameCause(log: string, timedOut = false): Cause {
  const tail = log.slice(-16_000);
  for (const r of CAUSES) {
    const m = r.re.exec(tail);
    if (m) return { id: r.id, plain: r.plain(m), curable: r.curable };
  }
  if (timedOut) return { id: 'took-too-long', plain: 'It did not finish installing or open a page in the time allowed.', curable: true };
  return { id: 'unknown', plain: 'It stopped for a reason that is not one of the usual ones.', curable: true };
}

// ---------- what a changed way of running may contain

export interface Way { install: string | null; start: string | null; kind: 'page' | 'server' | 'tool' | 'tab' }
export interface Proposal { giveUp: boolean; reason: string; install: string | null; start: string | null; kind: Way['kind'] | null }

/** The programs a changed command may call. Anything else is refused. */
const MAY_CALL = new Set(['npm', 'npx', 'pnpm', 'pnpx', 'yarn', 'bun', 'bunx', 'node', 'corepack', 'deno', 'tsx', 'python', 'python3', 'pip', 'pip3', 'uv', 'uvx', 'go', 'cargo', 'rustc', 'make', 'cd', 'export', 'echo', 'true', 'mkdir', 'cp', 'touch', 'test']);
const SECRET_NAME = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|DSN|AUTH)/i;

/**
 * Checks one command an AI proposed. It runs inside the seal whatever it holds, so this is not what protects the
 * Mac; it is what keeps the answer to what was asked for: a way of installing or starting this project with the
 * usual tools, and nothing else. Gives null when it is acceptable, or why not.
 */
export function check(command: string): string | null {
  if (command.length > 600) return 'it is too long';
  if (/[\n\r\u0000`]/.test(command)) return 'it is more than one line';
  if (/\$\(|<\(|>\(/.test(command)) return 'it runs a command inside a command';
  if (/(^|[^|])\|([^|]|$)/.test(command)) return 'it pipes one program into another';
  if (/[<>]/.test(command.replace(/2>&1/g, ''))) return 'it redirects to a file';
  if (/(^|[\s"'=:])~/.test(command) || /(^|[\s"'=:])\/(?!dev\/null\b)/.test(command.replace(/https?:\/\/\S+/g, ''))) return 'it names a place outside the project';
  if (/(^|[\s"'=/])\.\.(\/|\s|$)/.test(command)) return 'it steps out of the project folder';
  if (/\$(?!PORT\b|HOST\b|\{PORT\}|\{HOST\})/.test(command)) return 'it uses a setting other than $PORT and $HOST';
  // Steps may be grouped in brackets, as the app's own install commands are: the brackets group, they run nothing.
  for (const part of command.split(/&&|\|\||;/)) {
    const words = part.replace(/[()]/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return 'it has an empty step';
    // Settings given just for this step: NAME=value before the program.
    let i = 0;
    while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!)) {
      const [name, ...rest] = words[i]!.split('=');
      if (SECRET_NAME.test(name!)) return `it sets ${name}, which looks like a key; a key is never made up`;
      if (!/^["']?[\w./:@,+-]*["']?$/.test(rest.join('=').replace(/\$(?:PORT|HOST)\b|\$\{(?:PORT|HOST)\}/g, 'x'))) return `it gives ${name} a value that is not plain`;
      i++;
    }
    const program = words[i];
    if (!program) continue; // only settings: allowed after `export`, and harmless alone
    if (program === 'export') {
      const name = (words[i + 1] ?? '').split('=')[0]!;
      if (SECRET_NAME.test(name)) return `it sets ${name}, which looks like a key; a key is never made up`;
      continue;
    }
    const local = /^(?:\.\/)?(?:\.venv\/bin|venv\/bin|node_modules\/\.bin|bin|scripts)\/[\w.@+-]+$/.test(program) || /^\.\/[\w.@+-]+$/.test(program);
    if (!local && !MAY_CALL.has(program)) return `it calls ${program.slice(0, 40)}, which is not one of the tools a project is installed or started with`;
  }
  return null;
}

/** Turns an AI's answer into a proposal, or says why it cannot be used. `tried` are the ways already tried. */
export function accept(answer: unknown, now: Way, tried: Way[]): { proposal: Proposal } | { refused: string; command?: string } {
  if (!answer || typeof answer !== 'object') return { refused: 'no answer came back in the form asked for' };
  const a = answer as Record<string, unknown>;
  const reason = str(a.reason, 500);
  if (a.give_up === true) return { proposal: { giveUp: true, reason: reason || 'It could not see another way to run it.', install: null, start: null, kind: null } };
  const install = typeof a.install === 'string' && a.install.trim() ? a.install.trim() : null;
  const start = typeof a.start === 'string' && a.start.trim() ? a.start.trim() : null;
  const kind = a.kind === 'server' || a.kind === 'tool' || a.kind === 'page' ? a.kind : null;
  if (!install && !start && !kind) return { refused: 'it proposed no change' };
  for (const [what, cmd] of [['install', install], ['start', start]] as const) {
    // A command kept as it already was is the app's own (pnpm in place of npm, for one), not the AI's: it is not judged again.
    // (Found on 28 November: the AI kept the app's install command and the check refused it, so no repair could go on.)
    const kept = cmd !== null && (cmd === now.install || cmd === now.start);
    const wrong = cmd && !kept ? check(cmd) : null;
    if (wrong) return { refused: `its ${what} command was refused: ${wrong}`, command: cmd!.slice(0, 200) };
  }
  const next: Way = { install: install ?? now.install, start: start ?? now.start, kind: kind ?? now.kind };
  if ([now, ...tried].some((w) => w.install === next.install && w.start === next.start && w.kind === next.kind)) return { refused: 'it proposed a way that was already tried' };
  return { proposal: { giveUp: false, reason: reason || 'Another way of running it.', install, start, kind } };
}

// ---------- what the AI is told about the project

/** Reads the start of a file without following a link; '' when it is not a plain file. */
function head(file: string, bytes: number): string {
  let fd: number;
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return ''; }
  try {
    if (!fstatSync(fd).isFile()) return '';
    const buf = Buffer.allocUnsafe(bytes);
    return buf.subarray(0, readSync(fd, buf, 0, bytes, 0)).toString('utf8');
  } catch { return ''; } finally { closeSync(fd); }
}

/**
 * The names of a project's files (everything at the top, then a folder down, then two), the settings files it ships
 * anywhere in its first three folders (a program that asks for a settings file often ships an example), and the
 * start of the files that say how it is run. Links are named, never followed.
 */
export function projectFacts(project: string): { files: string[]; settings: string[]; manifests: Array<{ name: string; text: string }> } {
  const skip = new Set(['node_modules', '.git', '.venv', 'venv', 'target', '__pycache__', '.next', 'dist', 'build']);
  const levels: string[][] = [[], [], []];
  const settings: string[] = [];
  const walk = (dir: string, prefix: string, depth: number): void => {
    let names: string[];
    try { names = readdirSync(dir).sort(); } catch { return; }
    for (const name of names) {
      let st; try { st = lstatSync(join(dir, name)); } catch { continue; }
      if (st.isDirectory()) { levels[depth]!.push(`${prefix}${name}/`); if (depth < 2 && !skip.has(name) && !name.startsWith('.')) walk(join(dir, name), `${prefix}${name}/`, depth + 1); }
      else if (st.isFile()) {
        levels[depth]!.push(`${prefix}${name}`);
        if (settings.length < 40 && /\.(?:ya?ml|toml|ini|conf|cfg|env)$|(?:^|[.-])(?:example|sample|default)s?\b|^\.env\./i.test(name) && !/^(?:package(?:-lock)?|tsconfig[\w.-]*|pnpm-lock|pnpm-workspace|docker-compose[\w.-]*|compose|\.goreleaser|\.golangci|dependabot|renovate)\./i.test(name) && !prefix.startsWith('.')) settings.push(`${prefix}${name}`);
      }
    }
  };
  walk(project, '', 0);
  // The top is listed whole; deeper names fill what room is left, nearest first.
  const files = [...levels[0]!.slice(0, 120)];
  for (const level of [levels[1]!, levels[2]!]) for (const f of level) { if (files.length >= 220) break; files.push(f); }
  const manifests: Array<{ name: string; text: string }> = [];
  for (const name of ['package.json', 'pyproject.toml', 'requirements.txt', 'Makefile', 'Procfile', 'go.mod', 'Cargo.toml', '.nvmrc', '.python-version', '.tool-versions', 'README.md']) {
    const text = head(join(project, name), name === 'README.md' ? 3000 : name === 'package.json' ? 5000 : 2000);
    if (text) manifests.push({ name, text });
  }
  return { files: files.sort(), settings, manifests };
}

const SCHEMA = { type: 'object', required: ['give_up', 'reason'], properties: {
  give_up: { type: 'boolean', description: 'True when no change of command can make it run here.' },
  reason: { type: 'string', description: 'One or two plain sentences a non-programmer can read: what went wrong and what the change does. If giving up: why.' },
  install: { type: 'string', description: 'The whole new install command, or empty to keep the present one.' },
  start: { type: 'string', description: 'The whole new start command, or empty to keep the present one.' },
  kind: { type: 'string', enum: ['server', 'tool', 'page', ''], description: 'Only if it was taken for the wrong kind of thing: "server" opens a page on $PORT, "tool" is typed to, "page" is built into files. Empty to keep.' },
} };

export interface RepairInput {
  repo: string;
  stack: string;
  why: string;
  now: Way;
  cause: Cause;
  /** The end of what it printed. */
  log: string;
  /** The tools on this Mac that a command may call. */
  tools: string[];
  /** The ways already tried, with how each ended. */
  tried: Array<Way & { ended: string }>;
  project: string;
}

/** Asks for one changed way of running a project that failed. Gives the proposal, or why there is none. */
export async function propose(input: RepairInput, ask: Ask): Promise<{ proposal: Proposal } | { refused: string }> {
  const facts = projectFacts(input.project);
  const prompt = `A GitHub repository was downloaded to a Mac (Apple silicon) and did not install or start. You are asked for ONE changed way of installing and starting it. ${DATA_NOTE}

How it runs here: inside a sandbox, in its own folder, as the commands below, with shell "sh -c". It is given $PORT (the port its page must open on) and $HOST (127.0.0.1). It reaches the internet only through a proxy that passes public web addresses on ports 80 and 443. It cannot read or write outside its folder, and that will not change.

Rules for your answer:
- Commands may call only: ${[...MAY_CALL].join(', ')}, and programs inside the project (./name, node_modules/.bin/name, .venv/bin/name). Join steps with &&. One line each. No pipes, no redirection, no $(…), no paths outside the project, no settings other than $PORT and $HOST.
- Never invent a key, token, password or database address. If it needs one, give up and say which.
- Do not propose what was already tried.
- Of these tools, the ones on this Mac are: ${input.tools.join(', ') || '(none listed)'}.
- If nothing can make it run here, set give_up to true and say why in plain words.

The repository: ${input.repo} (taken for: ${input.stack}; ${input.why})
Present install command: ${input.now.install ?? '(none)'}
Present start command: ${input.now.start ?? '(none)'}
Taken to be: ${input.now.kind}
What the app's own rules make of the failure: ${input.cause.plain}
${input.tried.length ? `Already tried:\n${input.tried.map((t, i) => `${i + 1}. install: ${t.install ?? '(none)'} | start: ${t.start ?? '(none)'} | ended: ${t.ended}`).join('\n')}` : 'Nothing else has been tried yet.'}

=====
Files (nearest the top first, not all of them):
${facts.files.join('\n')}

Settings files it ships: ${facts.settings.join(', ') || '(none found)'}

${facts.manifests.map((m) => `--- ${m.name}\n${m.text}`).join('\n\n')}

--- the end of what it printed
${input.log.slice(-6000)}
=====`;
  const answer = await ask(prompt, SCHEMA, 180);
  if (answer === null) return { refused: 'the AI could not be asked' };
  const first = accept(answer, input.now, input.tried);
  if (!('refused' in first) || !first.command) return first;
  // A command that broke the rules is said back once, with the reason, and another is asked for.
  const again = await ask(`${prompt}\n\nYour last answer was not used: ${first.refused}. The command was: ${first.command}\nGive another answer that keeps to every rule above, or give up.`, SCHEMA, 180);
  if (again === null) return { refused: first.refused };
  const second = accept(again, input.now, input.tried);
  return 'refused' in second ? { refused: `${second.refused}${second.command ? ` (it proposed: ${second.command})` : ''}` } : second;
}

/** One attempt, as it is written down on the trial. */
export interface Attempt { n: number; install: string | null; start: string | null; ended: string; cause: string | null; change: string | null }
