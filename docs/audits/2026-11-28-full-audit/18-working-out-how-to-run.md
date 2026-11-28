# Audit of 28 November 2026 — Working out how to run a repository (src/detect.ts and its Swift twin), and the run-rate

Read by one background reader, from the code and files, with nothing run unless it says so. A finding marked "held" was read again by a second reader who tried to knock it down; "lowered" and "not upheld" are that reader's verdicts. Findings without a mark were read once.

**Grade as it stood:** C+ as it stands: honest, sealed, and good at explaining refusals, but a first-match chain of hand-grown regular expressions with no version provisioning except Python, no settings/keys, no monorepo handling, and a run-rate that is recorded by hand and only 24-29% verified on a favourable sample.

## What this area is

This is the part that looks at a downloaded repository and decides what it is and which commands will install and start it. It runs nothing itself; it only reads files and hands back a plan (install command, start command, kind: page, server, tool, or browser tab). The plan is then run inside the seal by other code.

How it decides (read in /Users/alchemy/Projects/coolify-macos/src/detect.ts, all 324 lines): a `gittube.json` in the repository wins. Otherwise PHP and Rails apps are turned away, then it tries Node (any package.json), then Python, then Go, then Rust, then a plain index.html, and finally says "Docker only" or "no known way". Inside each language it uses hand-written rules: script names in package.json, lock files to pick npm/pnpm/yarn/bun, text searches in Python and Go source for web-server words, and a list of Rust crate names. The rules were grown one real failure at a time; the plan document lists 27 faults, and by my count about half were in this planning step.

The run-rate, counted by me from the plan's tables for the thirty-four repositories: 8 opened a page that someone actually looked at or read (24%), plus 1 more only after a command was typed by hand; 5 read "Running" but their page was never looked at; 7 were left as "ready to type to", of which only 1 was actually typed to; 5 were turned away or stopped with a plain reason; 6 failed; 2 are unknown. The document's own looser count is 21 of 34 (62%). The largest single cause of failure is "not looked into" (6 of 34). The sample is also favourable: the document says these come from the owner's list of repositories GitTube already runs.

What is missing is mostly not cleverness but four plain things: giving each project the language version it asks for (done for Python only), a place to supply settings and keys and remember a start command that worked, choosing the right folder in a many-project repository, and an automatic, repeatable measurement of the run-rate. The app also keeps two hand-written copies of all these rules, one in TypeScript and one in Swift.

Not run by me: no test, build or app was started; everything here is from reading files and six vendor documentation pages fetched today.

## Done well

- Detection runs nothing: detect.ts only reads files and returns strings (src/detect.ts:1-2); every command it produces is run under sandbox-exec (src/native.ts:240). A wrong or hostile plan therefore has the same reach as the repository's own code, no more.
- Refusals are specific and in plain words: desktop apps (detect.ts:107, 270-272), PHP and Rails (310-311), missing tool (312-316), Docker-only (322). Turning away quickly with the true reason is worth as much as running.
- Observation rescues wrong guesses: a program that ignores $PORT is found by looking at the ports it actually opened (src/tryrepo.ts:169-170); a Go/Rust program that exits is reclassified as a tool (tryrepo.ts:205); a start command that never listens is demoted after 2.5 minutes (tryrepo.ts:180-187). This makes the brittle port-flag rules much less important than they look.
- Python version choice is the right pattern: .python-version, runtime.txt, the requires-python upper bound, else 3.12, fetched once by uv (detect.ts:146-151, 160). It should be copied for Node, Go and Rust.
- The Go `//go:embed` rule (detect.ts:230-256) is a real planner step: it finds a missing embedded folder, walks up to the front-end project that builds it and builds that first, and checks the folder name against `^[\w./-]+$` before putting it in a shell command (line 250).
- A parity test holds the Swift and TypeScript planners to identical output over about 55 small folders times 4 tool sets (test/native-app.test.ts:26-100).
- The plan document records failures honestly, including 'not looked into', 'unknown' and 'the record of this batch is less clean' (docs/plans/2026-11-28-three-projects-two-apps.md:93-106). That honesty is what made this taxonomy possible.
- A repository-owned override exists (`gittube.json`, detect.ts:285-303) and a person can start with a command of their own (tryrepo.ts:454-470). These are the seeds of the recipe design recommended below.

## Findings

### 1. The run-rate is not measured; the recorded figure overstates what was seen working

**Severity:** high (not upheld as stated; second reader: medium) · **Where:** `docs/plans/2026-11-28-three-projects-two-apps.md:106`

**What the code says:** Line 91: 'twenty run or are ready to type to'. But lines 70, 89, 97 say of five 'Running' repositories that 'their pages were not looked at'; lines 55, 62-63, 71, 87-88 list six 'ready to type to' with no command typed; line 104 'not read clearly; unknown'; line 93 'some rows were read out of step'. scripts/prove-real.ts:13 takes repository names from the command line; there is no stored list with expected outcomes.

**How it goes wrong:** My count from the tables, 34 repositories: page seen or read, automatically 8 (Solar-System-3D, ProjectForecaster, demo-uber-nyc-pickups, podinfo, shadcn-admin, uptime-kuma, excalidraw, new-api) = 24%; page only after a hand-typed command 1 (glance) = 3%; tool actually typed to 1 (lazygit) = 3%; 'Running' but page never looked at 5 = 15%; 'ready' but never typed to 6 = 18% (yt-dlp, caddy, Fabric, changedetection.io, frp, smolcoder); turned away as desktop apps 3 = 9%; stopped with a plain reason 2 = 6% (three.ws, vaultwarden); failed 6 = 18%; unknown 2 = 6%. Any change to a rule can silently break a repository that ran before (fault 26 did exactly this to shadcn-admin, line 136) and nothing would report it.

