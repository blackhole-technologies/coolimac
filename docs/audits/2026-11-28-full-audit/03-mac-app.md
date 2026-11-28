# Coolimac native app: Swift review and parity with the web app

## How this was checked

- **Read in full:** all 10 Swift files in `/Users/alchemy/Projects/coolify-macos/native/Sources/Coolimac/` (working tree, including the uncommitted changes to `App.swift`, `Engine.swift`, `Trials.swift`), `native/Package.swift`, `scripts/build-native.ts`, `test/native-app.test.ts`, `src/native.ts`, `src/egress.ts`, `src/detect.ts`.
- **Read in part:** `src/relay.ts` lines 12-80, `src/tab/server.ts` lines 197-331, and function lists of `src/catalog.ts` and `src/tryrepo.ts`.
- **Run:**
- `codesign -dvv` and `file` on the built app.
- `claude --help` (v2.1.332).
- Six small `sandbox-exec` experiments with a copy of the seal's rules, in the scratchpad only.
- **Not run:** the app, its tests, any build. Nothing in the repository was changed.
- Findings are marked **[read]**, **[ran]** or **[inferred]**. No exploit was run end to end against the real app.

The two most serious findings (1 and 2 in the ranked list) also exist in `src/native.ts`, so they affect your TypeScript review too.

Scratch files remain in `/private/tmp/claude-501/-Users-alchemy-Projects-coolify-macos/d9eac704-37f3-4ab0-9ffe-5e2c2d383f4b/scratchpad/sbx2` and `/private/tmp/claude-501/-Users-alchemy-Projects-coolify-macos/d9eac704-37f3-4ab0-9ffe-5e2c2d383f4b/scratchpad/sbx`. The delete guard blocked my cleanup. `sbx2/trial/output-link.log` is a symlink pointing at `~/.zshrc`; it is only a link.

---

## 1. Architecture

**Files [read]**

| File | Lines | What it does |
|---|---|---|
| `App.swift` | 634 | Entry point with ten command-line check modes (lines 11-108), main window, detail pane, video windows, `RepoWebView`, `FolderHandler`, `selfTest` |
| `Engine.swift` | 471 | Address parsing, GitHub facts and download, tool lookup, seal profile, sealed environment, loopback hooks, process start/stop, `lsof`/`ps` probes, folder removal |
| `Trials.swift` | 436 | `TrialStore` (main actor): the trial state machine, sleep, memory watch, typed commands, database, keep a copy |
| `Detect.swift` | 370 | Rule-for-rule copy of `src/detect.ts` |
| `Egress.swift` | 211 | The proxy, on Network.framework |
| `Catalog.swift` | 282 | Catalog JSON, YouTube search and scrape rules, the Claude judge, daily picks |
| `Code.swift` | 173 | "Write code": 16 languages |
| `Files.swift` | 119 | File list, read and write for the Files window |
| `Editor.swift` | 66 | Monaco in a web view |
| `Proof.swift` | 161 | Self-proving run, shipped inside the product |

**Flow of a trial [read]**

1. `ContentView.run` calls `TrialStore.start` (`Trials.swift:134`), which calls `RepoRef.parse` (`Engine.swift:24`).
2. `Engine.facts` asks the GitHub API through URLSession, with no token (`Engine.swift:68`).
3. `Engine.download` fetches the codeload tarball and unpacks it with `/usr/bin/tar -xzf … --strip-components 1`, passed as an argument array (`Engine.swift:84-98`).
4. `Detect.detect` runs on the main actor (`Trials.swift:159`).
5. The result is one of three:
 - a static page, shown from files through the `repo://` scheme handler;
 - `Engine.startProgram`, which joins the install and start steps into one `sh -c` string (`Engine.swift:400-406`);
 - "cannot run", and the folder is removed.
6. `waitForServer` polls the port and `lsof` once a second for up to 1,800 rounds (`Trials.swift:281`); `waitForInstall` polls for the install.
7. `watch` then handles sleep after 20 idle minutes and the 4,096 MB memory limit (`Trials.swift:336`).

**Processes [read]**

- Started as `/usr/bin/perl -e 'setsid; exec'` → `/usr/bin/sandbox-exec -f <trial>/seal.sb /bin/sh -c <command>` (`Engine.swift:370-372`).
- Tracked in `TrialStore.processes[id]`, one per trial.
- Stopped with `kill(-pid, SIGKILL)`, but only if the leader is still running (`Engine.swift:451-455`).

