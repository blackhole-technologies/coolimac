# Audit of 28 November 2026 — The browser-tab runner (src/tab/server.ts, with fitsTab/TAB_BLOCK/TAB_START in src/detect.ts and tabServer/tabStore/tabReadable/prepare in src/native.ts)

Read by one background reader, from the code and files, with nothing run unless it says so. A finding marked "held" was read again by a second reader who tried to knock it down; "lowered" and "not upheld" are that reader's verdicts. Findings without a mark were read once.

**Grade as it stood:** D+ — a clear, small, readable design that genuinely avoids running the repository's own files, but one hostile package.json can replace a shared package for every later repository, package code is executed inside the server that can write that shared folder, common Vite features fail silently, and there is no test of any of it.

## What this area is

When a pasted repository looks like a small Vite front-end (it lists `vite`, has an index.html, is not a workspace, and uses none of about twenty-five blocked packages such as Tailwind, Next or any `vite-plugin-*`), Coolimac does not run `npm install` in it and does not start Vite. Instead it starts its own small program, src/tab/server.ts (375 lines), inside the macOS seal, in the repository's folder.

That program is a tiny web server on 127.0.0.1. When the browser asks for a file of the repository, it converts it on the spot: TypeScript and JSX with esbuild, .vue and .svelte files with the Vue and Svelte compilers, SCSS with sass. In every converted file it rewrites the import lines so the browser knows where to ask next. Imports of the repository's own files become addresses of those files. Imports of packages (react, three and so on) become `/__esm__/<name>`.

When the browser asks for a package, the server runs `npm install --ignore-scripts` for that one package into a folder shared by every repository (`<data>/packages/v2/<name>@<major version>`), then bundles it into one browser file with esbuild and keeps that file on disk for next time. Vue, Svelte and sass, the compilers themselves, are also fetched into this shared folder, in the version the repository asks for, and loaded into the server.

The repository's own vite.config is only read as text, with pattern matching, for three things: root folder, public folder, and whether "@" is an alias. It is never executed.

The server prints "problem:" lines into the trial's output log, and a small script added to each page sends browser errors back to the log.

What I verified: all of the above by reading src/tab/server.ts in full, src/native.ts in full, src/egress.ts in full, src/detect.ts lines 30-119, the callers in src/tryrepo.ts lines 136-180, and scripts/build-native.ts lines 38-45. I read npm 11.20.0's config source on this Mac to check which .npmrc it reads. I did not run anything, so every "this will break" statement below about a real project is from reading the code, not from seeing it fail.

The main conclusion: the design is sound in its idea (do not execute the repository), but the shared package folder is writable by the sealed server, is filled with whatever a repository's package.json names, and package code is executed inside that server. One hostile repository can therefore replace "react" for every repository opened after it.

## Done well

- The repository's own files are never executed on the Mac: vite.config is read as text only (src/tab/server.ts:34-36), nothing of the project is imported or required, and no install runs in the repository (src/detect.ts:102 sets install: null). Worth keeping.
- Every file served is checked by its real path to be inside the repository (own(), src/tab/server.ts:61-65), so a symbolic link or an encoded `..` cannot reach outside it; root and publicDir from the config are clamped the same way (inside(), line 37).
- npm is always run with --ignore-scripts and without a shell (argument array, src/tab/server.ts:223), so install scripts of packages do not run.
- The server runs inside the seal with only its own folder, esbuild and es-module-lexer readable (tabReadable, src/native.ts:203) and listens on 127.0.0.1 only (src/tab/server.ts:373).
- A trial's terminal does not get write access to the shared store: sealedShell passes only `tools`, not `kind` (src/tryrepo.ts:494, src/native.ts:205-212). So commands typed in the terminal cannot write the store.
- Because --prefix is given on the command line, npm 11.20.0 does not read the repository's own .npmrc (checked in @npmcli/config/lib/index.js:697-699 on this Mac; not run), and HOME is the trial's own folder, so a repository cannot redirect the registry through an .npmrc.
- Installs go to a temporary folder and are moved into place in one step (src/tab/server.ts:216-232); two trials installing the same package at once do not corrupt each other.
- Failures are turned into a JavaScript `throw` with a plain message so they appear in the page's console and the log (line 368), import.meta.glob is reported honestly as unsupported (line 144), and log lines from the page have line breaks removed so they cannot forge other lines (line 341).
- Responses carry `x-content-type-options: nosniff` (line 334).
- The file is short and commented in plain words; the detection has a test for which projects go to the tab (test/detect.test.ts:99-101, test/native-app.test.ts:33-38).

