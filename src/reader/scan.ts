// The code reader, first layer: every file that was downloaded or installed is opened and read, and marked with
// what it can do. No AI is used here; it is ordinary code, so it is fast and it reads all of it, every time.
//
// The owner, 28 November 2026: "An ai checks every line of code that is installed. Security is not based on a
// database of code, it is based on assessing the current code before it runs."
//
// What this file gives the layers above it (index.ts):
// - the code grouped into units: the repository's own code, and each package it pulled in;
// - for each unit, a fingerprint of its exact bytes, so an assessment can be remembered and reused only when
//   nothing at all has changed;
// - the marks (below) with the files that earned them;
// - the text an AI needs to read: the repository's own code within a size budget, and for a package its install
//   scripts and the lines around whatever was marked.
//
// Everything read here was written by strangers. A link is never followed (a file is opened with O_NOFOLLOW and a
// linked folder is not entered), and this file is also run inside the trial's seal (see index.ts), so even a
// mistake here cannot read anything outside the trial's folder. It imports nothing of the app.
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readlinkSync, readSync, type Dirent } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, extname, join, resolve, sep } from 'node:path';

/** What a file can do, as far as its text shows. */
export type Mark =
  | 'install'      // it runs when the package is installed, before anyone starts anything
  | 'programs'     // it starts other programs
  | 'network'      // it opens connections
  | 'secrets'      // it names the places keys and passwords are kept
  | 'environment'  // it takes the whole environment, where keys are often kept
  | 'home'         // it reaches for the home folder
  | 'dynamic'      // it builds code from text and runs it
  | 'hidden'       // its code was made hard to read on purpose
  | 'fetch-run'    // it downloads something and runs it
  | 'compiled'     // a compiled program: there are no lines to read
  | 'link-out';    // a link that points outside the folder it is in

/** A mark in plain words, for the card a person reads. */
export const MARK_WORDS: Record<Mark, string> = {
  install: 'runs code while it is being installed',
  programs: 'starts other programs',
  network: 'opens connections',
  secrets: 'names places where keys and passwords are kept',
  environment: 'takes the whole environment (where keys are often kept)',
  home: 'reaches for the home folder',
  dynamic: 'builds code from text and runs it',
  hidden: 'has code that was made hard to read',
  'fetch-run': 'downloads something and runs it',
  compiled: 'holds compiled programs, which cannot be read line by line',
  'link-out': 'holds a link pointing outside its own folder',
};

export type UnitKind = 'own' | 'npm' | 'python' | 'go' | 'rust';

export interface Unit {
  /** Where it is, relative to the scanned root it was found in; '' for the repository's own code. */
  key: string;
  kind: UnitKind;
  name: string;
  version: string | null;
  files: number;
  lines: number;
  bytes: number;
  /** For each mark, the files that earned it (at most 12 are named; `more` counts the rest). */
  marks: Partial<Record<Mark, string[]>>;
  more: Partial<Record<Mark, number>>;
  /** What runs when it is installed: the script's name and its command. */
  installScripts: Record<string, string>;
  /** Internet host names written in its code. */
  hosts: string[];
  /** The exact bytes of every file in it, as one value. Null until `finish`. */
  fingerprint: string;
  /** Text for an AI to read. Filled only for units that are not already remembered. */
  texts: Array<{ path: string; text: string; cut: boolean }>;
  /** Source files of this unit that did not fit the budget and so were not handed to the AI. */
  leftOut: number;
}

export interface ScanRoot { path: string; kind: 'project' | 'go' | 'rust' }
export interface ScanOptions {
  roots: ScanRoot[];
  /** Fingerprints already assessed: no text is collected for these. */
  known?: string[];
  /** Only the repository's own code is wanted (before anything is installed). */
  ownOnly?: boolean;
  /** How much of the repository's own code an AI is given, in bytes. */
  ownBudget?: number;
  /** How much of one package an AI is given, in bytes. */
  unitBudget?: number;
}
export interface ScanResult {
  units: Unit[];
  files: number;
  lines: number;
  bytes: number;
  /** Things that could not be read, in plain words. */
  problems: string[];
  ms: number;
}

// ---------- what to look for