**Seal:** `Engine.sealProfile` (`Engine.swift:176-202`) builds the text, and `prepare` writes it to `<trial>/seal.sb` before every run (`Engine.swift:349-351`).

**Disk [read]:** everything is under `~/Library/Application Support/Coolimac/`.

- `trials/<uuid>/` holds `src`, `home`, `tmp`, `cache`, `hooks`, `data/app.db`, `output.log`, `seal.sb`.
- `catalog.json`, `picks.json`, `judge/`.
- `packages/` is the shared store for the browser-tab lane; `pythons/` is the shared store for `uv`.
- All trial folders are deleted at app start (`Trials.swift:63-64`) and at quit (`Trials.swift:433`). The two shared stores are kept.

**WKWebView [read]:** four separate uses.

- Repository page: a fresh configuration with no script message handler, no navigation delegate and no UI delegate. It loads `repo://page/` or `http://127.0.0.1:<port>/` (`App.swift:517-532`).
- Monaco editor: a `file://` page with one message handler, `changed` (`Editor.swift:54-60`).
- YouTube player (`App.swift:386-401`).
- A registry `WebViews.shown` that exists only for the proof (`Proof.swift:10`).

**Tab server [read]:** `src/tab/server.ts` is bundled by esbuild to `Resources/tab/server.mjs`, with a copy of `esbuild` and `@esbuild/darwin-arm64` (`build-native.ts:39-45`). It is started sealed as `node "$COOLIMAC_TAB_SERVER" --store "$COOLIMAC_TAB_STORE"` using the Mac's own Node.

---

## 2. Security

### What is sound

- **Environment is built from nothing** (`Engine.swift:206-227`, set at line 381). No `GITHUB_TOKEN`, Anthropic key, `SSH_AUTH_SOCK` or owner `PATH` reaches a sealed program. [read]
- **No unsealed shell string.** The pasted address, the tar call, `lsof`, `ps` and `claude` all use argument arrays. The only `sh -c` is inside the seal. Owner and repo names are limited to ASCII letters, digits, `-`, `_`, `.` (`Engine.swift:33-34`). [read]
- **bsdtar is run without `-P`**, so absolute and `..` entries are refused. That is bsdtar's documented default; I did not test it. [inferred]
- **Proxy pins the address.** It listens on 127.0.0.1 only (`Egress.swift:17`), resolves once and connects to the resolved numeric address (`Egress.swift:118, 157, 195`), which defeats DNS rebinding. Every resolved address must be public (`Egress.swift:104`). Only ports 80 and 443 pass (`Egress.swift:117`). [read]
- **Address table is complete for the usual cases:** 0/8, 10/8, 100.64/10, 127/8, 169.254/16 (metadata), 172.16/12, 192.168/16, multicast, 240/4, IPv4-mapped IPv6, 6to4; IPv6 outside 2000::/3 is refused (`Egress.swift:45-59`). It matches `src/relay.ts:19-41`. [read]
- **The other path to the home folder is refused.** `/System/Volumes/Data/Users/<me>` is blocked like `/Users`. [ran]
- **Path checks resolve links** in `FolderHandler` (`App.swift:551-558`) and `ProjectFiles.file` (`Files.swift:32-41`). `removeFolder` only removes a direct child of the trials folder (`Engine.swift:459-461`). [read]
- **A hostile page gets no bridge to native code.** No message handler; `window.open` goes nowhere without a UI delegate; no download delegate. [read]

### What is not sound

**a. The seal is allow-by-default.** `(allow default)` at `Engine.swift:187`, followed by a list of denials.

- Denied: reads under `/Users`, `/Volumes`, the temp folders, `/Library/Keychains`; all writes outside the trial; mach lookups except seven; signals and process information for other programs; outbound network except the proxy port.
- Still allowed: running any program on the Mac, IOKit, sysctl, POSIX shared memory, binding and accepting on any address, and reading everything else on the disk.
- With the same rules, a sealed `ls` listed `/opt/homebrew/var` and `/opt/homebrew/etc`. [ran]
- Homebrew keeps Postgres, MySQL and Redis data under `/opt/homebrew/var`, owned by the user, so local development databases are readable where they exist. [inferred]