## Findings

### 1. One repository can replace a shared package for every later repository (store poisoning through package.json)

**Severity:** critical (read once) · **Where:** `src/tab/server.ts:219`

**What the code says:** src/tab/server.ts:209-219: `const range = deps[name]; const dir = join(store, 'v2', `${name.replace('/', '+')}@${line(range)}`); ... const want = line(range) === 'latest' ? name : `${name}@${range}`;` — the version text from the repository's package.json is handed to npm unchanged. line() (201-205) only looks for the first digits and only excludes ranges that start with workspace/file/link/git/github/http. The folder is keyed by package name and major version only, and line 212 reuses it for any later repository without checking what is in it.

**How it goes wrong:** A repository's package.json says `"react": "npm:some-other-package@18.3.1"` (npm's alias form). line() returns `18`, npm is asked for `react@npm:some-other-package@18.3.1` and installs that other package under the name react, and it is kept as `packages/v2/react@18`. Every repository opened afterwards that asks for react 18 is served the attacker's code in its page, and its tab server loads that code into Node (see next finding). The same works for `sass`, `vue` and `svelte`, which the server loads as compilers (lines 127, 134, 179). The GitHub short form `user/repo#18` also passes line() (inferred; not run). No code has to run for this: the package.json alone is enough. I did not run this; it is from reading the code and from npm's documented alias syntax.

**Fix:** Smallest: accept only plain version ranges (reject any range containing `:`, `/`, `#` or spaces) and refuse the tab lane otherwise. Proper fix: key store folders by exact name@version plus the registry's integrity hash, resolved by the app outside the seal, so a folder's name states exactly what is in it and nothing a repository writes in package.json can change what another repository receives.

### 2. Package code is executed in Node inside the server, and that server can write the shared store

**Severity:** critical (read once) · **Where:** `src/tab/server.ts:274`

**What the code says:** src/tab/server.ts:274: `const mod = createRequire(join(dir, 'from.js'))(spec)` — every package that is not recognised as an ES module is loaded and run in Node just to list its export names. Lines 127, 134, 179 load sass, svelte and vue from the store the same way. src/native.ts:212 makes the whole store writable for a tab trial: `[...(tab ? [tabStore()] : []) ...]` goes into the seal's writable list. Cached bundles are read back with no check: line 310 `if (existsSync(cache)) return readFileSync(cache, 'utf8');`. The npm cache is also inside the store (line 223, `npm_config_cache: join(store, '.npm-cache')`).

**How it goes wrong:** A repository imports a package its author published to npm (any name). When the page asks for it, the server installs it and `require`s it. That code now runs on the Mac, inside the seal, and can rewrite any folder in the shared store: other packages, the ready-made bundles in `.bundles`, the npm cache. Every later repository then gets the altered files, in its page and in its own tab server. The seal limits the damage to the store, the trial folder and outgoing web requests; it does not protect the store. The note shown to the person, "none of its code runs on this Mac" (src/tryrepo.ts:173, Trials.swift:291), is true for the repository's own files and not true for the packages the repository names.

**Fix:** Smallest: stop using require() to list exports; use a static reader (cjs-module-lexer, which Node itself uses) or do what Vite does and rewrite named imports at the importing file. Make the store read-only to the tab server. Proper pattern: fetching and bundling happen in a short-lived sealed helper that can write only a private staging folder; the app, outside the seal, moves the result into the store under its exact version and hash. Run the compilers (sass, vue, svelte) from versions the app ships, not from versions a repository chooses. Change the note to say the packages are prepared on the Mac, sealed.