**Fix:** Smallest: a checked-in file listing the 34 repositories at a pinned commit with the expected outcome (kind, and for servers 'HTTP 200 and a non-empty title'), and a script that runs them all and prints a table and a percentage. Long-term: that set grows with every repository the owner tries, and the percentage is the number every detection change is judged by.

**Second reader:** Verdict: the facts are confirmed, but "high" is overstated; medium is right. Checked by reading only; nothing was run.

Read: /Users/alchemy/Projects/coolify-macos/docs/plans/2026-11-28-three-projects-two-apps.md lines 1-145, /Users/alchemy/Projects/coolify-macos/scripts/prove-real.ts in full, package.json scripts, and a grep of the project for the repository names.

CONFIRMED
- The reviewer's 34-repository tally adds up from the tables (lines 43-47, 53-56, 62-64, 70-80, 86-89, 97-104): 8 + 1 + 1 + 5 + 6 + 3 + 2 + 6 + 2 = 34. frp appears in two tables and is counted once.
- Plan lines 91 and 106 say "twenty run or are ready to type to". That twenty includes:
  - four that read Running with no page looked at (line 70, three repositories; line 89, OpenBot, whose own output showed connection errors);
  - six "ready to type to" with nothing typed (lines 55, 62, 63, 71, 87, 88; line 58 says "nothing was typed to them");
  - frp, which "stops when started bare" (line 87).