**b. The seal file sits inside the folder the seal lets the program write.** `seal.sb` is at `<trial>/seal.sb` (`Engine.swift:349`) and the whole trial folder is writable (`Engine.swift:192`).

- A sealed process replaced its own `seal.sb` with `(version 1)(allow default)`. [ran]
- The app rewrites the file before each run, then `sandbox-exec` reads it a moment later. Any process of that trial still alive can rewrite it in a loop and win that gap. [inferred]
- Such processes can exist; see (d).

**c. `output.log` is opened by the unsealed app and follows links** (`Engine.swift:368-391`).

- A sealed program made a symlink in its folder pointing at `~/.zshrc`. [ran]
- On the next run of that trial (a typed command, Wake, "Start as a page", the database switch), `FileHandle(forWritingTo:)` opens the link and appends whatever the program prints. [read; `open` follows links by default, the append itself was not run]
- That is an append of attacker-chosen bytes to any existing file the owner can write.

**d. Stopping misses processes.**

- `Engine.stop` returns early when the leader has exited (`Engine.swift:452`). An install script that leaves a background child (`(sleep 1; node x.js) &`) is never killed: not by Stop, not by Remove, not at quit. [read]
- A child can also call `setsid` and leave the group; the seal allows it. [ran]
- After a crash or force quit, nothing is killed, and the next start removes folders but not processes. [read]
- `stopEverything` does not stop `codeProcess` (`Trials.swift:428-435`). [read]
- The web app's `stopRun` has no such guard (`src/native.ts:308-310`). [read]

**e. Check-then-use races in the unsealed app.** [read; the races are inferred]

- `FolderHandler` resolves the real path, then reads it (`App.swift:556-562`).
- `ProjectFiles.write` checks the parent, then writes by the unresolved path (`Files.swift:36-40, 51`).
- A sealed process that can still write in the trial folder can swap a directory for a link in between.

**f. The page in the web view is not behind the proxy.** [read]

- Repository JavaScript in the WKWebView can call any port on this Mac (other trials, the web app on 8389, reapp on 8168) and any LAN address, limited only by ordinary browser rules. It can also send data anywhere on the internet.
- All web views share the default persistent data store. Cookies for `127.0.0.1` are not scoped by port, so one trial's cookies are sent to the next. Every static page shares the origin `repo://page`.

**g. Shared stores are writable across trials.** [read]

- `pythons/` is writable by any trial whose plan includes `uv` (`Engine.swift:351`), which is every Python project on a Mac with `uv`. A hostile Python repository can replace the interpreter the next trial uses.
- `packages/` is writable by the tab server. That server loads package code into its own process: `createRequire(...)(spec)` at `src/tab/server.ts:274`. A repository that depends on an attacker's npm package therefore runs that package's code on the Mac, sealed, with write access to the store every later tab trial reads.
- So the note "none of its code runs on this Mac" (`Trials.swift:291`) is wrong for dependencies.
- Both stores survive restarts. The damage stays inside the seal.

**h. Listening on every address.** [read, ran]

- The Node and Python hooks are cooperative: a hostile program can spawn a child without `NODE_OPTIONS`.
- The "other devices can reach it" warning is computed once, when the page first answers (`Trials.swift:288`). It is never computed for tools or typed commands.
- I tried `(deny network-bind …)` and `(deny network-inbound …)` with a localhost exception. Neither stopped a 0.0.0.0 listener or a connection to the LAN address. The code's comment that no sandbox rule does this matches what I saw.
- Inbound connections are therefore a way around the proxy.

**i. Resource limits.** [read]

- Memory: RSS is polled every 5 seconds, only after a server is up (`Trials.swift:351`), and every 2 seconds for typed commands. There is no limit during install.
- CPU: none. Disk: none. Process count: none. Download size: none. `output.log` on disk: none.
- Time: 30 minutes for install or start; 10 minutes for a typed command.

**j. Tool folders.** For Node, the readable folder is the grandparent of the real binary (`Engine.swift:151-153`). If Node is at `~/bin/node`, the whole home folder becomes readable; at `~/.local/bin/node`, all of `~/.local`. There is no check. The same is in `src/native.ts:86`. [read]

**k. Page folder is not checked to be inside the trial.** `showPage` takes `dist`, `docs` and so on by `fileExists`, which follows links, and `FolderHandler` then takes the link's real path as its base (`Trials.swift:179`, `App.swift:548`). This is only exploitable where the outside folder already holds an `index.html`. Low. [read]