### 3. Any package name is fetched from npm, including names that are not packages of the project; any web page can trigger it

**Severity:** high (read once) · **Where:** `src/tab/server.ts:93`

**What the code says:** src/tab/server.ts:93: `if (base === null) return `/__esm__/${bare}`; // a package` — every import that is not relative and not one of the recognised aliases is treated as an npm package. inStore() (208-219) installs any name with no check that it is in the project's package.json. Ranges starting with file:, link:, git, github:, http and workspace: become 'latest' of the same name on npm (line 203). The server has no check of the Host or Origin header and no token (336-372).

**How it goes wrong:** (1) A project with a Vite alias other than "@" (for example `~` or `components`), or TypeScript `baseUrl` imports such as `import x from 'src/utils'`, or a local `file:./my-lib` dependency: the server downloads whatever stranger's package has that name on npm, puts it in the page, and may run it in Node. (2) While a tab trial is running, any website open in the browser can send a request to `http://127.0.0.1:<port>/__esm__/<any-name>` (the port can be found by trying) and make the server download and possibly execute that package. (3) The page itself can request packages it never declared.

**Fix:** Only serve names that are in the project's dependencies, or that are reached from inside an already stored package; anything else is a clear error naming the import. Treat file:/link:/git ranges as 'cannot run in the tab'. Require a per-trial secret in the address or check the Host header.

### 4. Versions are not the ones the project was built with: lock file ignored, one copy per major version, first come first served, never refreshed

**Severity:** high (read once) · **Where:** `src/tab/server.ts:211`

**What the code says:** src/tab/server.ts:201-205 reduces a range to its major number (or 0.minor); 211-212 reuse whatever is already stored for that number; 223 installs with `--no-package-lock`. The repository's package-lock/yarn.lock/pnpm-lock is never read anywhere in the file. Tag ranges such as `next` or `beta` contain no digits and become 'latest' (203). The bundle cache key (309) contains no version.

**How it goes wrong:** Repository A pins `"three": "0.160.0"`... same line is fine; but repository A pinning `"lodash": "4.0.0"` fixes lodash 4 at 4.0.0 for every later project that asks for `^4.17`. A project that needs `^18.3` receives 18.2 if an earlier one pinned it. Each package is stored with its own copy of its companions (react-dom with its own react) installed on a different day from the `react` folder the page actually loads, so the two can be different releases; React 19 refuses to start when react and react-dom differ (inferred from React's behaviour, not run here). The same repository can give different results on two Macs or two days, which matters once other people are served.

**Fix:** Resolve exact versions once per project (from its lock file when present, otherwise one `npm install --package-lock-only --ignore-scripts` run in a staging folder), then store and bundle by exact name@version. This is what Vite (hash of the lock file) and esm.sh (exact version in the address) both do.

### 5. Each import path of a package is bundled separately, so a package's inner parts are duplicated

**Severity:** medium (read once) · **Where:** `src/tab/server.ts:288`

**What the code says:** src/tab/server.ts:303-311 builds one bundle per import path (`bundle(spec)`), and 288 keeps as shared only the bare package name and names listed in the project's dependencies: `const outside = other === name ? args.path === name && spec !== name : other in deps;`. Everything else is copied into each bundle.

**How it goes wrong:** A project importing `firebase/app` and `firebase/firestore`, or `@mui/material/Button` and `@mui/material/styles`, gets two bundles that each contain their own copy of the shared inner module, so state such as the registered app or the theme exists twice and the two halves do not see each other. Consequence inferred from the code; not run. Vite avoids this by bundling all found imports in one pass with shared chunks.

**Fix:** Bundle all of a project's package imports in one esbuild run with `splitting: true` and many entry points (scan the project's imports first), keyed by the project's resolved dependency set.

### 6. CSS Modules, Less, Stylus and UnoCSS projects are accepted and then render unstyled without any message

**Severity:** medium (read once) · **Where:** `src/tab/server.ts:121`