const JS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.vue', '.svelte']);
const PY = new Set(['.py', '.pyw', '.pth']);
const SH = new Set(['.sh', '.bash', '.zsh', '.command']);
const OTHER_CODE = new Set(['.go', '.rs', '.rb', '.php', '.pl', '.lua', '.swift', '.c', '.cc', '.cpp', '.h', '.hpp', '.java', '.kt', '.cs', '.gyp', '.gypi']);
const MANIFESTS = new Set(['package.json', 'pyproject.toml', 'requirements.txt', 'setup.py', 'setup.cfg', 'go.mod', 'cargo.toml', 'makefile', 'dockerfile', 'procfile', 'gittube.json', '.gittube.json', 'build.rs', 'binding.gyp', 'justfile', 'taskfile.yml']);
const COMPILED_EXT = new Set(['.node', '.dylib', '.so', '.dll', '.exe', '.wasm', '.a', '.o', '.pyd', '.jar', '.class']);
const NOT_TEXT = /\.(png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|woff2?|ttf|otf|eot|mp[34]|m4[av]|mov|wav|ogg|webm|flac|zip|gz|tgz|bz2|xz|7z|rar|pdf|glb|gltf|hdr|exr|psd|sketch|fig|db|sqlite3?|lockb|map)$/i;

interface Rule { mark: Mark; in: 'js' | 'py' | 'sh' | 'any'; re: RegExp }
const RULES: Rule[] = [
  { mark: 'programs', in: 'js', re: /\bchild_process\b|\bexecSync\s*\(|\bexecFile(?:Sync)?\s*\(|\bspawn(?:Sync)?\s*\(|\bDeno\.(?:run|Command)\b|\bBun\.spawn\b|\bprocess\.binding\s*\(/ },
  { mark: 'programs', in: 'py', re: /\bsubprocess\b|\bos\.(?:system|popen|exec[lv]p?e?|spawn[lv]p?e?)\s*\(|\bpty\.spawn\s*\(|\bcommands\.getoutput\b/ },
  { mark: 'programs', in: 'any', re: /\bos\/exec\b|\bexec\.Command\s*\(|\bstd::process::Command\b|\bCommand::new\s*\(|\bRuntime\.getRuntime\(\)\.exec\b|\bProcessBuilder\b|\bshell_exec\s*\(|\bpopen\s*\(|\bsystem\s*\(\s*["']/ },
  { mark: 'network', in: 'js', re: /(?:require\s*\(|from\s+|import\s*\(\s*)['"`](?:node:)?(?:https?|http2|net|tls|dgram|dns)['"`]|\bfetch\s*\(|\bXMLHttpRequest\b|\bnew\s+WebSocket\s*\(|\b(?:axios|got|undici|node-fetch|superagent|needle|request)\b\s*[.(]/ },
  { mark: 'network', in: 'py', re: /^\s*(?:import|from)\s+(?:socket|requests|urllib\d?|http\.client|httpx|aiohttp|ftplib|smtplib|paramiko|websockets?)\b/m },
  { mark: 'network', in: 'any', re: /\bnet\/http\b|\bnet\.Dial\b|\breqwest::|\bhyper::|\bTcpStream::connect\b|\bcurl_exec\b|\bfsockopen\b|\bNet::HTTP\b|\bURLSession\b/ },
  { mark: 'secrets', in: 'any', re: /\.ssh\/|\bid_(?:rsa|ed25519|ecdsa)\b|\.aws\/credentials|\.npmrc\b|\.netrc\b|\.pypirc\b|\blogin\.keychain|\bfind-generic-password\b|\.config\/gh\/|\.docker\/config\.json|\.gnupg\b|\.kube\/config|\bLogin Data\b|\bCookies\.binarycookies\b|\bwallet\.dat\b|\bseed phrase\b|\.claude\/|\.codex\/|\bANTHROPIC_API_KEY\b|\bOPENAI_API_KEY\b|\bGITHUB_TOKEN\b|\bNPM_TOKEN\b|\bAWS_SECRET_ACCESS_KEY\b/ },
  { mark: 'environment', in: 'js', re: /JSON\.stringify\s*\(\s*process\.env\s*[,)]|Object\.(?:entries|keys|values|assign)\s*\([^)]{0,40}process\.env\s*[,)]|\.\.\.\s*process\.env\b|\bDeno\.env\.toObject\s*\(/ },
  { mark: 'environment', in: 'py', re: /\bdict\s*\(\s*os\.environ\s*\)|\bos\.environ\.(?:items|copy)\s*\(|json\.dumps\s*\(\s*(?:dict\s*\()?\s*os\.environ/ },
  { mark: 'home', in: 'js', re: /\bos\.homedir\s*\(|\bhomedir\s*\(\s*\)|process\.env\.(?:HOME|USERPROFILE)\b|process\.env\[\s*['"](?:HOME|USERPROFILE)['"]\s*\]/ },
  { mark: 'home', in: 'py', re: /\bexpanduser\s*\(|\bPath\.home\s*\(|os\.environ(?:\.get\s*\(|\[)\s*['"]HOME['"]/ },
  { mark: 'home', in: 'any', re: /\bos\.UserHomeDir\s*\(|\bdirs::home_dir\b|\benv::home_dir\b|\bNSHomeDirectory\s*\(|(?:^|[\s"'`=(])(?:~|\$HOME|\$\{HOME\})\/\.[A-Za-z]/m },
  { mark: 'dynamic', in: 'js', re: /\beval\s*\(|\bnew\s+Function\s*\(|\bvm\.(?:runIn\w+|Script|compileFunction)\b|\bFunction\s*\(\s*['"`]return\b|\bsetTimeout\s*\(\s*['"`]/ },
  { mark: 'dynamic', in: 'py', re: /(?:^|[^.\w])(?:exec|eval)\s*\(|\b__import__\s*\(|\bmarshal\.loads\b|\bpickle\.loads\b|\bcompile\s*\([^)]{0,80}['"]exec['"]/m },
  { mark: 'fetch-run', in: 'any', re: /\b(?:curl|wget)\b[^\n|;&]{0,240}\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\b(?:curl|wget)\b[^\n]{0,240}&&\s*(?:chmod\s+\+x|sh\s|bash\s|\.\/)|\bInvoke-Expression\b|\biex\s*\(|base64\s+(?:-d|--decode)[^\n|]{0,80}\|\s*(?:ba|z)?sh\b/ },
];
/** One quick look that says whether any rule could match, so most files are passed over at once. */
const ANY_HINT = /child_process|exec|spawn|subprocess|system|popen|Command|ProcessBuilder|require|import|from|fetch|XMLHttp|WebSocket|axios|net|http|curl|wget|\.ssh|id_rsa|id_ed|credentials|npmrc|netrc|pypirc|keychain|password|gnupg|kube|wallet|seed|claude|codex|_KEY|TOKEN|environ|process\.env|homedir|HOME|expanduser|home|eval|Function|vm\.|marshal|pickle|compile|Invoke|iex|base64/;

const HOST = /\bhttps?:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)(?=[/:"'`\s)\\?#]|$)/gi;
const NOT_A_HOST = /^(?:www\.)?(?:example\.(?:com|org|net)|localhost|w3\.org|schema\.org|json-schema\.org|opensource\.org|creativecommons\.org|apache\.org|gnu\.org|mozilla\.org|ietf\.org|tc39\.es|whatwg\.org|xmlsoft\.org|purl\.org|ns\.adobe\.com)$|\.(?:test|local|invalid|example)$/i;

/**
 * Whether code was made hard to read on purpose. Being squeezed onto one line (as most shipped web code is) does
 * not count, and neither does a large bundle that happens to hold packed data in one place and `eval` in another:
 * what counts is text being unpacked and run in the same breath, an obfuscator's names, or code written as escape
 * codes.
 */
export function looksHidden(text: string): boolean {
  if (text.length < 200) return false;
  const sample = text.length > 600_000 ? text.slice(0, 600_000) : text;
  // Names an obfuscator makes (_0x3fa2b1), in number.
  if ((sample.match(/\b_0x[0-9a-f]{4,}\b/g)?.length ?? 0) >= 12) return true;
  // Words written as runs of escape codes ("\\x68\\x74\\x74\\x70"), in number. A single escaped letter here and there, as
  // text in other languages has, does not count.
  const runs = sample.match(/(?:\\x[0-9a-fA-F]{2}){6,}/g) ?? [];
  if (runs.length >= 20 || runs.reduce((n, r) => n + r.length, 0) >= 480) return true;
  // Unpacked text handed straight to something that runs it: eval(atob(…)), exec(base64.b64decode(…)), new Function(Buffer.from(…,'base64')).
  if (/(?:\beval|\bnew\s+Function|(?:^|[^.\w])exec|\bvm\.runIn\w+|\bmarshal\.loads|\b__import__)\s*\(\s*[^;\n]{0,160}(?:\batob\s*\(|Buffer\.from\s*\([^)]{0,200}['"](?:base64|hex)['"]|\bb64decode\s*\(|\bString\.fromCharCode\s*\(|\bunhexlify\s*\(|\bzlib\.decompress\s*\(|\bbytes\.fromhex\s*\()/m.test(sample)) return true;
  // The classic packer.
  return /eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,/.test(sample);
}

function family(file: string): 'js' | 'py' | 'sh' | 'other' | null {
  const ext = extname(file).toLowerCase();
  if (JS.has(ext)) return 'js';
  if (PY.has(ext)) return 'py';
  if (SH.has(ext)) return 'sh';
  if (OTHER_CODE.has(ext)) return 'other';
  return null;
}

/** The marks a piece of text earns, and the host names written in it. `name` is the file's name, which says what language it is. */
export function marksOf(name: string, text: string): { marks: Mark[]; hosts: string[] } {
  let fam = family(name);
  if (!fam && /^#!.*\b(?:ba|z|da)?sh\b/.test(text.slice(0, 80))) fam = 'sh';
  if (!fam && /^#!.*\bnode\b/.test(text.slice(0, 80))) fam = 'js';
  if (!fam && /^#!.*\bpython/.test(text.slice(0, 80))) fam = 'py';
  const marks = new Set<Mark>();
  const hosts = new Set<string>();
  if (fam || MANIFESTS.has(name.toLowerCase())) {
    if (ANY_HINT.test(text)) {
      for (const r of RULES) {
        if (marks.has(r.mark)) continue;
        if (r.in !== 'any' && r.in !== fam && !(fam === 'sh' && r.mark === 'fetch-run')) continue;
        if (r.re.test(text)) marks.add(r.mark);
      }
      // A shell script is other programs being started, by its nature.
      if (fam === 'sh') marks.add('programs');
    }
    if (fam && looksHidden(text)) marks.add('hidden');
    if (text.includes('://')) for (const m of text.matchAll(HOST)) { const h = m[1]!.toLowerCase(); if (!NOT_A_HOST.test(h) && !/^[\d.]+$/.test(h) && hosts.size < 60) hosts.add(h); }
  }
  return { marks: [...marks], hosts: [...hosts] };
}

/** Whether these first bytes are a compiled program (Mach-O, ELF, Windows, WebAssembly, Java). */
export function isCompiled(head: Buffer, name: string): boolean {
  if (COMPILED_EXT.has(extname(name).toLowerCase())) return true;
  if (head.length < 4) return false;
  const magic = head.readUInt32BE(0);
  return magic === 0xfeedface || magic === 0xfeedfacf || magic === 0xcefaedfe || magic === 0xcffaedfe || magic === 0xcafebabe
    || magic === 0x7f454c46 || magic === 0x0061736d || (head[0] === 0x4d && head[1] === 0x5a && head.length > 64);
}

// ---------- which unit a file belongs to

const SKIP_DIRS = new Set(['.git', '.hg', '.svn']);
/**
 * Files an install or a build writes into the repository's own folder that are lists of versions or the program
 * the app itself builds, never source: they are read like any file but left out of the fingerprint of its own
 * code, so that installing does not make unchanged source look changed and be read by the AI a second time.
 * (Anything else an install writes or rewrites there does change the fingerprint, and is read again.)
 */
const WRITTEN_BY_TOOLS = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'cargo.lock', 'go.sum', 'uv.lock', '.coolimac-app']);
/** Folders of the repository that hold what was built or fetched, not what its authors wrote. */
const BUILT = new Set(['target', '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache', '__pycache__', '.pytest_cache', '.mypy_cache']);

interface Where { key: string; kind: UnitKind; name: string; inside: string }
/** For a file's path (as parts, relative to its root), the unit it belongs to and its path inside that unit. */
export function unitOf(parts: string[], root: ScanRoot['kind']): Where {
  if (root === 'go') {
    // <host>/<path…>@<version>/…  (the module cache)
    const at = parts.findIndex((p) => p.includes('@'));
    if (at >= 0) { const key = parts.slice(0, at + 1).join('/'); return { key, kind: 'go', name: key.replace(/@[^@]*$/, ''), inside: parts.slice(at + 1).join('/') }; }
    return { key: parts.slice(0, 2).join('/'), kind: 'go', name: parts.slice(0, 2).join('/'), inside: parts.slice(2).join('/') };
  }
  if (root === 'rust') {
    // <registry index>/<crate>-<version>/…
    const key = parts.slice(0, 2).join('/');
    return { key, kind: 'rust', name: (parts[1] ?? '').replace(/-\d[\w.+-]*$/, ''), inside: parts.slice(2).join('/') };
  }
  // The deepest `node_modules/<name>` (or `node_modules/@scope/<name>`) on the path is the package the file is in.
  let last = -1;
  for (let i = 0; i < parts.length - 1; i++) if (parts[i] === 'node_modules' && parts[i + 1] !== '.bin' && !parts[i + 1]!.startsWith('.')) last = i;
  // pnpm keeps packages under node_modules/.pnpm/<name@version>/node_modules/<name>: the loop above finds the inner one.
  if (last >= 0) {
    const scoped = parts[last + 1]!.startsWith('@');
    const end = last + (scoped ? 3 : 2);
    if (end <= parts.length - 1) {
      const key = parts.slice(0, end).join('/');
      return { key, kind: 'npm', name: parts.slice(last + 1, end).join('/'), inside: parts.slice(end).join('/') };
    }
  }
  if (parts.includes('node_modules')) return { key: 'node_modules', kind: 'npm', name: '(package tool files)', inside: parts.join('/') };
  // A Python environment: <env>/lib/python3.x/site-packages/<top>/…
  const sp = parts.indexOf('site-packages');
  if (sp >= 0 && sp < parts.length - 1) {
    const top = parts[sp + 1]!;
    const name = top.replace(/-[\d][^/]*\.(?:dist-info|egg-info)$/, '').replace(/\.(?:py|pth|so)$/, '').replace(/\.cpython-.*$/, '');
    return { key: `${parts.slice(0, sp + 1).join('/')}/${name}`, kind: 'python', name, inside: parts.slice(sp + 1).join('/') };
  }
  return { key: '', kind: 'own', name: '', inside: parts.join('/') };
}

// ---------- the walk

const MAX_FILES = 600_000;
const READ_LIMIT = 1_500_000; // bytes of one file looked at for marks; all of it is fingerprinted
const NAMED = 12;

interface Building extends Unit { hash: Array<[string, string]>; wanted: Array<{ path: string; full: string; marks: Mark[]; bytes: number; rank: number }> }

function fresh(where: Where): Building {
  return { key: where.key, kind: where.kind, name: where.name, version: null, files: 0, lines: 0, bytes: 0, marks: {}, more: {}, installScripts: {}, hosts: [], fingerprint: '', texts: [], leftOut: 0, hash: [], wanted: [] };
}
function mark(u: Building, m: Mark, path: string): void {
  const list = (u.marks[m] ??= []);
  if (list.length < NAMED) list.push(path); else u.more[m] = (u.more[m] ?? 0) + 1;
}

/** Reads a whole file without following a link. Gives its bytes hashed, and its first part as text when it is text. */
function readFile(full: string): { sha: string; bytes: number; head: Buffer } | null {
  let fd: number;
  try { fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return null; }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    const hash = createHash('sha256');
    const head = Buffer.allocUnsafe(Math.min(st.size, READ_LIMIT));
    let got = 0;
    while (got < head.length) { const n = readSync(fd, head, got, head.length - got, null); if (n <= 0) break; got += n; }
    hash.update(head.subarray(0, got));
    let bytes = got;
    if (st.size > READ_LIMIT) {
      const chunk = Buffer.allocUnsafe(1 << 20);
      for (;;) { const n = readSync(fd, chunk, 0, chunk.length, null); if (n <= 0) break; hash.update(chunk.subarray(0, n)); bytes += n; }
    }
    return { sha: hash.digest('hex'), bytes, head: head.subarray(0, got) };
  } catch { return null; } finally { closeSync(fd); }
}

function countLines(buf: Buffer): number {
  let n = buf.length ? 1 : 0;
  for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) n++;
  return n;
}

/** What a package says about itself and what it runs at install, from its package.json text. */
function readPackageJson(u: Building, text: string): void {
  try {
    const p = JSON.parse(text) as { name?: unknown; version?: unknown; scripts?: Record<string, unknown>; gypfile?: unknown };
    if (typeof p.version === 'string') u.version = p.version.slice(0, 60);
    if (u.kind === 'npm' && typeof p.name === 'string' && p.name) u.name = p.name.slice(0, 214);
    for (const s of ['preinstall', 'install', 'postinstall']) {
      const cmd = p.scripts?.[s];
      if (typeof cmd === 'string' && cmd.trim()) u.installScripts[s] = cmd.slice(0, 600);
    }
    // The repository's own "prepare" runs when it is installed too.
    if (u.kind === 'own' && typeof p.scripts?.prepare === 'string' && p.scripts.prepare.trim()) u.installScripts.prepare = p.scripts.prepare.slice(0, 600);
  } catch { /* not JSON: nothing is learned from it */ }
}

/** How early a file of the repository is handed to the AI: lower is earlier. */
function rank(name: string, inside: string, marks: Mark[]): number {
  const lower = name.toLowerCase();
  if (MANIFESTS.has(lower)) return 0;
  if (/^readme(\.|$)/i.test(name) && !inside.includes('/')) return 1;
  if (marks.length) return 2 - Math.min(marks.length, 4) * 0.1;
  if (/^(main|index|app|server|cli|start|run|manage|wsgi|asgi)\.[a-z]+$/i.test(name)) return 3;
  if (/(^|\/)(dist|build|out|public|static|assets|vendor|third_party|fixtures|__snapshots__|docs?|examples?|tests?|__tests__|spec)\//i.test(`/${inside}`)) return 8;
  if (/\.min\.[a-z]+$/i.test(name) || /\.(lock|snap|svg|csv|tsv)$/i.test(name) || /(^|-)lock\.(json|ya?ml)$/i.test(name)) return 9;
  return family(name) ? 4 : /\.(json|ya?ml|toml|ini|cfg|env\.example|md|txt|html?|css|scss)$/i.test(name) ? 6 : 7;
}

/** The lines around whatever earned a mark, so an AI can see what the code does with it. */
export function excerpts(name: string, text: string, limit: number): string {
  const fam = family(name) ?? (MANIFESTS.has(name.toLowerCase()) ? 'js' : null);
  const spots: number[] = [];
  for (const r of RULES) {
    if (r.in !== 'any' && r.in !== fam) continue;
    const re = new RegExp(r.re.source, r.re.flags.includes('g') ? r.re.flags : r.re.flags + 'g');
    let m: RegExpExecArray | null; let n = 0;
    while ((m = re.exec(text)) && n++ < 4) { spots.push(m.index); if (m[0] === '') re.lastIndex++; }
  }
  if (!spots.length) return text.slice(0, limit);
  spots.sort((a, b) => a - b);
  const pieces: string[] = []; let used = 0; let lastEnd = -1;
  for (const at of spots) {
    if (at < lastEnd) continue;
    // Whole lines where the file has lines; a window of characters where it is one long line.
    let from = at; let to = at;
    for (let i = 0; i < 4 && from > 0; i++) { const p = text.lastIndexOf('\n', from - 2); from = p < 0 ? 0 : p + 1; if (at - from > 700) { from = at - 350; break; } }
    for (let i = 0; i < 7; i++) { const p = text.indexOf('\n', to + 1); if (p < 0) { to = text.length; break; } to = p; if (to - at > 900) { to = at + 450; break; } }
    if (to - at > 900) to = at + 450;
    if (at - from > 700) from = at - 350;
    const piece = text.slice(Math.max(0, from), to);
    if (used + piece.length > limit) break;
    pieces.push(piece); used += piece.length; lastEnd = to;
  }
  return pieces.join('\n  …\n');
}

export function scan(opts: ScanOptions): ScanResult {
  const began = Date.now();
  const known = new Set(opts.known ?? []);
  const ownBudget = opts.ownBudget ?? 900_000;
  const unitBudget = opts.unitBudget ?? 14_000;
  const units = new Map<string, Building>();
  const problems: string[] = [];
  let files = 0; let lines = 0; let bytes = 0; let stopped = false;

  for (const root of opts.roots) {
    let base: string;
    try { if (!lstatSync(root.path).isDirectory()) continue; base = resolve(root.path); } catch { continue; }
    const walk = (dir: string, parts: string[]): void => {
      if (stopped) return;
      let entries: Dirent[];
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const e of entries) {
        if (stopped) return;
        const full = dir + sep + e.name;
        const here = [...parts, e.name];
        if (e.isDirectory()) {
          if (SKIP_DIRS.has(e.name)) continue;
          if (root.kind === 'project') {
            // What was built is not read as source; inside an installed package every folder is read.
            const inPackage = here.includes('node_modules') || here.includes('site-packages');
            if (opts.ownOnly && (e.name === 'node_modules' || e.name === '.venv' || e.name === 'venv')) continue;
            if (!inPackage && BUILT.has(e.name)) continue;
          }
          walk(full, here);
          continue;
        }
        const where = unitOf(here, root.kind);
        const ukey = `${root.kind}:${where.key}`;
        let u = units.get(ukey);
        if (!u) { u = fresh(where); units.set(ukey, u); }
        if (e.isSymbolicLink()) {
          let target = '';
          try { target = readlinkSync(full); } catch { /* unreadable link */ }
          u.hash.push([where.inside, `link:${target}`]);
          const to = resolve(dir, target);
          if (to !== base && !to.startsWith(base + sep)) mark(u, 'link-out', where.inside);
          continue;
        }
        if (!e.isFile()) continue;
        if (++files > MAX_FILES) { stopped = true; problems.push(`More than ${MAX_FILES} files: the rest were not read.`); return; }
        const read = readFile(full);
        if (!read) { problems.push(`${here.join('/')} could not be read.`); u.hash.push([where.inside, 'unread']); continue; }
        u.files++; u.bytes += read.bytes; bytes += read.bytes;
        if (!(where.kind === 'own' && WRITTEN_BY_TOOLS.has(e.name.toLowerCase()))) u.hash.push([where.inside, read.sha]);
        if (isCompiled(read.head, e.name)) { mark(u, 'compiled', where.inside); continue; }
        if (NOT_TEXT.test(e.name) || read.head.subarray(0, 8000).includes(0)) continue;
        const n = countLines(read.head); u.lines += n; lines += n;
        const lower = e.name.toLowerCase();
        const code = family(e.name) !== null || MANIFESTS.has(lower) || read.head[0] === 0x23 /* # */;
        if (!code && !/\.(json|ya?ml|toml|md|txt|cfg|ini|html?)$/i.test(e.name) && !/^readme/i.test(e.name)) continue;
        const text = read.head.toString('utf8');
        if (lower === 'package.json' && !where.inside.includes('/')) readPackageJson(u, text);
        if (lower === 'binding.gyp' && !where.inside.includes('/') && !u.installScripts.install) u.installScripts.install = 'node-gyp rebuild   (it has a binding.gyp, so a native part is built at install)';
        if (lower === 'build.rs' && !where.inside.includes('/')) u.installScripts.build = 'build.rs   (Rust runs this program while building)';
        if (lower === 'setup.py' && !where.inside.includes('/')) u.installScripts.setup = 'setup.py   (Python runs this program while installing)';
        const found = code ? marksOf(e.name, text) : { marks: [], hosts: [] };
        for (const m of found.marks) mark(u, m, where.inside);
        for (const h of found.hosts) if (u.hosts.length < 80 && !u.hosts.includes(h)) u.hosts.push(h);
        u.wanted.push({ path: where.inside, full, marks: found.marks, bytes: read.bytes, rank: rank(e.name, where.inside, found.marks) });
      }
    };
    walk(base, []);
  }

  const out: Unit[] = [];
  for (const u of units.values()) {
    if (Object.keys(u.installScripts).length) mark(u, 'install', 'package.json');
    const h = createHash('sha256');
    h.update(`${u.kind}\n`);
    for (const [p, s] of u.hash.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) h.update(`${p}\0${s}\n`);
    u.fingerprint = h.digest('hex');
    const { hash: _hash, wanted, ...unit } = u;
    if (!known.has(u.fingerprint)) collectTexts(unit, wanted, u.kind === 'own' ? ownBudget : unitBudget);
    out.push(unit);
  }
  out.sort((a, b) => (a.kind === 'own' ? -1 : b.kind === 'own' ? 1 : a.key < b.key ? -1 : 1));
  return { units: out, files, lines, bytes, problems: problems.slice(0, 40), ms: Date.now() - began };
}

/** Fills `texts` for a unit that has not been assessed before. */
function collectTexts(u: Unit, wanted: Building['wanted'], budget: number): void {
  let left = budget;
  const take = (path: string, full: string, limit: number, whole: boolean): void => {
    if (left <= 200 || u.texts.some((t) => t.path === path)) return;
    const read = readFile(full);
    if (!read) return;
    const all = read.head.toString('utf8');
    const cap = Math.min(limit, left);
    const text = whole ? all.slice(0, cap) : excerpts(basename(path), all, cap);
    u.texts.push({ path, text, cut: text.length < all.length || read.bytes > read.head.length });
    left -= text.length;
  };
  if (u.kind === 'own') {
    // In this order, so that what matters most is read even in a large repository: what it says about itself;
    // the lines around its most serious marks; its entry points whole; the lines around its other marks; then the
    // rest of its source, smallest first. A file that does not fit is counted in `leftOut`, never silently dropped.
    const grave = (ms: Mark[]): boolean => ms.some((m) => m === 'hidden' || m === 'fetch-run' || m === 'secrets' || m === 'environment' || m === 'dynamic');
    const source = wanted.filter((w) => w.rank < 8);
    const order: Array<[Building['wanted'], number, boolean]> = [
      [source.filter((w) => w.rank <= 1), 12_000, true],
      [source.filter((w) => w.rank > 1 && grave(w.marks)), 5_000, false],
      [source.filter((w) => w.rank === 3), 40_000, true],
      [source.filter((w) => w.rank > 1 && w.marks.length > 0 && !grave(w.marks)), 2_400, false],
      [source.filter((w) => w.rank > 3 && !w.marks.length).sort((x, y) => x.bytes - y.bytes), 30_000, true],
    ];
    for (const [group, limit, whole] of order) for (const w of group) { if (left <= 200) break; take(w.path, w.full, limit, whole && w.bytes <= limit); }
    u.leftOut = source.filter((w) => !u.texts.some((t) => t.path === w.path)).length;
    return;
  }
  // A package: what it runs at install, then the lines around whatever was marked.
  const byPath = new Map(wanted.map((w) => [w.path, w]));
  for (const cmd of Object.values(u.installScripts)) {
    for (const m of cmd.matchAll(/(?:^|[\s"'=])((?:\.\/)?[\w@./-]+\.(?:c?js|mjs|ts|py|sh))\b/g)) {
      const w = byPath.get(m[1]!.replace(/^\.\//, ''));
      if (w) take(w.path, w.full, 6_000, true);
    }
  }
  const serious: Mark[] = ['hidden', 'fetch-run', 'secrets', 'environment', 'dynamic', 'programs', 'home', 'network'];
  const flagged = wanted.filter((w) => w.marks.length).sort((a, b) => score(b.marks) - score(a.marks));
  for (const w of flagged.slice(0, 6)) take(w.path, w.full, 2_600, false);
  u.leftOut = Math.max(0, flagged.length - u.texts.length);
  function score(ms: Mark[]): number { return ms.reduce((s, m) => s + (serious.length - serious.indexOf(m)), 0); }
}