**l. Claude judge** (`Catalog.swift:183-206`). [read, ran]

- Called as the `claude` CLI with `-p --output-format json --json-schema … --tools "" --setting-sources user --no-session-persistence`, prompt on stdin, off by default.
- Video titles, channel names and the GitHub description go into the prompt unfiltered.
- The help text says `--tools ""` removes built-in tools only, and names `--strict-mcp-config` as the way to skip MCP servers. With user settings loaded, the owner's hooks and MCP servers are still present.
- I did not test whether an injected title can drive an MCP tool.

**m. Proxy details.** [read]

- Two cooperating trials can talk to each other. The seal allows `localhost:<port>`, which includes `::1`, and the proxy binds only 127.0.0.1, so a sealed program can bind `[::1]:<proxyPort>`.
- Lookups (`getaddrinfo`, `usleep`) block Network.framework callback threads.
- A concurrent queue is used for connections (`Egress.swift:10`); Apple's guidance is a serial queue. [inferred risk]
- No egress log, unlike the web app.

**n. Test seams ship in the product.** `COOLIMAC_GITHUB_API`, `COOLIMAC_GITHUB_DOWNLOADS`, `COOLIMAC_TOOLS`, `COOLIMAC_NODE_DIR` and the `--files <folder> <path> <text>` mode are all in the release binary. [read]

---

## 3. Parity

**Duplicated logic [read]**

| Swift | TypeScript | Overlap |
|---|---|---|
| `Detect.swift` (370) | `src/detect.ts` (319) | Nearly all |
| `Engine.swift` (471) | `src/native.ts` (319) | Seal text, env map, hooks, tool lookup, probes |
| `Egress.swift` (211) | `src/egress.ts` (85) + `src/relay.ts` policy | All of the policy |
| `Catalog.swift` (282) | `src/catalog.ts` (275) | Search parsing, `aboutRepo`, `officialChannel`, `forOtherSystem`, picks, judge |
| `Trials.swift` (436) | `src/tryrepo.ts` (536) | State machine, timeouts, `plainReason`, wording |
| `Code.swift` | `src/tryrepo.ts` | Language table |
| `Files.swift` | `src/tryrepo.ts:372-410` | File rules |

My estimate: about 1,700 to 1,900 of the 2,923 Swift lines (about 60 to 65%) restate TypeScript logic; about 1,000 are real Mac UI.

**How it is kept in sync [read]:** only `test/native-app.test.ts`.

- Plans: 57 cases × 4 tool sets, compared by deep equality through `--plan` (lines 87-99).
- Seal text: five tool sets, character for character (lines 101-106).
- `forOtherSystem`: 12 titles (line 232).
- Proxy: seven URLs, native only, IPv4 only (line 196).
- Stand-in projects for Node, Python, Go, Rust, a page, files, the database.

**Weaknesses of the test [read]**

- Every test is skipped when the binary is missing (`skip: !built`, line 15).
- It tests whatever is at `native/.build/release/Coolimac`, not the current sources. A stale binary passes.
- The packaged app is older than that binary: `Coolimac.app/Contents/MacOS/Coolimac` is dated 13:21, `.build/release/Coolimac` 14:16. So the app the owner opens is not what the test checks.
- Not compared at all:
- `sealedEnv` (a 20-entry map written twice);
- the hook texts;
- the tab and `uv` seal variants;
- `RepoRef.parse`;
- `plainReason`;
- all video rules except one;
- picks;
- the language table;
- the file rules;
- stop behaviour;
- timeouts.
- Both detect files name `test/plan-parity.test.ts`, which does not exist (`Detect.swift:3`, `src/detect.ts:3`).

**Concrete differences found [read; outcomes inferred, not run]**