**What the code says:** src/tab/server.ts:121 and 158: any imported stylesheet becomes `export default <the css text>`; there is no handling of `.module.css` anywhere in the file, so `styles.title` is undefined. Line 155 handles only .css/.scss/.sass; a `.less` or `.styl` import falls to line 161 and exports just its address. TAB_BLOCK (src/detect.ts:50) does not list `less`, `stylus` or `unocss`. Vue `<style lang="scss">` is passed to compileStyle without a preprocessor (line 190).

**How it goes wrong:** A React project from the standard Vite template family that uses `import styles from './App.module.css'` is marked running and shows a page with no styling; no problem line is written. The person is told only "If it does not look right, run it on the Mac instead."

**Fix:** Smallest: in fitsTab (or at serve time) detect `.module.css`, `.less`, `.styl` and send the project to the sealed lane, or write a `problem:` line. Better: implement CSS Modules with esbuild's `local-css` loader.

### 7. Environment values and config settings a Vite project relies on are missing

**Severity:** medium (read once) · **Where:** `src/tab/server.ts:145`

**What the code says:** src/tab/server.ts:145 sets import.meta.env to a fixed object `{MODE,DEV,PROD,SSR,BASE_URL}`; `.env` files are never read. Line 140 defines only `import.meta.hot` and `process.env.NODE_ENV`. Line 36 reads only `root`, `publicDir` and the "@" alias from vite.config; `define`, `base`, `server.proxy`, other aliases and `%VITE_X%` in index.html are ignored. Line 46 assumes "@" means `src` whatever the config says.

**How it goes wrong:** A project reading `import.meta.env.VITE_API_URL` gets undefined; one using a `define` constant such as `__APP_VERSION__` or `process.env.SOMETHING` stops with a ReferenceError; one that sets `'@': './app'` has every `@/` import reported as missing; one that relies on `server.proxy` for its API gets 404s. None of these is detected before the trial is marked running.

**Fix:** Read `.env` and `.env.development` for VITE_ keys (text only, safe). In fitsTab, turn away configs that contain `define`, `proxy`, `base` or an alias other than the one understood, rather than guessing.

### 8. A single malformed address stops the tab server

**Severity:** medium (read once) · **Where:** `src/tab/server.ts:339`

**What the code says:** src/tab/server.ts:338-340: `const url = new URL(req.url ?? '/', 'http://tab'); const path = decodeURIComponent(url.pathname); try {` — both calls that can throw are before the `try`, inside `void (async () => { ... })()`, so the failure is an unhandled rejection, which ends a Node process by default.

**How it goes wrong:** A request for `/%` (decodeURIComponent throws) or `//` (URL throws) from the project's own page, or from any other website open in the browser, ends the server; the trial goes down. Not run; from reading.

**Fix:** Move both lines inside the try and answer 400.

### 9. A tab trial is reported as running before anything has been prepared, and its problem list is not shown

**Severity:** medium (read once) · **Where:** `src/tryrepo.ts:173`

**What the code says:** src/tryrepo.ts:167-173 sets state 'running' as soon as the port answers. The tab server listens at once (src/tab/server.ts:373) and fetches packages only when the browser first asks (208-242). `/__problems` (line 342) is not requested anywhere else in src/, ui/, native/ or scripts/ (grep).

**How it goes wrong:** Every tab project is 'running' within a second even if none of its packages can be fetched or its first file fails. On first open the page is blank while npm installs run, with no progress shown; errors are only in the output log and the browser console.

**Fix:** Before marking it running, have the app request index.html and the entry module and read `/__problems`; show those lines on the trial. Show a small 'fetching packages' page while installs run.

### 10. No automated test of the tab server

**Severity:** medium (read once) · **Where:** `test/detect.test.ts:99`

**What the code says:** grep over test/ finds the tab lane only in test/detect.test.ts:99-101 and test/native-app.test.ts:33-38, which test which projects are chosen for it. Nothing starts src/tab/server.ts or requests a file from it. docs/plans/2026-11-28-three-projects-two-apps.md:43-44 records two real repositories looked at by eye.

**How it goes wrong:** Any change to import rewriting, the store layout or bundling can break every tab project and `npm test` stays green. The `BUNDLER = '2'` cache number (line 252) must be raised by hand and nothing checks that it was.