- Line 93 says rows were "read out of step"; line 104 says two are "unknown".
- No stored list with expected outcomes exists. scripts/prove-real.ts:13 takes names from the command line. The grep found the real repository names only in docs, comments in src/detect.ts and Detect.swift, one synthetic fixture (test/native-app.test.ts:48) and an old compose template. The "test" script in package.json runs test/*.test.ts only, so no real repository is re-run.
- Line 136 (fault 26) confirms a rule change broke shadcn-admin, and it was caught only by re-running it by hand.
- Additional support the reviewer did not cite: prove-real.ts:79-80 counts "Ready: type to it" as "ran", and counts a Running page as "ran" when it has any title or body text, so an error page would count.

WHY NOT HIGH
- The plan does not hide the gaps. Every caveat the reviewer cites is written in the plan's own rows, and the summary wording "run or are ready to type to" is literally true of the states read. The fault is a summary that lumps states together and gives no "page actually seen" figure.
- Rule regressions are partly covered: test/detect.test.ts, test/native-app.test.ts and test/tryrepo-native.test.ts (12, 12 and 13 tests) hold detection decisions on fixtures and hold the two apps to the same decisions (plan line 131). "Nothing would report it" is true only for behaviour on real repositories (install, build, start).
- This is a measurement gap, not a code defect. It does not meet the task's definition of high as stated; it becomes a blocker only when a run-rate is promised to other people.

SMALL INACCURACIES IN THE FINDING
- Line 97 (agent-office) says only "ran (window read Running)"; it does not carry the words "their pages were not looked at". That the page was not looked at is inferred.
- new-api is counted as "page seen", but line 86 says only that its own output shows it serving. An untracked docs/proof/real-QuantumNous-new-api.png exists; I did not open it.
- The finding is filed under "detect", but it concerns the proof record and proof script, not the detection code.

WORTH KEEPING
The plan records per row how each result was observed ("picture looked at", "window text read", "not looked into", "unknown").

### 2. Any package.json makes it a Node project; the language chain is first-match with no scoring

**Severity:** high (held, lowered to medium) · **Where:** `src/detect.ts:317`

**What the code says:** detect.ts:317 `need(detectNode(...)) ?? need(detectPython(...)) ?? need(detectGo(...)) ?? need(detectRust(dir))`. detectNode returns null only when package.json is absent (61-62) or when there is an index.html and nothing else (136); otherwise it ends at line 137: 'A Node project with nothing to start ... hint: ls'. Only PHP and Rails are special-cased ahead of it (310-311).

**How it goes wrong:** A Go, Rust, Python or Django repository that keeps a package.json at the top for formatting, release tooling, docs or front-end assets is planned as Node: `npm install`, then either a wrong script or 'nothing to start', and its real program is never built. The same shape one level down: a Go repository with a setup.py or main.py helper is planned as Python (153-157). (The code path is verified; I did not run a repository through it.)

**Fix:** Smallest: have every detector return a plan plus a confidence (does it have a start/dev script or bin? a main package? a web framework?) and pick the strongest instead of the first; a Node plan that ends at 'nothing to start' must lose to a Go/Rust/Python plan that found a program. Long-term: providers that can combine (Node as a build step of a Go/Python app is already done for go:embed; generalise it).

**Second reader:** The code path holds as stated; I rate it medium, not high. Checked by reading /Users/alchemy/Projects/coolify-macos/src/detect.ts in full and the two callers in /Users/alchemy/Projects/coolify-macos/src/tryrepo.ts (131, 463). Nothing was run.

Confirmed:
- detect.ts:317 is a first-match chain: `need(detectNode) ?? need(detectPython) ?? need(detectGo) ?? need(detectRust)`. There is no scoring and no look at go.mod, Cargo.toml, pyproject.toml or manage.py before Node is chosen.
- detectNode (60-138) returns null in only two places: no package.json (62), or no scripts/bin/entry file but an index.html (136). Every other path returns a plan, ending at 137 with "A Node project with nothing to start", hint `ls`.
- So a Go, Rust or Django repository with a top-level package.json gets `npm install` plus whichever of start/dev/serve/preview/build exists (124-128), or the line 137 dead end. Its real program is never built.
- Only PHP and Rails are turned away ahead of the chain (310-311).
- The Python case holds too: detectPython returns non-null for a lone setup.py or main.py/app.py/run.py/server.py/manage.py (156-157), ahead of Go and Rust.
- The native app has the same chain at /Users/alchemy/Projects/coolify-macos/native/Sources/Coolimac/Detect.swift:367, so both apps share it.

Two details the finding left out, both making it slightly worse:
- `need` (312-316) turns a plan into "It needs Node, which is not installed" when the tool is missing. That is non-null, so it also stops the chain: a Go repository with a stray package.json on a Mac without Node is refused outright.
- detectNode can also return a Tauri refusal (107), which likewise ends the chain.

Partial mitigations in the code:
- A repository's own gittube.json start command overrides detection (296-302), though the install step still comes from the wrongly chosen stack unless the file also gives one.
- A person can restart a trial with their own command (tryrepo.ts:458-466), but that plan has `install: null`, so the Go or Rust build still does not happen unless they type it themselves.
- A package.json in a subfolder (e.g. web/) does not trigger this; only the top level is read (61).

Why medium: the result is a wrong plan and a failed or useless trial for that one repository. It has no effect outside the trial folder, loses no data, and does not by itself block serving other people. It is a real and common misdetection, since mixed repositories with a top-level package.json are ordinary.

Not checked: no test in test/ covers a mixed top-level case (my grep for package.json alongside go.mod/Cargo/pyproject in test/*.test.ts found only the subfolder web/package.json case at test/native-app.test.ts:40). I did not read `projectOf` to see whether a subfolder can be chosen as the project.

### 3. Only Python gets the version a project asks for; Node, Go and Rust use whatever the Mac has

**Severity:** high (held, lowered to medium) · **Where:** `src/detect.ts:146`

**What the code says:** pythonFor (146-151) is the only version logic. A search of src/detect.ts, src/native.ts, src/tryrepo.ts, Detect.swift and Engine.swift for nvmrc, engines, tool-versions, rust-toolchain, mise found nothing. src/native.ts:149 sets `GOTOOLCHAIN: 'local'`, which forbids Go fetching the version go.mod asks for. src/tryrepo.ts:58-61 only reports a missing Rust version ('Coolimac does not install Rust versions').

**How it goes wrong:** Two of the 34 are this cause directly: vaultwarden (asks for Rust 1.100.0, plan line 75) and Doodle3D-Transform (old native module will not build on Node 26, plan line 76). Fault 5 was the same cause for Python before uv was used. As Go projects raise their `go` line past the installed Go, they will fail with a Go message that plainReason (tryrepo.ts:56-63) has no pattern for. A Mac whose single Node is very new breaks older Node projects with native modules; this gets worse with every Node release.

**Fix:** Smallest: read .nvmrc, .node-version and engines.node; read rust-toolchain(.toml); read go.mod's go/toolchain line; fetch that version once into a shared store inside the app's data folder (as is done for Python at native.ts:216, UV_PYTHON_INSTALL_DIR) and put it first on PATH. mise does exactly this from the same files (read today: mise.jdx.dev/dev-tools/versions.html lists .nvmrc, .node-version, package.json for node; rust-toolchain.toml; go.mod/go.work toolchain line; .python-version) and Railpack uses mise for it with the order engines.node, .nvmrc, .node-version, .tool-versions, default LTS (railpack.com/languages/node). Shipping mise and letting it resolve and install versions is far less code than writing four installers. For Node with no stated version, default to the current LTS rather than the newest.

**Second reader:** The facts hold; the severity is overstated (medium, not high), and the Rust wording is slightly off. Checked by reading code and the plan only; nothing was run.

**Confirmed**
- `/Users/alchemy/Projects/coolify-macos/src/detect.ts:146-151`: `pythonFor` is the only code that chooses a language version. It reads `.python-version`, `runtime.txt` and the upper bound of `requires-python`, else 3.12. It is used only when `uv` is installed (line 160); without `uv` the plan is plain `python3 -m venv`.
- The Swift twin is `/Users/alchemy/Projects/coolify-macos/native/Sources/Coolimac/Detect.swift:168-189`.
- My own grep of `src/detect.ts`, `src/native.ts`, `src/tryrepo.ts`, `Detect.swift`, `Engine.swift` and `Trials.swift` for nvmrc, engines, tool-versions, rust-toolchain, mise, volta and node-version found nothing.
- The only Node-side reading is `packageManager` (`src/detect.ts:76-79`), which picks the package tool, not the Node version.
- `go.mod` is read only for existence and the module name (`src/detect.ts:220, 227`).
- `GOTOOLCHAIN: 'local'` is at `src/native.ts:149` and `Engine.swift:218`.
- `plainReason` (`src/tryrepo.ts:56-63`) has two patterns only: EBADPLATFORM/notsup and the Rust toolchain one. There is none for a Go version message or a Node native-module build failure. `Trials.swift:91-93` is the same.
- `/Users/alchemy/Projects/coolify-macos/docs/plans/2026-11-28-three-projects-two-apps.md` line 75 (vaultwarden, Rust 1.100.0), line 76 (Doodle3D-Transform, leveldown 5 on Node 26), line 106 (thirty-four tried) and line 112 (fault 5, Python) all read as cited.

**Inaccurate in the finding**
- Rust does not simply "use whatever the Mac has". `src/native.ts:88` and `:153` pass the real `~/.rustup` into the seal as `RUSTUP_HOME`, so rustup's own `rust-toolchain` handling picks the requested version when it is already installed. What is missing is installing an absent one. The error pattern "could not create temp file .*rustup" at `tryrepo.ts:58` suggests the folder is not writable inside the seal; that is inferred, I did not read the seal profile.
- Node is whichever `node` `toolPath` finds first (`src/native.ts:72-76, 138`); there is no per-project choice.

**Why medium, not high**
- It is 2 of 34 recorded repositories, and one of those (vaultwarden) is already stopped with a plain reason and the command to fix it.
- It is a compatibility gap with a clean failure, not a safety or data defect, and it does not by itself block serving other people.
- `GOTOOLCHAIN=local` is a deliberate choice that stops Go downloading toolchains; the cost is only a raw Go message with no plain wording.
- The Go and "worse with every Node release" scenarios are predictions; the plan records no Go failure of this kind.

### 4. No way to give a project its settings, keys or services, and a start command that worked is not remembered

**Severity:** high (not upheld as stated; second reader: medium) · **Where:** `src/tryrepo.ts:464`

**What the code says:** The Trial record has no field for a start command or environment (src/types.ts:353-381). wakeTrial builds the plan from `command` only for that one call (tryrepo.ts:464) and stores it only as text in `why` (466); without a command it re-detects (463). src/catalog.ts contains no 'command'. sealedEnv (native.ts:140-155) passes a fixed set; the only project variables are DATABASE_URL and SQLITE_PATH for SQLite (native.ts:216). No code reads .env.example.

**How it goes wrong:** glance ran only with `--config docs/glance.yml` typed by hand (plan line 56); frp 'stops when started bare because it wants a settings file' (87); OpenBot 'shows connection errors from services it expects' (89). After sleep, an app restart, or the automatic restart of something online (tryrepo.ts:247, 532), wakeTrial is called without the command, so glance would be started bare again and fail; the owner's fix is lost. Any project needing an API key cannot be given one.

**Fix:** Smallest: store `start`, `install` and an `env` map on the trial and in the catalog, and have wakeTrial and settleTrialsAtStart use them. Then read .env.example / .env.sample to show the owner which names the project expects (values typed by him, kept outside the trial folder, injected at start). Long-term: this stored record is the 'recipe' in the recommendations.

**Second reader:** Overstated: half of the finding is confirmed, half is wrong. All of it was checked by reading the code; nothing was run.

CONFIRMED (web app): a start command that worked is not remembered.
- /Users/alchemy/Projects/coolify-macos/src/types.ts:353-381 — the Trial record has no field for a start command or for environment variables.
- /Users/alchemy/Projects/coolify-macos/src/tryrepo.ts:464 — wakeTrial builds the plan from `command` for that one call only; without a command it uses the fresh detect() result from line 463.
- src/tryrepo.ts:466 — the command is saved only as text inside `why` ("Started with a command of your own: ...") and `kind: 'server'`. Nothing reads it back.
- Every automatic path calls wakeTrial without a command: the restart of an online program that stopped (src/tryrepo.ts:247), the restart of online trials at app start (src/tryrepo.ts:532), and the Wake button, which posts an empty body (/Users/alchemy/Projects/coolify-macos/ui/app.ts:330; src/web.ts:256 passes undefined).
- So a trial started with `./.coolimac-app --config docs/glance.yml` and then put online is started bare after a crash or app restart, or gets 422 "There is nothing to start for it" if detection gives no start command. At line 247 that error is swallowed by `.catch(() => undefined)`, leaving the trial "asleep" with a note saying it is being started again.
- The plan file lines 56, 87 and 89 (/Users/alchemy/Projects/coolify-macos/docs/plans/2026-11-28-three-projects-two-apps.md) say what the finding quotes.
- sealedEnv (src/native.ts:137-155) is a fixed set; the only project variables added are DATABASE_URL and SQLITE_PATH (src/native.ts:216). A grep of src/detect.ts, src/native.ts, src/tryrepo.ts and src/tab found no reader of .env.example. src/catalog.ts has no "command".

WRONG: "No way to give a project its settings, keys or services" and "any project needing an API key cannot be given one".
- The start command runs as `/bin/sh -c <command>` (src/native.ts:240), up to 2000 characters (src/tryrepo.ts:459), so `API_KEY=... npm start` typed into "Start with a command" (ui/app.ts:320) sets variables. It is lost on the next wake, as above.
- The Files editor can create or overwrite any text file inside the project, including a new `.env` or settings file: writeTrialFile (src/tryrepo.ts:406-409) calls trialFile with mustExist=false (391-401), reached at src/web.ts:247. That file stays on disk across sleep and restart, so a project that reads its own .env or a default-named settings file can be given keys durably.
- The sealed terminal (src/tryrepo.ts:491-495) is a third route.
- What is true is that there is no dedicated settings/keys screen and no stored per-trial environment. "Services" (a Postgres, a Redis) do have no route other than SQLite; I did not look for one beyond the env code above.

NOT THE SAME IN THE NATIVE APP: the finding cites only the web code. In /Users/alchemy/Projects/coolify-macos/native/Sources/Coolimac/Trials.swift:257-258, wake(command:) writes the command into the trial's stored plan (`$0.plan?.start = command; $0.plan?.kind = "server"`), and a later plain wake uses plan.start (line 259). So the native app does remember it while it is open. I did not check whether that plan is saved to disk across a native app restart.

Severity: medium, not high. It is a functional gap with workarounds, with no effect outside the trial folder and no data loss. The real bite is narrow: in the web app, an online trial that needed a custom command or inline variables comes back wrong or not at all after a crash or app restart, and the swallowed error at src/tryrepo.ts:247 leaves a misleading note. It would rise to high once other people are served, because their fix would silently vanish.

Worth keeping: the custom command runs under the same seal and install-free plan as a detected one (src/tryrepo.ts:464, 467), and writeTrialFile checks the real parent path and refuses links out of the project (src/tryrepo.ts:391-401).

### 5. The whole rule set is written twice by hand, in TypeScript and in Swift

**Severity:** high (read once) · **Where:** `native/Sources/Coolimac/Detect.swift:1`

**What the code says:** detect.ts:3 'The native app's Detect.swift follows this file rule for rule'. Detect.swift is 375 lines; `git diff --stat HEAD` shows the current uncommitted change is +5 lines in each file, i.e. every rule is typed twice. Fault 21 (plan line 131) was a divergence between the two. The parity test is skipped when the native app is not built (test/native-app.test.ts:89 `skip: !built`). detect.ts:3 names `test/plan-parity.test.ts`, which does not exist; the parity test is in test/native-app.test.ts.

**How it goes wrong:** Each new rule costs double and can differ subtly (regular-expression dialects differ between JavaScript and NSRegularExpression). On a machine without the built app, the parity test passes by being skipped. This is the main reason adding stacks is expensive.

**Fix:** Smallest: correct the comment and make a skipped parity test fail loudly in the check that precedes a commit. Long-term: move the rules into data (one JSON file of providers and patterns) read by a small interpreter in each language, or have the Swift app ask one shared planner program (the app already ships Node for the tab server) so there is a single implementation.

### 6. Monorepos and workspaces are not understood

**Severity:** medium (read once) · **Where:** `src/detect.ts:137`

**What the code says:** The only uses of 'workspace' are to keep a project out of the tab (detect.ts:53) and to choose pnpm (80). Lock files are looked for only in the folder being run (70-72, 80). A root with no start/dev/serve/build script ends at line 137, 'nothing to start', hint `ls`. Nothing reads pnpm-workspace.yaml packages, turbo.json, nx.json or apps/*. Go: no go.work; a main package outside the top or cmd/ gives 'A Go library' (225). Rust: `cargo run --release` with no `-p`/`--bin` (274).

**How it goes wrong:** Of the ten in the last batch, seven failed or are unknown (plan lines 100-104); the plan names dsh-browser and opencode as workspaces (line 135). Which of the others are workspaces I did not check (inferred as likely, not verified). A person who pastes `.../tree/main/apps/web` gets a subfolder whose lock file is at the repository top, so the package tool is guessed from the subfolder alone and installed there without the workspace. A Rust workspace with two programs makes `cargo run` stop asking which one (vendor behaviour, not run here); tryrepo.ts:205 then marks it 'ready' with the hint `./.coolimac-app --help`, a file that exists only for Go.

**Fix:** Smallest: when the root has no runnable script, list workspace members that do (apps/*, packages named web/app/site/docs, a member depending on next/vite) and pick one, running `pnpm --filter <name> dev` from the root; when a subfolder was pasted, walk up to the lock file and install there. For Rust read `[[bin]]`/default-run and pass `--bin`; fix the hint at tryrepo.ts:205 to `cargo run --release -- --help` for Rust. Long-term: the chosen member belongs in the stored recipe so the owner can change it. Railpack's order for Go (root, then first cmd/ entry, then first workspace module with main.go) and its Nx handling were read today as reference.

### 7. A pyproject.toml that is only tool settings makes the whole Python install fail

**Severity:** medium (read once) · **Where:** `src/detect.ts:164`

**What the code says:** detect.ts:164 `if (pyproject !== null || isFile(dir, 'setup.py')) steps.push(`${pip} -e . || ${pip} .`)`, joined with `&&` (165). The step is added for any pyproject.toml, whatever is in it.

**How it goes wrong:** Many application repositories have requirements.txt plus a pyproject.toml holding only linter settings and several top-level folders. requirements install succeeds, then both `pip install -e .` and `pip install .` fail, and the trial is marked failed though everything it needed was installed. (The command line is verified; that pip fails on such a folder is known tool behaviour, not run here.) Also unsupported: uv.lock (`uv sync`), poetry.lock, Pipfile, conda environment.yml, requirements in a subfolder, apps under src/ or app/ (candidates are top-level only, line 172), Flask app factories (188 needs `x = Flask(`).

**Fix:** Smallest: add the `-e .` step only when pyproject has `[project]` or `[build-system]` (or setup.py exists), and when requirements.txt was installed let that step fail without failing the install. Then: `uv sync` when uv.lock exists; look for the app object one level down. Railpack's Python page (read today) keys the package tool off uv.lock, poetry.lock, pdm.lock, Pipfile, requirements.txt and runs Django migrations before start.

### 8. Rust: a windowing crate anywhere within three folders turns the whole repository away

**Severity:** medium (read once) · **Where:** `src/detect.ts:268`

**What the code says:** detect.ts:267 collects every Cargo.toml to depth 3; 268 matches `^\s*(name\s*(=|\.workspace|\.version))` on any line in any section; 271-272 return 'desktop app' on the first hit from a list that includes `gtk`, `winit`, `sdl2`, `tauri`.

**How it goes wrong:** A command-line or web project with an optional GUI feature, a `[dev-dependencies]` or `[target.'cfg(...)'.dependencies]` entry, an examples/ crate, or a `[features]` line beginning `winit =` is refused as a desktop app. The same loose match marks a library that merely depends on `hyper` (via an HTTP client) as a web server (269, 274); that case is softened later by tryrepo.ts:205.

**Fix:** Smallest: only count a crate when it sits under `[dependencies]` of the package that will be run, and not marked `optional = true`. Long-term: parse TOML properly (a small parser in both languages, or one shared planner) instead of line patterns.

### 9. Node: a `start` script always forces a build first, with no fallback, and CI=true is set

**Severity:** medium (read once) · **Where:** `src/detect.ts:124`

**What the code says:** detect.ts:124 passes build=true unless prestart/postinstall/prepare mention build; 121 then makes install `${install} && ${run('build')}`. The `build-only` fallback exists only in the Go-embed branch (248), not here. src/native.ts:145 sets `CI: 'true'` for every sealed program.

**How it goes wrong:** A project whose `start` is a dev server (`vite`, `react-scripts start`, `nodemon`) is made to pass a full production build first. If that build fails on a type-check (fault 23, plan line 133, was exactly this) the trial fails although the dev server would have run. Create-React-App builds treat warnings as errors when CI is set (vendor behaviour, from memory, not checked today). It also adds minutes to every such run.

**Fix:** Smallest: build before `start` only when the start script cannot work without it (`next start`, `node dist/...`, `node build/...`, `serve`/`preview`), and if the build fails and a `dev` script exists, fall back to it and say so. Consider not setting CI for the build step.

### 10. Signals that already say how to run are ignored: Procfile, Makefile, devcontainer.json, Dockerfile, compose, README

**Severity:** medium (read once) · **Where:** `src/detect.ts:322`

**What the code says:** A search of detect.ts, native.ts, tryrepo.ts and both Swift files for Procfile, Makefile, devcontainer found nothing. Dockerfile and compose files are only tested for existence, to produce the refusal at detect.ts:322. No code reads README for commands.

**How it goes wrong:** A repository in an unsupported language with a two-line Procfile, or a Go project whose build is `make build` with generated code, or a project whose devcontainer.json states `postCreateCommand` and `forwardPorts`, is refused or mis-planned although the answer is written in it. Every Java, .NET, Deno, Elixir, Ruby (non-Rails), Hugo/Jekyll/MkDocs repository ends at line 322 or 323.

**Fix:** In order of value per line of code: (1) Procfile `web:` line as the start command (format read today at devcenter.heroku.com/articles/procfile: `<type>: <command>`, web is the HTTP one). (2) devcontainer.json: postCreateCommand as install, forwardPorts as the port to watch (containers.dev reference read today). (3) Dockerfile, read not executed: take the version from `FROM node:20`/`python:3.11`/`golang:1.22`, `ENV` lines as default environment, `EXPOSE` as the port, the last `CMD`/`ENTRYPOINT` as the start candidate, and `RUN` lines that call npm/pnpm/pip/go/cargo as install/build candidates; drop apt/apk lines and report them as 'needs system packages: ...'. This can raise the rate for projects whose Dockerfile only wraps an ordinary Node/Python/Go program; it cannot run images that depend on Linux packages or paths, and multi-stage files need the final stage only. (4) compose: do not run it; read `services` to say exactly what is needed ('needs Postgres and Redis') instead of the generic refusal. (5) Makefile: too free-form for rules; give it to the AI planner.

### 11. The download is a branch tarball: no submodules, no Git LFS files, no tags or commits

**Severity:** medium (read once) · **Where:** `src/native.ts:33`

**What the code says:** native.ts:33 fetches `${githubDownloads()}/${owner}/${repo}/tar.gz/refs/heads/${encodeURIComponent(branch)}`. parseRepoUrl captures the branch as `[^/?#]+` (tryrepo.ts:29). No code reads .gitmodules or .gitattributes.

**How it goes wrong:** A repository with submodules arrives with those folders empty and its build fails with a missing-file message that looks like the project's fault. LFS-tracked assets arrive as small text pointers; the page runs but models/images are broken. A `/tree/v1.2.3/` (tag) or commit address is asked for as a branch and answers 404; a branch name containing `/` cannot be pasted. Because no commit is recorded, the same repository can behave differently tomorrow, which also undermines any regression set.

**Fix:** Smallest: ask GitHub's API for the commit the branch points to, download by commit, store the commit on the trial; if .gitmodules exists, fetch each submodule's tarball at its recorded commit into place; if .gitattributes mentions `filter=lfs`, say so plainly. Long-term: accept tags and commits in the address.

### 12. Detection reads repository files of any size, synchronously, in the app's own process

**Severity:** medium (read once) · **Where:** `src/detect.ts:217`

**What the code says:** `read` (detect.ts:28) and `anySource` (217) use readFileSync on whole files; `sources` allows up to 400 files (202). detect is called directly in the server's run() (tryrepo.ts:131). download (native.ts:30-45) has a 120-second limit but no size limit. Patterns with overlapping repeats run over that text, e.g. `/^module\s+\S*?([^/\s]+)\s*$/m` (227).

**How it goes wrong:** A repository crafted with very large .go or Cargo.toml files, or a go.mod with one enormous line, makes the web app stop answering every user while it reads and matches, or exhausts memory. This affects availability only, not the owner's files. (Reasoned from the code; I did not time it.) It matters once other people can paste addresses.

**Fix:** Smallest: read at most the first 256 KB of any file in detect.ts, cap the unpacked size and file count in download, and run detect in a worker with a time limit. Long-term: run the planner itself inside the seal.

### 13. Failures are explained for two causes only; the rest are raw last lines

**Severity:** medium (read once) · **Where:** `src/tryrepo.ts:56`

**What the code says:** plainReason (tryrepo.ts:56-63) recognises EBADPLATFORM/notsup and a missing Rust toolchain. Everything else becomes 'Installing failed (exit code N). The last thing it printed: ...' (152, 206).

**How it goes wrong:** Six of 34 failures were 'not looked into' (plan lines 101-104) because the cause was not captured in a form anyone could read later. Without a cause label per failure, the taxonomy has to be rebuilt by hand each time, and the owner, who cannot read build output, sees noise.

**Fix:** Smallest: a table of patterns to labels (Node too new for a native module: `node-gyp`/`gyp ERR`; Go version: `requires go >=`; missing env: `is not set`/`Missing required environment`; connection refused to 5432/6379/27017 = 'needs Postgres/Redis/MongoDB'; `command not found: X`; 401/403 from a registry; out of memory), stored as a field on the trial. The regression set then reports shares per label automatically. This is also where an AI reader is cheap and safe: it reads the log and outputs one label from a fixed list.

### 14. Package-tool handling is the largest fault source and still has gaps

**Severity:** medium (read once) · **Where:** `src/detect.ts:79`

**What the code says:** Seven of the 27 faults are package-tool behaviour (1, 3, 7, 17, 19, 25, 26; plan lines 110-136). detect.ts:79 reads only the tool's name from `packageManager`, not its version; 84 installs the latest with `npm install -g ... ${pm}`; line 70-72 never consults `.yarnrc.yml`. PNPM_INSTALL (44) carries three pnpm settings whose names changed between pnpm versions (fault 26).

**How it goes wrong:** A project pinned to yarn 4 gets yarn 1 from npm (the npm package named `yarn` is the classic line; vendor fact from memory, not checked today), which cannot read a Berry lock file. A project pinned to an older pnpm gets the newest, with different defaults, which is how fault 7 and fault 26 arose. Every pnpm release can break the hard-coded flags.

**Fix:** Smallest: capture the version from `packageManager` and install `pnpm@<that>` / use `.yarnrc.yml`+yarnPath for Berry. Long-term: let mise or corepack-style logic provide the exact tool version (Railpack's order, read today: packageManager field, then lock files including .yarnrc.yml for Berry, then engines, then npm).

### 15. Small defects in detect.ts

**Severity:** low (read once) · **Where:** `src/detect.ts:108`

**What the code says:** (a) `uses` is defined at 108 and never called. (b) 135 `start: `node ${entry}`` puts package.json's `main` unquoted into a shell line; 228 does the same with a cmd/ folder name. (c) manifest (285-293): a gittube.json with only `install` is ignored (298 requires `start`), and the result is always kind 'server' (301). (d) `read`/`isFile` follow links (28-30), so a repository file that is a link to a file elsewhere on the Mac is read by the unsealed app; what can come back out is limited to a name or path fragment placed in `hint`/`why` (130-132). (e) Tauri is recognised only in the first of start/dev/serve/preview (106-107). (f) fitsTab's block list (50) is a fixed list of package names that will age.

**How it goes wrong:** (b) a `main` with a space fails to start; with shell characters it runs extra commands, but inside the seal, where the repository's own code already runs, so nothing is gained. (d) a hostile repository could learn a `bin` name from a package.json elsewhere on the Mac; small, but it is outside the trial folder.

**Fix:** Delete `uses`; single-quote file names put into commands; refuse to read a detection file whose real path is outside the project folder (projectOf already does this for the folder itself, tryrepo.ts:95-100); accept an install-only manifest.

## What to do, in order

1. 1. Measure first. Check in a list of the 34 repositories, each pinned to a commit, with the expected outcome, and one script that runs them all inside the seal and prints: verified page (HTTP 200, non-empty title, screenshot saved), verified tool (`--help` exits 0), turned away (with reason), failed (with a cause label). No rule change is accepted if the number drops. Add every repository the owner tries. This is the least code and the precondition for everything else.
2. 2. Make the plan a stored, editable record (a 'recipe'), not something recomputed each time: {commit, folder, provider, versions, install steps, build steps, start, env names, port, kind, source of each field}. Order of authority: the owner's approved recipe for that repository, then the repository's own gittube.json, then signals in the repository (Procfile, devcontainer.json, Dockerfile read for hints), then providers, then the AI planner's proposal. Railpack's railpack.json (provider, packages, steps, deploy.startCommand; read today) and Nixpacks' saved JSON plan are the model; copy the shape, not the container parts. This fixes the lost start command, gives a place for env values, and lets a fix made once for a repository stay fixed.
3. 3. Provision versions per project for Node, Go and Rust the way Python already is: read .nvmrc/.node-version/engines, rust-toolchain(.toml), go.mod; fetch once into a shared store; default Node to LTS. Ship mise rather than writing this. On the 34 this converts vaultwarden and very likely Doodle3D-Transform (2 of 34, 6%), and protects against the Mac's own tools moving ahead.
4. 4. Replace first-match with scored providers, so a stray package.json or setup.py cannot hide the real program, and add workspace member selection. Add the cheap readers: Procfile, devcontainer.json, .env.example (names only), Dockerfile-as-hints, compose-as-requirements.
5. 5. One implementation of the rules. Either rules-as-data interpreted in both apps, or the Swift app calls the same planner program. Stop hand-copying.
6. 6. Label every failure with a cause from a fixed list and store it. The six 'not looked into' failures are the biggest single bucket (18%); they cannot be fixed until they are named.
7. 7. Put the AI planner last and narrow. Where it belongs: (a) when providers produce nothing or 'nothing to start'; (b) after a failure, to read the last log lines and propose one changed recipe. Input: README, file list, manifest files, log tail, all treated as untrusted text. Output: a recipe in the fixed format, validated by code (only allowed keys; env values never written by the AI; no network addresses added). How to keep it safe: its commands run only inside the same seal and proxy as everything else, so the worst case equals running the repository itself; it never sees the owner's keys or files outside the trial; it gets a small fixed number of attempts with time limits; a recipe that ends in a verified page is saved as 'proposed' and becomes the default only after the owner approves it; it is off unless switched on, as the video judge already is (plan line 24), because it spends his usage. Text in a README that tells the planner to do something other than build and start the project is ignored by construction, since the planner can only emit a recipe.
8. 8. Keep refusing honestly and early. Desktop apps, mobile apps, libraries with nothing to show, projects needing a GPU or a database server should be turned away in seconds with the specific need named; for serving other people a correct 'cannot, because X' is a success of the product, and should be counted separately from failures.
9. 9. Realistic run-rate (my estimate, not measured). Today, on this favourable sample: 24% verified pages, 29% verified including one tool, 62% by the document's loose count. With items 1-6 on the same kind of sample (web and command-line projects in Node, Python, Go, Rust): about 55-65% verified, with nearly all the rest turned away or failed with a named cause. With recipes plus the AI planner for the tail: perhaps 65-75% on that sample. On arbitrary public repositories (many are libraries, mobile or desktop apps, multi-service compose stacks, GPU projects): I would expect 30-45% to produce something worth showing, and the ceiling without Docker or a database server is set by how many projects need Linux packages, Postgres/Redis/MongoDB or paid API keys. Only the regression set can turn these estimates into numbers.

## Not checked

- Nothing was run: no tests, no build, no app, no repository trial. Every behaviour claim about the code is from reading it; claims about how npm, pnpm, yarn, pip, cargo, Go or Create-React-App behave are from general knowledge unless a page is cited, and are marked as such.
- native/Sources/Coolimac/Detect.swift was not read line by line; I relied on detect.ts line 3, the parity test cases in test/native-app.test.ts, and a search of it for missing signals. Engine.swift, Trials.swift and App.swift were not read.
- src/tab/server.ts (the browser-tab lane) and the seal profile and proxy were not read; they belong to other areas.
- The 34 repositories themselves were not opened on GitHub. Which of the failed or unknown ones (paperclip, OmniRoute, genoffice, opencode, principle-app, Hermes3D) are workspaces, need keys or need databases is not known; the plan document says they were not looked into. changedetection.io and caddy being servers rather than tools is my own knowledge, not something recorded in the project.
- The plan says the repositories come from the owner's list that GitTube already runs (line 39, 'the same list' at 49); I did not read the port registry to confirm how the list was chosen, so the 'favourable sample' remark rests on that sentence.
- Vendor pages read today (2026-11-28): railpack.com/languages/node, railpack.com/languages/python, railpack.com/languages/golang, railpack.com/config/file, nixpacks.com/docs/how-it-works, nixpacks.com/docs/getting-started (states maintenance mode and recommends Railpack), mise.jdx.dev/configuration.html, mise.jdx.dev/dev-tools/versions.html, containers.dev/implementors/json_reference, devcenter.heroku.com/articles/procfile. Each was read through a summarising fetch, not the raw page.
- Not read: Paketo buildpacks documentation, Heroku's per-language buildpack detection pages, and whether mise installs and works correctly inside this app's sandbox profile and proxy (it would need a real test).
- Whether corepack is present in the Mac's Node, and which Node, Go, Rust, pnpm, yarn, bun, uv versions are installed, was not checked (no commands run beyond file reading and git status/diff).
- The ReDoS and large-file concern in detect.ts was reasoned from the patterns and not timed.
- scripts/prove-real.ts was only searched for where its repository list comes from (line 13), not read in full; test/tryrepo*.test.ts were not read.