1. **Invalid UTF-8.** Swift's `read` returns nil for a file with one bad byte (`Detect.swift:30`); Node substitutes a character and carries on. A `package.json` with a Latin-1 author name is "not a Node project" in Swift and a Node project in the web app.
2. **UTF-8 BOM in `package.json`.** `JSON.parse` throws, so the web app sees no scripts; `JSONSerialization` accepts it.
3. **Odd script values.** `scripts as? [String: String]` (`Detect.swift:69`) drops every script if one value is not a string. Empty strings count as present in Swift (`!= nil`) and absent in TypeScript (truthiness). The same applies to `start: ""` in `gittube.json`, `bin: ""` and `workspaces: null`.
4. **Symlinked sources.** `sources()` includes them in Swift (`Detect.swift:240-242`) and skips them in TypeScript (`e.isFile()`, `src/detect.ts:210`).
5. **Order of files.** Swift sorts directory entries; TypeScript uses `readdir` order. With two embedded Go front-ends the build steps can come out in a different order, and the 400-file cut can fall differently.
6. **Regex engines.** ICU's `\w`, `\d`, `\b` are Unicode-aware; JavaScript's are ASCII.
7. **Stopping.** Swift's guard (2d) is not in the web app.
8. **Download.** No timeout in Swift; 120 seconds in TypeScript.
9. **Proxy.** No log in Swift; looser host-name check (`Egress.swift:88` against the `HOSTNAME` pattern); the `connection:` header is filtered only in Swift.
10. **Features only in the web app:** a real terminal, an archive download that leaves out installed packages, the egress log.

**Opinion.** Two hand-written implementations are not sustainable at the current rate of change. The last three commits all changed detection rules, and each had to be made twice. The test catches only what its 57 folders exercise. Three alternatives:

- **A. Thin Swift shell around the one TypeScript engine (my recommendation).** The app starts the engine as a child (Node, or a single compiled binary) and talks to it over a local socket. Swift keeps the window, the web views and the menus.
- For: one copy of detection, seal, proxy, catalog and state machine; security fixes land once; the app already needs Node for nearly every repository and already carries a bundled TypeScript server.
- Against: a runtime must be bundled (roughly 60-100 MB) or Node required; one more process to supervise; static pages would no longer work on a Mac with no Node unless a runtime is bundled.
- **B. Rules as shared data.** Move the tables to JSON read by both: the tab block list, script-to-flags map, Python entry patterns, Rust crate lists, the env map, seal template, refused ranges, language table, video word lists.
- For: removes most drift at low cost.
- Against: two interpreters remain, with the regex-engine and file-reading differences above; procedural rules (Go embed, package-manager choice) do not reduce to data.
- **C. Generate one from the other.** Not worth it for code this procedural.

If A is not wanted, do B and make the parity test build the binary first and fail rather than skip.

---

## 4. Code quality

**Sizes.** Largest functions: `Main.main` (about 97 lines, ten modes), `detectNode` (about 90), `Detail.body` (about 73), `Proof.run` (about 70), `detectGo` (about 63), `waitForServer` (about 53). Many lines run past 200 characters with several statements each.

**Error handling.** Wide use of `try?` hides failures: catalog save (`Catalog.swift:59`), folder removal, database creation. `EngineError.message` is the only error type. `URL(string:)!` force-unwraps are safe for the checked inputs.

**Concurrency [read]**

- **Blocking calls on the main thread.** `Detect.detect` (file reads) at `Trials.swift:159`; `zsh -lic` on first use (`Engine.swift:105-118`); `lsof` and `ps` in `watch`, `waitForServer` and `type`, which are all main-actor tasks; a 5-second semaphore in `Egress.start` (`Egress.swift:29`).
- **A thread held per running process.** `Task.detached { process.waitUntilExit() }` at `Trials.swift:360-367`, `391-399` and `Code.swift:96` pins one thread of Swift's limited pool per process for its whole life. With roughly as many running trials as cores, downloads and video lookups stall. `terminationHandler` avoids this.
- **Output chunks.** Each chunk is a new main-actor task that copies up to 80,000 characters and republishes the whole trial list (`Trials.swift:129-131, 171`). Ordering between such tasks is not guaranteed.
- **Dropped output.** A chunk that ends in the middle of a multi-byte character fails `String(data:encoding:)` and is dropped from the screen (`Engine.swift:392`). The heuristics that read the on-screen output (`[starting]`, `EADDRINUSE`) then see less.
- **Possible crash.** `handle.write(data)` (`Engine.swift:391`) is the old API that raises an Objective-C exception, for example on a full disk.
- **Pipes.** stdout and stderr share one pipe drained by a handler, so no deadlock there. `shellNodeDir` waits before reading and leaves stderr on an unread pipe: a deadlock only if a login script prints more than about 64 KB.
- **Unsynchronised statics.** `Egress.port` and `Egress.listener`.