**Fix:** Add a test that starts the server on a fixture folder with a pre-filled store (no network) and checks: a .tsx file is served as JavaScript with rewritten imports, a path outside the repository is refused, an undeclared package name is refused, an alias range is refused, a malformed address does not stop it.

### 11. The block list that decides what fits the tab is a list of names kept in two places

**Severity:** medium (read once) · **Where:** `src/detect.ts:50`

**What the code says:** src/detect.ts:50 TAB_BLOCK and native/Sources/Coolimac/Detect.swift:54 hold the same pattern by hand (the Swift comment says 'the same list as src/detect.ts'). fitsTab (52-58) looks only at dependency names and the `root` setting.

**How it goes wrong:** Anything not on the list is let in and fails later: `less`, `stylus`, `unocss`, `vite-svg-loader`, `rollup-plugin-*`, `@vitejs/plugin-vue-jsx`, a backend not named express/fastify/koa/hono, a config with `server.proxy`. The two copies can drift.

**Fix:** Turn the rule round: allow only a known short list of plugins (@vitejs/plugin-react, plugin-vue, the Svelte plugin) and a config that uses nothing beyond what the server understands; everything else goes to the sealed lane. Keep the list in one data file both apps read.

### 12. Smaller faults in how packages' own files are served

**Severity:** low (read once) · **Where:** `src/tab/server.ts:328`

**What the code says:** 328: packageFile() only checks the file is somewhere inside the store, not inside the named package, so `/__pkg__/<pkg>/..%2f..` reaches any stored file including `.npm-cache`. 345-350: a package's `.scss` is sent as if it were CSS, uncompiled. 295-298: a stylesheet imported from inside a package's code is injected without fixing its `url(...)` addresses. 249: only svg/png/jpg/gif/woff/woff2/ttf have a loader, so a package importing .jpeg, .webp, .wasm or .mp3 fails its whole bundle. 134: Svelte is called with Svelte 5 options (`generate: 'client'`), which Svelte 4 rejects (from Svelte's documentation, not run). 30: tsconfig files with /* */ comments fail to parse and their aliases are lost. 160: a JSON import gives only a default export.

**How it goes wrong:** Fonts of a component library missing; a Svelte 4 project fails on its first component; `import { version } from './package.json'` fails in the browser.

**Fix:** Check the file is under `<store>/v2/<pkg>/node_modules/<pkg>`; add the missing loaders; pick Svelte options by the installed major version; use a real JSONC parser.

### 13. The shared store only grows; leftovers are never removed

**Severity:** low (read once) · **Where:** `src/tab/server.ts:216`

**What the code says:** 216: `.tmp-<pid>-<hash>` folders are removed only on the paths at 230 and 232; a trial stopped mid-install (stopRun sends SIGKILL, src/native.ts:308-310) leaves them. `tabStore` is referenced only at src/native.ts:200-216; nothing in src/ prunes it. The bundle cache key includes the full list of the project's dependency names (309), so nearly every project writes its own set of bundle files.

**How it goes wrong:** Disk use rises with every repository tried and never falls; a repository listing very large packages fills the disk, with no limit.

**Fix:** Remove `.tmp-*` at app start; keep a size cap with least-recently-used removal, done by the app outside the seal.

### 14. Request text can be passed to npm as an option; report endpoint is unbounded

**Severity:** low (read once) · **Where:** `src/tab/server.ts:223`

**What the code says:** 223: `want` is the last npm argument and, for a name not in dependencies, is the text after `/__esm__/` (344, 199). A name beginning with `--` is read by npm as an option. 341: every distinct text posted to `/__report` is kept in a Set and written to the log, with no limit on how many.

**How it goes wrong:** `/__esm__/--ignore-scripts=false` reaches npm as an option. With only one argument under control and no package named I found no harmful use, but it is one change away from one. A page can fill memory and the log by posting many different reports.

**Fix:** Validate names against npm's package-name rule before anything else; put `--` before the package argument; cap the number of problems kept.

## What to do, in order

1. First, close the two critical holes: accept only plain version ranges and only names listed in the project's package.json; stop loading package code with require() (use cjs-module-lexer or rewrite named imports as Vite does); make the store read-only to the tab server.
2. Move fetching and bundling out of the long-lived server into a short sealed helper that writes to a private staging folder; let the app, outside the seal, place results in the store under exact name@version plus the registry hash. A folder's name must say exactly what is inside it.
3. Resolve exact versions per project (lock file if present, else a lock-only resolve) and bundle all of a project's package imports in one esbuild run with shared chunks, cached by the hash of that resolved set. This is Vite's pattern and removes the duplicate-internals and mismatched-version problems together.
4. Ship sass, the Vue compiler and the Svelte compiler with the app at fixed versions instead of loading whatever version a repository names.
5. Put the URL parsing inside the try; add a per-trial secret or Host check so other websites cannot drive the server.
6. Replace the block list with an allow list (known plugins, a config using only root/publicDir/one alias), kept in one file both apps read; detect CSS Modules, Less, Stylus, define, proxy and send those to the sealed lane.
7. Before saying 'running', have the app load the page's entry module and read /__problems; show those lines on the trial. Correct the note to: the repository's own files are not run on this Mac; its packages are prepared here, sealed.
8. Add an automated test that starts the server on a fixture with a pre-filled store and checks the points above, including the refusals.
9. On the choice of pattern for a small team: Vite's own way (install, then run the project's config and plugins) is the most faithful but executes repository code, which Coolimac's sealed lane already does; the tab lane should not try to re-create Vite feature by feature. esm.sh's way (packages built elsewhere, addressed by exact version, nothing from the package runs on this Mac) is the better pattern for the package half of this file and can be self-hosted or copied in design. WebContainers gives the highest fidelity with nothing on the Mac but needs a paid licence for commercial production use (checked today) and its Safari support was not confirmed, which conflicts with this project's Safari-only rule. Recommended: keep the tab lane narrow (plain Vite + React/Vue/Svelte, no plugins), give it the exact-version store described above, and send everything else to the sealed lane that runs real Vite.

