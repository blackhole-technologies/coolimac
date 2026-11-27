// The browser-tab way of running a small front-end project, after the way the owner's `compiler` project does it
// (its server/glasspane.ts): nothing is installed into the repository and none of its code is started on the Mac.
// This small server hands the repository's own files to the browser, turning each one into something a browser
// runs as it is asked for (TypeScript, JSX, Vue, Svelte, SCSS), and serves the packages the project imports from
// one shared store on disk, so a package used by ten repositories is kept once.
//
// It is started as its own program, inside the seal, in the repository's folder:
//   node src/tab/server.ts --store <folder>        (PORT says where to listen)
import { createServer, type ServerResponse } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { build, transform, type BuildOptions, type Plugin } from 'esbuild';
import { init, parse } from 'es-module-lexer';

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const project = realpathSync(arg('--root') ?? process.cwd());
const store = arg('--store') ?? join(project, '..', 'packages');
mkdirSync(store, { recursive: true });
const say = (line: string): void => { console.log(line); };
const problems = new Set<string>();
const problem = (text: string): void => { if (!problems.has(text)) { problems.add(text); say(`problem: ${text}`); } };

// ---------- what the project says about itself

type Deps = Record<string, string>;
function readJson(file: string): Record<string, unknown> | null {
  try { return JSON.parse(readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1')) as Record<string, unknown>; } catch { return null; }
}
const pkg = readJson(join(project, 'package.json')) ?? {};
const deps: Deps = { ...(pkg.devDependencies as Deps | undefined), ...(pkg.dependencies as Deps | undefined) };
const viteConfig = ['vite.config.ts', 'vite.config.js', 'vite.config.mjs', 'vite.config.mts'].map((f) => join(project, f)).find((f) => existsSync(f));
const viteText = viteConfig ? readFileSync(viteConfig, 'utf8') : '';
const setting = (name: string): string | undefined => new RegExp(`\\b${name}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`).exec(viteText)?.[1];
const inside = (p: string): string => { const r = resolve(p); return r === project || r.startsWith(project + sep) ? r : project; };
const siteRoot = inside(resolve(project, setting('root') ?? '.'));
const publicDir = inside(resolve(siteRoot, setting('publicDir') ?? 'public'));
// `@/x` meaning `src/x`: from tsconfig/jsconfig paths, or a Vite alias for "@".
const aliases: Array<[string, string]> = [];
for (const f of ['tsconfig.json', 'tsconfig.app.json', 'jsconfig.json']) {
  const paths = ((readJson(join(project, f))?.compilerOptions as Record<string, unknown> | undefined)?.paths ?? {}) as Record<string, string[]>;
  for (const [from, to] of Object.entries(paths)) if (from.endsWith('/*') && to[0]?.endsWith('/*')) aliases.push([from.slice(0, -1), inside(resolve(project, to[0].slice(0, -1)))]);
}
if (!aliases.some(([a]) => a === '@/') && /['"]@['"]\s*:/.test(viteText)) aliases.push(['@/', join(siteRoot === project ? project : siteRoot, 'src')]);
const react = 'react' in deps; const preact = 'preact' in deps && !react;

// ---------- files of the repository

const CODE = new Set(['.js', '.mjs', '.jsx', '.ts', '.tsx', '.mts', '.vue', '.svelte']);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.hdr': 'application/octet-stream', '.bin': 'application/octet-stream', '.xml': 'application/xml', '.map': 'application/json', '.pdf': 'application/pdf',
};
const JS = 'text/javascript; charset=utf-8';
const isFile = (p: string): boolean => { try { return statSync(p).isFile(); } catch { return false; } };
/** A file of this repository, by its real path, or null when it is missing or outside the repository. */
function own(file: string): string | null {
  if (!isFile(file)) return null;
  const real = realpathSync(file);
  return real.startsWith(project + sep) ? real : null;
}
/** The address a file of the repository is served at. */
function urlOf(file: string): string {
  const under = (dir: string): string | null => (file.startsWith(dir + sep) ? '/' + relative(dir, file).split(sep).join('/') : null);
  return under(publicDir) ?? under(siteRoot) ?? '/@project' + under(project)!;
}
/** The file an address names: under the site's folder, then its public folder; `/@project/` reaches the rest. */
function fileAt(path: string): string | null {
  if (path.startsWith('/@project/')) return own(join(project, path.slice(10)));
  return own(join(siteRoot, path)) ?? own(join(publicDir, path));
}
/** The file an import names, trying the endings a bundler would. */
function withEnding(base: string): string | null {
  const tries = [base, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue', '.svelte', '.json'].map((e) => base + e), ...['index.ts', 'index.tsx', 'index.js', 'index.jsx'].map((f) => join(base, f))];
  if (/\.jsx?$/.test(base)) tries.push(base.replace(/\.js(x?)$/, '.ts$1'), base.replace(/\.jsx?$/, '.tsx'));
  for (const t of tries) { const f = own(t); if (f) return f; }
  return null;
}

/** What an import written in `importer` should be for the browser. */
function browserImport(spec: string, importer: string): string {
  if (/^(https?:)?\/\//.test(spec) || spec.startsWith('data:') || spec.startsWith('/__')) return spec;
  const [bare, query = ''] = spec.split('?');
  let base: string | null = null;
  const alias = aliases.find(([a]) => bare!.startsWith(a));
  if (alias) base = join(alias[1], bare!.slice(alias[0].length));
  else if (bare!.startsWith('.')) base = resolve(dirname(importer), bare!);
  else if (bare!.startsWith('/')) base = bare!.startsWith('/@project/') ? join(project, bare!.slice(10)) : join(siteRoot, bare!);
  if (base === null) return `/__esm__/${bare}`; // a package
  const file = withEnding(base) ?? (bare!.startsWith('/') ? own(join(publicDir, bare!)) : null);
  if (!file) { problem(`${urlOf(importer)} imports ${spec}, which is not in the repository`); return spec; }
  const how = query === 'raw' ? '?import&raw' : query === 'url' ? '?import&url' : CODE.has(extname(file)) ? '' : '?import';
  return urlOf(file) + how;
}

await init;
function rewriteImports(code: string, importer: string): string {
  let out = ''; let last = 0;
  try {
    for (const imp of parse(code)[0]) {
      if (typeof imp.n !== 'string' || imp.s < 0) continue;
      const raw = code.slice(imp.s, imp.e);
      const q = raw[0] === "'" || raw[0] === '"' || raw[0] === '`' ? raw[0] : '';
      const next = browserImport(imp.n, importer);
      if (next === imp.n) continue;
      out += code.slice(last, imp.s) + q + next + q; last = imp.e;
    }
  } catch { return code; }
  return out + code.slice(last);
}
/** A stylesheet's own `url(...)` and `@import` made absolute, so it reads the same when put in a <style>. */
function cssForPage(css: string, file: string): string {
  const at = dirname(urlOf(file));
  const abs = (u: string): string => (/^(https?:|data:|\/|#)/.test(u) ? u : `${at === '/' ? '' : at}/${u}`.replace(/\/\.\//g, '/'));
  return css.replace(/url\((['"]?)([^'")]+)\1\)/g, (_m, q: string, u: string) => `url(${q}${abs(u)}${q})`).replace(/@import\s+(['"])([^'"]+)\1/g, (_m, q: string, u: string) => `@import ${q}${abs(u)}${q}`);
}
const styleModule = (css: string, name: string): string => `{const s=document.createElement("style");s.dataset.file=${JSON.stringify(name)};s.textContent=${JSON.stringify(css)};document.head.appendChild(s);}\nexport default ${JSON.stringify(css)};`;

const REPORTER = `<script>(()=>{const send=(t)=>{try{navigator.sendBeacon("/__report",String(t).slice(0,600))}catch{}};addEventListener("error",(e)=>send(e.message+(e.filename?" ("+e.filename.replace(location.origin,"")+":"+e.lineno+")":"")));addEventListener("unhandledrejection",(e)=>send(e.reason&&e.reason.message||e.reason));})()</script>`;

interface Out { body: string | Buffer; type: string }
async function sass(file: string, text: string): Promise<string> {
  const lib = (await fromStore('sass'))('sass') as { compileString: (s: string, o: Record<string, unknown>) => { css: string } };
  return lib.compileString(text, { syntax: file.endsWith('.sass') ? 'indented' : 'scss', loadPaths: [dirname(file), join(project, 'node_modules')] }).css;
}
async function script(file: string, text: string): Promise<string> {
  const ext = extname(file);
  let code = text;
  if (ext === '.vue') code = await compileVue(file, text);
  else if (ext === '.svelte') code = ((await fromStore('svelte'))('svelte/compiler') as { compile: (s: string, o: Record<string, unknown>) => { js: { code: string } } }).compile(text, { filename: file, generate: 'client', css: 'injected' }).js.code;
  else {
    const jsx = ext === '.jsx' || ext === '.tsx' || (ext === '.js' && /<[A-Za-z][^>]*>|<\/?>/.test(text) && (react || preact));
    const loader = ext === '.tsx' || (jsx && /\.tsx?$/.test(ext)) ? 'tsx' : jsx ? 'jsx' : ext === '.ts' || ext === '.mts' ? 'ts' : 'js';
    code = (await transform(text, {
      loader, format: 'esm', target: 'es2022', sourcefile: urlOf(file), jsx: 'automatic', ...(preact ? { jsxImportSource: 'preact' } : {}),
      define: { 'import.meta.hot': 'undefined', 'process.env.NODE_ENV': '"development"' },
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false } },
    })).code;
  }
  if (/import\.meta\.glob\b/.test(code)) problem(`${urlOf(file)} uses import.meta.glob, which the browser tab cannot do`);
  if (code.includes('import.meta.env')) code = `if(!import.meta.env)import.meta.env={MODE:"development",DEV:true,PROD:false,SSR:false,BASE_URL:"/"};\n${code}`;
  return rewriteImports(code, file);
}
/** One file of the repository, as the browser should get it. `how` is the query the import rewriting added. */
async function serveFile(file: string, how: URLSearchParams): Promise<Out> {
  const ext = extname(file).toLowerCase();
  const asModule = how.has('import');
  if (asModule && how.has('raw')) return { body: `export default ${JSON.stringify(readFileSync(file, 'utf8'))};`, type: JS };
  if (asModule && how.has('url')) return { body: `export default ${JSON.stringify(urlOf(file))};`, type: JS };
  if (CODE.has(ext)) return { body: await script(file, readFileSync(file, 'utf8')), type: JS };
  if (ext === '.css' || ext === '.scss' || ext === '.sass') {
    const text = readFileSync(file, 'utf8');
    const css = ext === '.css' ? text : await sass(file, text);
    return asModule ? { body: styleModule(cssForPage(css, file), urlOf(file)), type: JS } : { body: css, type: TYPES['.css']! };
  }
  if (asModule && ext === '.json') return { body: `export default ${readFileSync(file, 'utf8')};`, type: JS };
  if (asModule) return { body: `export default ${JSON.stringify(urlOf(file))};`, type: JS };
  if (ext === '.html' || ext === '.htm') {
    let html = readFileSync(file, 'utf8').replace(/<script([^>]*type=["']module["'][^>]*)>([\s\S]*?)<\/script>/g, (m, attrs: string, body: string) => (body.trim() ? `<script${attrs}>${rewriteImports(body, file)}</script>` : m));
    html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (h) => h + REPORTER) : REPORTER + html;
    return { body: html, type: TYPES['.html']! };
  }
  return { body: readFileSync(file), type: TYPES[ext] ?? 'application/octet-stream' };
}

interface VueBlock { content: string; scoped?: boolean }
interface VueSfc {
  parse(src: string, o: { filename: string }): { descriptor: { script: VueBlock | null; scriptSetup: VueBlock | null; template: VueBlock | null; styles: VueBlock[] } };
  compileScript(d: unknown, o: { id: string; inlineTemplate: boolean }): { content: string };
  rewriteDefault(src: string, as: string): string;
  compileTemplate(o: { source: string; filename: string; id: string; scoped: boolean }): { code: string };
  compileStyle(o: { source: string; filename: string; id: string; scoped?: boolean }): { code: string };
}
async function compileVue(file: string, content: string): Promise<string> {
  const sfc = (await fromStore('vue'))('vue/compiler-sfc') as VueSfc;
  const { descriptor } = sfc.parse(content, { filename: file });
  const id = createHash('sha1').update(urlOf(file)).digest('hex').slice(0, 8);
  const has = descriptor.script || descriptor.scriptSetup;
  const compiled = has ? sfc.compileScript(descriptor, { id, inlineTemplate: Boolean(descriptor.scriptSetup) }) : null;
  let code = compiled ? sfc.rewriteDefault(compiled.content, '__sfc__') : 'const __sfc__ = {};';
  const scoped = descriptor.styles.some((s) => s.scoped);
  if (descriptor.template && !descriptor.scriptSetup) {
    const tpl = sfc.compileTemplate({ source: descriptor.template.content, filename: file, id, scoped });
    code += '\n' + tpl.code.replace(/export function render/, 'function render') + '\n__sfc__.render = render;';
  }
  const css = descriptor.styles.map((s) => sfc.compileStyle({ source: s.content, filename: file, id: `data-v-${id}`, scoped: s.scoped }).code).join('\n');
  if (scoped) code += `\n__sfc__.__scopeId = "data-v-${id}";`;
  if (css) code += `\n{const s=document.createElement("style");s.textContent=${JSON.stringify(cssForPage(css, file))};document.head.appendChild(s);}`;
  code += '\nexport default __sfc__;';
  return /lang=["']tsx?["']/.test(content) ? (await transform(code, { loader: 'ts', format: 'esm', target: 'es2022' })).code : code;
}

// ---------- the shared store of packages

const splitSpec = (spec: string): { name: string; sub: string } => { const p = spec.split('/'); const n = spec.startsWith('@') ? 2 : 1; return { name: p.slice(0, n).join('/'), sub: p.slice(n).join('/') }; };
/** The release line a version range asks for: the major, or `0.<minor>` below 1.0. */
function line(range: string | undefined): string {
  const m = /(\d+)(?:\.(\d+))?/.exec(range ?? '');
  if (!m || /^(workspace|file|link|git|github|https?):/.test(range ?? '')) return 'latest';
  return m[1] === '0' && m[2] !== undefined ? `0.${m[2]}` : m[1]!;
}
const installing = new Map<string, Promise<string>>();
/** The folder of the store that holds `name` on the release line this project asks for, installing it on first use. */
function inStore(name: string): Promise<string> {
  const range = deps[name];
  // v2: each package is kept with the packages it says it needs beside it (react-dom with react).
  const dir = join(store, 'v2', `${name.replace('/', '+')}@${line(range)}`);
  if (existsSync(join(dir, 'node_modules', name, 'package.json'))) return Promise.resolve(dir);
  let job = installing.get(dir);
  if (!job) {
    job = new Promise<string>((done, fail) => {
      const tmp = join(store, `.tmp-${process.pid}-${createHash('sha1').update(dir).digest('hex').slice(0, 8)}`);
      mkdirSync(tmp, { recursive: true });
      writeFileSync(join(tmp, 'package.json'), '{"private":true}');
      const want = line(range) === 'latest' ? name : `${name}@${range}`;
      say(`fetching ${want} into the shared store`);
      // First with the packages it needs beside it; if those cannot be agreed on, without them.
      const install = (loose: boolean): void => {
        const npm = spawn('npm', ['install', '--prefix', tmp, '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', '--omit=dev', ...(loose ? ['--legacy-peer-deps'] : []), want], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, npm_config_cache: join(store, '.npm-cache') } });
        let err = '';
        npm.stderr.on('data', (b: Buffer) => { err += b.toString(); });
        npm.on('error', (e) => fail(e));
        npm.on('exit', (code) => {
          if (code !== 0 || !existsSync(join(tmp, 'node_modules', name, 'package.json'))) {
            if (!loose && /ERESOLVE/.test(err)) { install(true); return; }
            rmSync(tmp, { recursive: true, force: true }); fail(new Error(`${want} could not be fetched: ${err.trim().split('\n').slice(-2).join(' ').slice(0, 300)}`)); return;
          }
          try { mkdirSync(dirname(dir), { recursive: true }); if (existsSync(dir)) rmSync(tmp, { recursive: true, force: true }); else renameSync(tmp, dir); } catch { /* another run finished first */ }
          done(dir);
        });
      };
      install(false);
    });
    installing.set(dir, job);
    job.catch(() => installing.delete(dir));
  }
  return job;
}
async function fromStore(name: string): Promise<NodeJS.Require> { return createRequire(join(await inStore(name), 'from.js')); }

const BUILD: BuildOptions & { write: false } = {
  bundle: true, format: 'esm', target: 'es2022', platform: 'browser', minify: true, write: false, logLevel: 'silent',
  mainFields: ['browser', 'module', 'main'], conditions: ['browser', 'module', 'default'],
  define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
  loader: { '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.gif': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
};
/** Changed whenever bundling changes, so bundles kept on disk from before are made again. */
const BUNDLER = '2';

/** The file a package import resolves to for a browser. */
async function resolved(spec: string, dir: string): Promise<string> {
  let found = '';
  await build({
    ...BUILD, stdin: { contents: 'import "__probe__";', resolveDir: dir, loader: 'js' },
    plugins: [{ name: 'probe', setup(b) {
      b.onResolve({ filter: /^__probe__$/ }, async () => { const r = await b.resolve(spec, { kind: 'import-statement', resolveDir: dir }); if (!r.errors.length) found = r.path; return { path: 'probe', namespace: 'probe' }; });
      b.onLoad({ filter: /.*/, namespace: 'probe' }, () => ({ contents: '', loader: 'js' }));
    } }],
  }).catch(() => undefined);
  return found;
}
/** The module that hands one package import on to the browser with every name it exports. */
async function entry(spec: string, dir: string): Promise<string> {
  const file = await resolved(spec, dir);
  const s = JSON.stringify(spec);
  let esm = /\.mjs$/.test(file); let names: string[] = []; let hasDefault = false;
  try { const [, exports, , syntax] = parse(readFileSync(file, 'utf8')); esm = esm || syntax; hasDefault = exports.some((e) => e.n === 'default'); } catch { /* not parsable as a module */ }
  if (esm) return `export * from ${s};\n${hasDefault ? `export { default } from ${s};` : `import * as __ns from ${s}; export default __ns;`}`;
  try {
    const mod = createRequire(join(dir, 'from.js'))(spec) as Record<string, unknown>;
    if (mod && (typeof mod === 'object' || typeof mod === 'function')) names = Object.keys(mod).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k) && k !== 'default' && k !== '__esModule');
  } catch { /* a package that only loads in a browser: its default export alone */ }
  return `import * as __ns from ${s}; const __d = __ns.default; export default (__d !== undefined ? __d : __ns);
const __pick = (k) => __ns[k] !== undefined ? __ns[k] : (__d != null && (typeof __d === "object" || typeof __d === "function") ? __d[k] : undefined);
${names.map((n, i) => `const __e${i} = __pick(${JSON.stringify(n)});`).join('\n')}
export { ${names.map((n, i) => `__e${i} as ${n}`).join(', ')} };`;
}
/** Bundles a package's own files; the project's other packages stay imports, so each loads once in the page. */
function shared(spec: string, name: string): Plugin {
  return { name: 'shared-packages', setup(b) {
    b.onResolve({ filter: /^[^./#]/ }, (args) => {
      if (args.importer === '<stdin>' || args.kind === 'entry-point') return undefined;
      const other = splitSpec(args.path).name;
      const outside = other === name ? args.path === name && spec !== name : other in deps;
      if (!outside) return undefined;
      if (args.kind === 'require-call') return { path: args.path, namespace: 'required' };
      return { path: `/__esm__/${args.path}`, external: true };
    });
    b.onResolve({ filter: /^\/__esm__\// }, (args) => ({ path: args.path, external: true }));
    // A stylesheet a package imports from its own code (component libraries do) goes into the page with it.
    b.onLoad({ filter: /\.css$/ }, (args) => {
      const css = readFileSync(args.path, 'utf8');
      return { contents: `{const s=document.createElement("style");s.dataset.file=${JSON.stringify(relative(store, args.path))};s.textContent=${JSON.stringify(css)};document.head.appendChild(s);}`, loader: 'js' };
    });
    b.onLoad({ filter: /.*/, namespace: 'required' }, (args) => { const u = JSON.stringify(`/__esm__/${args.path}`); return { contents: `export * from ${u}; import * as __ns from ${u}; export default (__ns.default ?? __ns);`, loader: 'js' }; });
  } };
}
const bundles = new Map<string, Promise<string>>();
function bundle(spec: string): Promise<string> {
  let job = bundles.get(spec);
  if (!job) {
    job = (async () => {
      const { name } = splitSpec(spec);
      const dir = await inStore(name);
      const cache = join(dir, '.bundles', createHash('sha1').update(`${BUNDLER}\n${spec}\n${Object.keys(deps).sort().join(',')}`).digest('hex') + '.js');
      if (existsSync(cache)) return readFileSync(cache, 'utf8');
      const out = await build({ ...BUILD, stdin: { contents: await entry(spec, dir), resolveDir: dir, loader: 'js' }, plugins: [shared(spec, name)] });
      const code = `/* ${spec}, from the shared store */\n${out.outputFiles[0]!.text}`;
      try { mkdirSync(dirname(cache), { recursive: true }); writeFileSync(cache, code); } catch { /* the store is read-only here */ }
      return code;
    })();
    bundles.set(spec, job);
    job.catch(() => bundles.delete(spec));
  }
  return job;
}
/** A package's own file (a stylesheet, a font it points at), from the store. */
async function packageFile(spec: string): Promise<string | null> {
  const { name, sub } = splitSpec(spec);
  const base = join(await inStore(name), 'node_modules', name);
  let file = join(base, sub);
  if (!isFile(file)) { try { file = createRequire(join(base, '..', '..', 'from.js')).resolve(spec); } catch { return null; } }
  const real = isFile(file) ? realpathSync(file) : '';
  return real.startsWith(realpathSync(store) + sep) ? real : null;
}

// ---------- the server

function send(res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(body);
}
const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', 'http://tab');
    const path = decodeURIComponent(url.pathname);
    try {
      if (path === '/__report') { let text = ''; req.on('data', (b: Buffer) => { if (text.length < 2000) text += b.toString(); }); req.on('end', () => { problem(`the page reported: ${text.replace(/\s+/g, ' ').slice(0, 400)}`); send(res, 204, 'text/plain', ''); }); return; }
      if (path === '/__problems') { send(res, 200, 'application/json', JSON.stringify([...problems])); return; }
      if (path.startsWith('/__esm__/')) {
        const spec = path.slice(9);
        if (/\.(css|scss)$/.test(spec)) {
          const file = await packageFile(spec);
          if (!file) throw new Error(`${spec} is not in the package`);
          const at = `/__pkg__/${dirname(spec)}`;
          const css = readFileSync(file, 'utf8').replace(/url\((['"]?)([^'")]+)\1\)/g, (_m, q: string, u: string) => `url(${q}${/^(https?:|data:|\/|#)/.test(u) ? u : `${at}/${u}`}${q})`);
          send(res, 200, JS, styleModule(css, spec)); return;
        }
        send(res, 200, JS, await bundle(spec)); return;
      }
      if (path.startsWith('/__pkg__/')) {
        const file = await packageFile(path.slice(9));
        if (!file) { send(res, 404, 'text/plain', 'Not in the package'); return; }
        send(res, 200, TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', readFileSync(file)); return;
      }
      let file = fileAt(path.endsWith('/') ? path + 'index.html' : path);
      // A page address the project's own router owns (`/about`) gets the page itself.
      if (!file && !extname(path) && (req.headers.accept ?? '').includes('text/html')) file = fileAt('/index.html');
      if (!file) { send(res, 404, 'text/plain', `Not in the repository: ${path}`); return; }
      const out = await serveFile(file, url.searchParams);
      send(res, 200, out.type, out.body);
    } catch (e) {
      const message = (e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 400);
      problem(`${path}: ${message}`);
      if (path.startsWith('/__esm__/') || CODE.has(extname(path)) || url.searchParams.has('import')) send(res, 200, JS, `throw new Error(${JSON.stringify(`${path}: ${message}`)});`);
      else send(res, 500, 'text/plain', message);
    }
  })();
});
server.listen(Number(process.env.PORT ?? arg('--port') ?? 0), '127.0.0.1', () => {
  say(`browser tab ready: serving ${relative(project, siteRoot) || 'the repository'} on port ${(server.address() as { port: number }).port}; nothing was installed into it`);
});