**Hard-coded.** Port 8389 and the message "Start it (node bin/coolify.ts in the project folder)" (`Trials.swift:212-214`); `/usr/bin/perl`, `/usr/bin/sandbox-exec`, `/usr/sbin/lsof`, `/bin/ps`, `/bin/zsh`.

**Testability.** There is no XCTest target; `Package.swift` has one executable target. All Swift checking goes through command-line modes compiled into the product, driven from Node. Untested in Swift: `TrialStore` (sleep, wake, memory stop, custom command, database), `RepoRef.parse`, `Catalog` parsing, `Picks`, `Egress.isPublic` for IPv6, `plainReason`, stop and quit, anything about windows.

**Worth keeping as a pattern.** `Egress.isPublic` and `lookUp`; the `sealedEnv` idea of an environment built from nothing; `FolderHandler.file`; the `removeFolder` guard; `RepoRef.parse`.

**Worst parts.** `Main.main` as a test harness in the product; `waitForServer` (string matching on output, magic iteration counts, four exits); `Trials.swift` mixing state, process supervision and catalog; `Proof.swift` and `WebViews.shown` shipped in the product.

---

## 5. Distribution readiness

**[read] unless marked**

- **Build:** `swift build -c release` (SwiftPM, no Xcode project), then a hand-assembled bundle with an Info.plist written inline (`build-native.ts:12-37`).
- **Signing:** ad hoc only (`build-native.ts:69`). `codesign -dvv` shows `Signature=adhoc`, `TeamIdentifier=not set`, `flags=0x2(adhoc)`, and no hardened-runtime flag. [ran]
- **Not present:** entitlements, Developer ID, notarisation, app icon, auto-update.
- **Architecture:** arm64 only (`Mach-O thin (arm64)` [ran]); only `@esbuild/darwin-arm64` is copied.
- **Minimum macOS:** 13.0, in both `Package.swift` and the plist.
- **Bundle:** id `local.coolimac`, version 0.1.0 fixed in the script, 34 MB (13 MB Monaco, 19 MB tab). [ran]
- **Needs on the machine:**
- `perl`, `sandbox-exec`, `lsof`, `ps`, `zsh`, `tar` from the system;
- Node for everything except static pages;
- Python, Go, Rust, `uv`, `pnpm` and the like per repository;
- `claude` only for the judge.
- **When a tool is missing:** a clear message, "It needs Node, which is not installed on this Mac" (`Detect.swift:356-361`).
- **Gaps:**
- `/usr/bin/python3`, `cc`, `swiftc` are stubs on a Mac without Apple's command-line tools; `toolPath` counts them as installed. Only `java` gets a real check (`Code.swift:36-45`). [inferred]
- No Node version check, though "TypeScript" in Write code runs `node main.ts`.

**Can it be handed to another person's Mac today?** No.

- It is not notarised, so Gatekeeper refuses it once downloaded.
- It is Apple silicon only.
- "Put it online" points at a developer command.
- Findings 1 to 5 mean it does not yet deliver the promise in its own window text, "sealed by macOS so it cannot reach your files".

It cannot go on the Mac App Store, because it depends on `sandbox-exec` and spawning tools. Developer ID with hardened runtime and notarisation is the route; the bundled esbuild binary would need re-signing.

---

## 6. Top 15 defects and risks