## Not checked

- Nothing was run: no test, no server, no install. Every statement that a kind of project 'fails' or 'renders unstyled' is from reading the code, not from seeing it.
- The alias attack (`"react": "npm:other@18.3.1"`) was not executed; it rests on the code at src/tab/server.ts:201-219 and npm's documented alias syntax.
- Whether npm, inside the seal, can install from a GitHub short form (needs git through the proxy) was not tested.
- That npm ignores the repository's .npmrc when --prefix is given was read in npm 11.20.0's source on this Mac (@npmcli/config/lib/index.js:697-699), not run; other npm versions were not read.
- React 19's refusal to run with different react and react-dom releases, and Svelte 4 rejecting `generate: 'client'`, are from my knowledge of those libraries, not checked today.
- The native app's built server.mjs inside native/build/Coolimac.app was not opened; I read only the build script lines that produce it (scripts/build-native.ts:38-45) and the Swift lines that start it (Engine.swift:307-314, 351, 380).
- The rest of native/Sources/Coolimac/Detect.swift's fitsTab beyond the lines shown, and whether the Swift and TypeScript block lists are character-for-character identical, were compared by eye only.
- The seal itself (what a sealed process can read elsewhere on the disk) and the proxy's address checks (src/relay.ts) belong to other areas and were not audited here.
- The owner's `compiler` project (glasspane.ts), which this file says it follows, was not read.
- Comparison facts checked on the web today: Vite pre-bundles dependencies in one pass, caches in node_modules/.vite, and rebuilds when the lock file or config changes (vite.dev/guide/dep-pre-bundling); esm.sh builds npm packages into browser modules with the version in the address and `?deps`/`?external` options (github.com/esm-dev/esm.sh); WebContainers needs a paid licence for production use in a for-profit setting (webcontainers.io/enterprise, developer.stackblitz.com). Not confirmed today: WebContainers' Safari support and its need for cross-origin isolation headers; current esm.sh self-hosting steps.