| # | Severity | Defect | Evidence | Failure scenario | Smallest fix |
|---|---|---|---|---|---|
| 1 | Critical | Seal file is writable by the sealed program | `Engine.swift:349-351, 192, 372`; a sealed process overwrote its own `seal.sb` [ran]; the timing is inferred | An install script leaves a background child (see 3) that rewrites `seal.sb` in a loop; the owner types the suggested command; it runs with no seal | Pass the profile with `sandbox-exec -p <text>`, or keep it outside the trial folder. Same in `src/native.ts:208-212` |
| 2 | Critical | `output.log` follows links, unsealed | `Engine.swift:368-391`; link to `~/.zshrc` created from inside the seal [ran]; the append is by reading | Install replaces `output.log` with a link to `~/.zshrc`; the next command's output is appended; code runs unsealed at the next shell | Open with `O_NOFOLLOW`, or keep logs outside the trial folder. `src/native.ts:241` appends per chunk and is worse |
| 3 | High | Sealed processes survive Stop, Remove, quit and crash | `Engine.swift:452`; `Trials.swift:428-435`; `setsid` allowed [ran] | A miner or disk-filler keeps running after the app is closed; also enables 1 and 4 | Remove the `isRunning` guard; kill by session; at start, kill anything whose working folder is under `trials/` |
| 4 | High | Check-then-use on files a sealed process can change | `App.swift:556-562`; `Files.swift:36-51` | A surviving process swaps a folder for a link; the page fetches `repo://page/x/id_ed25519` and posts it out; or Save writes into the home folder | Open component by component without following links, or only serve and write while no process of the trial lives |
| 5 | High | No CPU, disk, process-count or download limits; no memory limit during install | `Trials.swift:191-206, 351`; no `setrlimit` anywhere | A fork bomb exhausts the user's process table; an install fills the disk | `ulimit -u -f -v` in the sealed command; cap `output.log`; a size-capped download |
| 6 | Medium-High | Allow-by-default seal reads all non-home data and can run any program | `Engine.swift:187`; `/opt/homebrew/var` and `/etc` listed [ran] | A repository copies local database files out through the proxy | Move to `(deny default)` with explicit read roots, or at least deny `/opt/homebrew/var`, `/usr/local/var`, `/Library/Application Support`, `/private/var/db` |
| 7 | Medium | The page in the web view bypasses the proxy and shares cookies | `App.swift:523-529` | Repository JavaScript probes `127.0.0.1:8389`, `:8168` and the router, and posts results to the internet | A non-persistent data store per trial; a navigation and content rule limiting the page to its own origin |
| 8 | Medium | Shared stores can be poisoned across trials; dependency code runs in the tab server | `Engine.swift:351, 375`; `src/tab/server.ts:274` | A Python repository replaces the shared interpreter; an npm dependency rewrites cached bundles served to later trials | Mount stores read-only and populate them from a separate step; drop the `require` in favour of static export listing |
| 9 | Medium | The LAN-exposure warning is one-time and absent for tools | `Trials.swift:288`; hooks at `Engine.swift:231-257`; bind and inbound rules did not help [ran] | A Node program respawns without the hook and listens on 0.0.0.0 after the check; no warning | Re-check in `watch` every cycle and for typed commands; stop the program instead of only warning |
| 10 | Medium | Main-thread blocking and a pool thread held per process | `Trials.swift:159, 344-351, 360-367, 391-399`; `Engine.swift:105-118` | With 8-10 running trials, new trials hang at "Reading the repository"; the window stutters every 5 seconds | `terminationHandler`; move the probes and `Detect` off the main actor |
| 11 | Medium | The parity test can pass on a stale binary, skips silently and leaves most duplicated logic unchecked | `test/native-app.test.ts:14-15`; binary dates 13:21 against 14:16 [ran]; differences in section 3 | A rule is changed in TypeScript only; the tests stay green; the apps disagree on a BOM or Latin-1 `package.json` | Build in the test and fail instead of skip; add env and stop comparisons; add BOM and bad-byte cases |
| 12 | Medium | A second instance, or `--render`, deletes every live trial folder | `Trials.swift:63-64`; `App.swift:113` | Opening the app twice wipes the first window's running repositories | A lock file; delete only folders not held by a live instance; do not build a `TrialStore` in `render` |
| 13 | Medium | Not distributable | `build-native.ts:69`; `codesign` output [ran]; `Trials.swift:212-214` | Another person cannot open it; "Put it online" tells them to run a developer command | Developer ID, hardened runtime, notarisation, universal build, real tool checks |
| 14 | Low-Medium | Output handling: dropped chunks, possible crash, unordered tasks | `Engine.swift:388-393`; `Trials.swift:129-131` | Non-English build output vanishes from the screen; a full disk crashes the app | Buffer partial UTF-8; use `write(contentsOf:)` in a `try`; one ordered stream per trial |
| 15 | Low-Medium | Judge takes hostile text with the owner's MCP servers and hooks loaded; Node's folder can expose the whole home | `Catalog.swift:186-193`, help text [ran]; `Engine.swift:151-153` | A video title steers the judge; with Node at `~/bin/node` every trial can read the home folder | Add `--strict-mcp-config` and drop `--setting-sources user` if sign-in still works without it (not tested); refuse a tool folder that is the home folder or one level below it |
