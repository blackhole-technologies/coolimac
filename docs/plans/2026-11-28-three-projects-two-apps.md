# Plan — coolimac, compiler and GitTube joined into two apps

**Date:** 2026-11-28
**From:** the owner's goal of 28 November: build both apps "with what you yourself said you would do, by integrating coolimac, compiler and gittube into two apps. a web app and a native swift app."
**What was said** (this session, read back from its record): GitTube is the front (paste, fetch, work out what a repository is). Compiler is the running, sized to the job (the browser tab for small things). Coolimac puts an app on a server and keeps it up. No Linux machine on the Mac.

| Item | What | Status | Checked |
|---|---|---|---|
| J1 | From compiler: small front-end projects run in the browser tab. Nothing is installed into the repository; none of its code is started on the Mac | done, both apps | 2026-11-28 |
| J2 | One store of packages shared by every repository run in the tab | done, both apps | 2026-11-28 |
| J3 | From GitTube: a repository's own `gittube.json` (install, start) wins over what is worked out | done, both apps; checked by tests only, no real repository with that file was run | 2026-11-28 |
| J4 | Choosing by size: tab for a small Vite front-end, sealed on the Mac for the rest, turned away for Docker-only. "Run on the Mac instead" on a tab run | done, both apps | 2026-11-28 |
| J5 | From coolimac: "Put it online". Coolimac is the server (the owner, 28 November: "that is what coolimac is"): a tried repository is kept running on this Mac, started when Coolimac starts, started again if it stops, never put to sleep, and reached at an address of its own through Coolimac's port | done in the web app; the Mac app hands the repository to the web app. Seen on a real repository (`scripts/prove-online.ts`, below) | 2026-11-28 |
| J6 | Real repositories, pasted through each app's own page or window | five ran in both apps; a sixth (a Go terminal tool) in both | 2026-11-28 |
| J7 | From GitTube: the catalog. Every repository tried is remembered with what it turned out to be and how its last try ended; "Try again" from it | done, both apps | 2026-11-28 |
| J8 | From GitTube: videos. The YouTube videos a repository's own README points to, plus the ones YouTube's own search finds that GitTube's rule says are about the repository (`aboutRepo`, ported without the AI judge); each checked with YouTube's oEmbed address (no key) | done, both apps | 2026-11-28 |
| J11 | From GitTube: a player. A video plays inside the app (YouTube's own player) | done, both apps | 2026-11-28 |
| J13 | From compiler's editor, kept plain: the files of a tried repository can be read, changed and saved in the app (many files, one at a time, in a text box) | done, both apps | 2026-11-28 |
| J14 | From GitTube: the start command can be changed. A program that needs an argument or a settings file is started with a command of the person's own and shown as a page | done, both apps | 2026-11-28 |
| J15 | From GitTube: Shorts (kept, marked, played upright), the newest uploads of the project's own channel (its public feed, when a search result comes from a channel that GitTube's rule says is the project's own), and the person's notes on videos | done, both apps | 2026-11-28 |
| J16 | From compiler: the Monaco editor (colouring, the usual editing keys) in the files editor and in "Write code", from the app's own copy of it | done, both apps | 2026-11-28 |
| J17 | From GitTube: a videos page with every video of every repository tried, and daily picks (up to ten videos and eight Shorts, at most three from one repository, nothing repeated within thirty days while there is something else). Chosen by rule, not by GitTube's AI judge | done, both apps | 2026-11-28 |
| J18 | The owner's rule of 28 November: Coolimac is for the Mac. Videos made for another system (their title names Windows, Linux, Android or the like and not the Mac) are never shown in the Mac app, and are left out of the web app unless its one setting on the Videos page is switched on | done, both apps | 2026-11-28 |
| J19 | From GitTube: asking Claude which found videos are really about the repository. Off unless switched on (a checkbox on the web app's Videos page, a toggle in the Mac app's Videos window), because each use spends the owner's Claude usage | done, both apps. Run once for real from each app's judge code on N3rson/Solar-System-3D: the unrelated "Solar System 3D simulation on Python 3" was dropped by both, and in the web app's run a video naming the repository was kept. The switches themselves were not pressed | 2026-11-28 |
| J20 | From compiler's pen databases, the one that needs no server: a tried repository can be given a SQLite database of its own (a file in its folder, told to its program as DATABASE_URL and SQLITE_PATH, seeded once from `db/seed.sql`, deleted when taken away). Postgres and MySQL came later the same day, in Docker (J22) | done, both apps | 2026-11-28 |
| J21 | The run record (the owner, 28 November: "a record is kept of what works and what doesnt ... run a repo once, log the data, delete the repo. retain the data ... if it has changed use the previous version. if the version is newer a new scan takes place"). One record per repository, one entry per version (commit) run: how it was run, what was changed to make it run (a start command, files, a database), how it ended, what its page answered, the end of its output, how often. Kept when the files are deleted. The same version is run again from its entry; when the repository has moved on, the version that worked is fetched and run and the newer one is offered for a scan of its own; "Run it once" deletes the files after writing the entry | done, both apps (`src/records.ts`, `Records.swift`). In the Mac app an address that names one commit (`…/tree/<commit>`) runs that version | 2026-11-28 |
| J22 | From compiler's pen databases, the ones that need a server: a tried repository can be given a Postgres or a MySQL database of its own. It runs in Docker beside it (the owner, 28 November: "Allow Docker for these"), listens on this Mac only on a port the Mac chooses, has one database and one user called `pen` with a password made for it, is told to the program as DATABASE_URL and the usual names for its kind, is seeded once from `db/seed.sql`, can be asked something from the app, and is deleted with its container when taken away or when the repository is removed. The seal lets the program reach that one port and no other on this Mac. The run record keeps which kind a version was given and starts it again | done, both apps (`src/tryrepo.ts`, `Database.swift`) | 2026-11-28 |
| J23 | From compiler: its Docker-only languages in "Write code and run it". 26 languages this Mac has no tool for (PHP, Java, Kotlin, Groovy, C#, Lua, Haskell, R, Pascal, Prolog, Common Lisp, Scheme, Racket, OCaml, Erlang, D, Zig, Tcl, Raku, COBOL, Fortran, Julia, Dart, Crystal, PowerShell, Python 2) run in the images the owner's compiler project built (`compiler-php`, `compiler-jvm`, `compiler-poly`, …), with compiler's own commands (its `server/exec/runners.ts`, read). No image is built or downloaded: a language whose image is not on this Mac is not offered. The code is handed over read-only, the container has no network, has the time limit of one run, and is removed afterwards | done, both apps (`src/dockerlang.ts`, `Code.swift`) | 2026-11-28 |
| J24 | A Rust desktop app with a browser build made by Trunk (the storytold apps) is built to WebAssembly and shown as a page. Trunk and its two helpers (wasm-bindgen at the version the project's Cargo.lock names, wasm-opt) are fetched once into a tools folder shared by every repository, because Trunk cannot download its helpers inside the seal. An eframe app without a browser build is run through GitTube's desktop-web when that is on this Mac (`~/Projects/bit-tube/apps/desktop-web`); that way was decided the same by both apps on a small project but **has not run a real repository** (gridcraft does not take eframe from crates.io, which desktop-web requires) | Trunk: done in the web app on real repositories, built into the Mac app and not yet run there. desktop-web: not proved | 2026-11-28 |
| J12 | From compiler: write code and run it, in the languages this Mac has (13 here), once, inside the seal, with the limits | done, both apps | 2026-11-28 |
| J9 | From compiler's sleeping pens, without Docker: a running program nobody has a connection to for 20 minutes is stopped; its files are kept; Wake starts it again | done, both apps | 2026-11-28 |
| J10 | From compiler's single runs, without Docker: one command run once inside the seal, with a time limit (10 minutes) and the memory limit | done, both apps | 2026-11-28 |

| J25 | Making repositories work, from the run record's findings (the owner: "we MAKE the repos work"). An old Node project (webpack 4 or older, Babel 6, node-sass, or one naming Node 18 or older) gets an older Node fetched for it (the Intel Node 16 under Rosetta, whose ready-made parts fit old packages). A Rust project that pins a Rust this Mac lacks, while its own Cargo.toml says an older one is enough, is built with this Mac's Rust. A development server whose own build of the page failed counts as failed, not "Running". A package a build names as missing is added. A project with packages taken from git is installed in one step, so those packages are built. Removing a large trial no longer freezes the app (its folder is moved aside and deleted off to the side) | done, both apps for the choosing rules (held to the same decisions by `test/native-app.test.ts`); the failed-build and missing-package steps are in the web app only | 2026-11-28 |
| J26 | The stores every trial shares (fetched tools, Pythons) are read-only to a repository's commands; what a command needs in them is fetched first by a command of Coolimac's own, in a seal of its own. (Found by the other session's review: a repository could have replaced a tool a later one runs.) | done, both apps. Checked: inside a real repository `touch "$COOLIMAC_TOOLS_STORE/planted"` gave "Operation not permitted"; in the Mac app storytold/gridcraft reached Running from an empty store. The Python path: `COOLIMAC_DATA=<empty folder> Coolimac --try yt-dlp/yt-dlp --go-on` fetched Python 3.12 into the empty store by the separate step and yt-dlp reached "Ready: type to it" | 2026-11-28 |

## How each part is built

- **Browser tab (J1, J2).** `src/tab/server.ts`, written after compiler's `server/glasspane.ts`, `glasspane/sw.ts` and `glasspane/shell.ts` (all three read in full). It serves the repository's files to the page, turning TypeScript, JSX, Vue, Svelte and SCSS into what a browser runs as each is asked for, and bundles each package the project imports from the shared store. Unlike compiler it needs no service worker, because the files are on disk, and it fetches packages on first use instead of keeping a fixed set. It runs as its own program inside the seal. The Mac app carries a built copy of it (`Coolimac.app/Contents/Resources/tab`).
- **The store.** Web app: `packages/` in its data folder. Mac app: `~/Library/Application Support/Coolimac/packages`. One folder per package and release line (`react@19`), each with the packages it needs beside it.
- **Choosing (J4).** `src/detect.ts` and `Detect.swift`: a project is run in the tab when it uses Vite, has its page where Vite looks for it, is not a workspace, and has none of the packages that need a build step or a server (Tailwind, PostCSS, other Vite plugins, Next, Nuxt, Astro, Express, Electron and the like).
- **Put it online (J5).** Servers, Projects and Deployments are back in the menu with the machine off. The button creates the application from the repository's address on a chosen remote server (the existing `/applications/public`). The local "localhost" server is marked not in use.

## Real repositories run on 2026-11-28

All five are in the owner's port registry as repositories GitTube already runs. Each was pasted into the Mac app's address box (through macOS accessibility) and into a fresh copy of the web app's page in WebKit (`scripts/prove-real.ts`). Pictures: `docs/proof/real-*.png`.

| Repository | What it is | How it ran | Web app | Mac app |
|---|---|---|---|---|
| N3rson/Solar-System-3D | Vite, three.js | browser tab | ran; picture looked at | ran; picture looked at (first run, sealed lane) |
| rodrigozr/ProjectForecaster | Vite, React 19, a large component library | browser tab | ran; picture looked at | ran; picture looked at |
| streamlit/demo-uber-nyc-pickups | Python, Streamlit | sealed on the Mac | ran; picture looked at | ran; window text read |
| stefanprodan/podinfo | Go server | sealed on the Mac | ran; page text read | ran; window text read |
| satnaing/shadcn-admin | Vite, Tailwind, pnpm | sealed on the Mac | ran; picture looked at | ran; window text read |

Four more from the same list, later on 28 November:

| Repository | What it is | Web app | Mac app |
|---|---|---|---|
| jesseduffield/lazygit | Go terminal tool | Ready: type to it; its version command answered | the same; version command typed and answered |
| louislam/uptime-kuma | Node server that also lists Vite | ran; its first-run page opened (title "Uptime Kuma") | ran; its first-run page read in the window |
| yt-dlp/yt-dlp | Python command-line tool | not run | Ready: type to it. No command was typed to it |
| glanceapp/glance | Go web server that wants a settings file where it is started; the repository ships an example at `docs/glance.yml` (seen in its downloaded files) | started with `./.coolimac-app --config docs/glance.yml` through "Start with a command": Running, its page answered 200 with the title "Home" | the same command through "Start as a page": the window read Running |

Three more, Mac app only, later still on 28 November (window text read; nothing was typed to them):

| Repository | What happened |
|---|---|
| caddyserver/caddy | built; it printed its usage and ended, so it is shown as ready to type to |
| danielmiessler/Fabric | built; shown as ready to type to |
| fatedier/frp | **failed to build**: Go reported that the web files it embeds (`dist`) are missing. Its own build first makes those with a separate front-end step that Coolimac does not know to run. Not fixed |

Twelve more, Mac app only, 28 November (states read from its window; each removed afterwards). With these, twenty-four repositories from the owner's list have been tried.

| Repository | What happened |
|---|---|
| iamlukethedev/Claw3D, arturitu/the-delegation, Charonyuu/whatsmyagentdoing | ran (the window read Running; their pages were not looked at) |
| dgtlmoon/changedetection.io | installed as a Python package; shown as ready to type to |
| excalidraw/excalidraw | failed at first (its scripts call yarn, which this Mac lacks), then sat on "Working" though it was up (it listens on the IPv6 loopback address only). After both fixes it runs; picture looked at: `real-native-excalidraw.png` |
| emilk/eframe_template | turned away: a desktop app that opens its own window |
| nirholas/three.ws | cannot be installed: one of its packages says it is for Linux only. The window now says so in plain words |
| dani-garcia/vaultwarden | asks for Rust 1.100.0, which this Mac does not have. The window now says so and names the command to install it |
| Doodle3D/Doodle3D-Transform | **fails**: an old native module (leveldown 5) does not build on this Mac's Node 26. Not something the app can fix |
| QuantumNous/new-api | **fails**: the web part it embeds is now built first with its own package tool (bun), but bun was refused package downloads with "403". Whether the app's proxy or the registry refused them was not found out |
| fatedier/frp | **fails**: the web part it embeds is now built first, but that build's own command failed; why was not captured |
| CopilotKit/OpenBot | **fails**: bun reported one package failed to install; not looked into |
| leonvanzyl/smolcoder | still installing after five minutes; not waited out |

Tried again after further fixes (Mac app, window and output read):

| Repository | Now |
|---|---|
| QuantumNous/new-api | **runs**: its own output shows it serving its page and scripts |
| fatedier/frp | builds, its web part included; ready to type to. It stops when started bare because it wants a settings file (`frpc.ini`) |
| leonvanzyl/smolcoder | ready to type to, with a note that its start command only compiles and watches files |
| CopilotKit/OpenBot | reads Running. Its own output shows connection errors from services it expects; its page was not looked at |

Totals for the twenty-four, as they now stand in the Mac app: twenty run or are ready to type to, three are turned away or stopped with a plain reason (eframe_template, three.ws, vaultwarden), and one fails (Doodle3D-Transform, an old native module).

Ten more, Mac app only, 28 November. The record of this batch is less clean than the others: the app's window was not always reachable while it ran, and some rows were read out of step.

| Repository | What is known |
|---|---|
| AgentSystemLabs/agent-office | ran (window read Running) |
| v3ai/inca | turned away: a desktop app that opens its own window |
| farion1231/cc-switch | a desktop app (its start command launches Tauri). It failed three different ways before being recognised; it is now turned away as one (window read "Cannot run here") |
| wqty123/dsh-browser | **fails**: it names a package that is not in its own repository, so pnpm cannot install it |
| iamlukethedev/Hermes3D | installs and starts, then its program stops by itself; why was not read |
| paperclipai/paperclip, cheaper-inference/OmniRoute | **failed** at start; each printed an error of its own that was not looked into |
| genspark-ai/genoffice | **failed** once (a build command was not found); not looked into |
| anomalyco/opencode, myreceiptt/principle-app | not read clearly; **unknown** |

With these, thirty-four repositories from the owner's list have been tried. Of the first twenty-four: twenty run or are ready, three are stopped with a plain reason, one fails. Of these ten: one runs, two are turned away plainly, and seven fail or are unknown.

Twenty-one more, web app only (a fresh copy in a hidden WebKit browser, `scripts/prove-real.ts`, up to seven minutes each), 28 November. **Not committed.**

| Repositories | What happened |
|---|---|
| Graphify-Labs/graphify, JustVugg/colibri, ruvnet/RuView | installed as Python tools; ready to type to. Nothing was typed to them |
| dolthub/dolt | turned away: nothing to run at the top of the repository (its Go code is in a folder below) |
| lightpanda-io/browser | turned away: it only says how to run in Docker |
| clash-verge-rev/clash-verge-rev | turned away: a Tauri desktop app |
| coollabsio/coolify, bagisto/bagisto, monicahq/monica, firefly-iii/firefly-iii, krayin/laravel-crm, BookStackApp/BookStack | PHP apps. At first mistaken for Node projects and failed with raw errors (two landed as "ready" with nothing to run); now turned away saying they need PHP, its packages and a database server. Seen on a second run of all six |
| huginn/huginn, mastodon/mastodon, forem/forem, we-promise/sure | Ruby on Rails apps; the same mistake and the same fix. Seen on a second run of all four |
| morluto/rea, NousResearch/hermes-agent, deepseek-ai/deepseek-harness, openclaw/openclaw, reactive-resume/reactive-resume | **fail** while installing or starting, each with an error of its own that was not looked into |

With these, fifty-five repositories from the owner's list have been tried in one app or the other: twenty-four run or are ready to type to, eighteen are turned away or stopped with a plain reason, thirteen fail or are unknown. Not tried: ComfyUI, stable-diffusion-webui, llama.cpp and langflow (each downloads many gigabytes; left for the owner to say), and the thirteen storytold/* repositories.

Faults these found, none of which the session's own example projects had shown:

1. Both apps forced production mode, so npm left out build tools (Vite itself).
2. Node behind a version manager's link could not be followed inside the seal; npm could not launch install scripts.
3. A repository that ships `node_modules` made on Windows had launchers that would not run.
4. A stored package without the packages it needs beside it lost its list of exports (`react-dom`).
5. The newest Python broke an older pinned Streamlit; projects now get the Python they name, else 3.12, fetched once by `uv`.
6. A Go repository with two programs had the wrong one built.
7. pnpm stopped with an error over unapproved build scripts.
8. Styles that packages carry inside them were dropped in the tab; the page ran unstyled. Found only by looking at the picture.
9. Go leaves read-only folders in a trial; Remove and quitting left half-deleted trial folders behind (four were found in the Mac app's folder). Removal now makes them writable first, in both apps.
10. A fault of the session's own: adding "Put it online" broke the web page's Remove button (it carried no trial id, and the page answered "Not found."). Found when the real-repository check was made to press Remove; fixed.
11. A repository that insists on its own port (podinfo, 9898) fails when another copy holds it. Both apps now say so in plain words.

12. A project that lists Vite but starts a server of its own (uptime-kuma) was handed Vite's options and Node refused them. They now go only to a script that runs Vite.
13. A Go terminal tool (lazygit) was taken for a web server and marked Failed. A built Go or Rust program that opens no page is now shown as something to type to.
14. A program that finds its port taken, says so, and carries on without opening a page left the trial on "Working" (glance, with another copy running). Both apps now read that message while waiting and say the port is taken. Seen in the web app with the Mac app's copy running.
15. No Short was ever found: YouTube's results page now lists Shorts in a form (`shortsLockupViewModel`) that the rule ported from GitTube does not read. Seen by fetching a results page and counting (26 on one page). Both apps now read it; GitTube's own code was not changed.
16. The web page's Videos box was taller than the window and did not scroll, so lower rows could not be pressed. Dialog boxes now scroll.
17. A repository whose scripts call yarn or pnpm by name failed on a Mac that has neither (excalidraw). The tool is now fetched into the trial's own folder.
18. A page that answers only on the IPv6 loopback address was never noticed, and the trial sat on "Working" (excalidraw, and any Vite server started without a host). Both addresses are now tried.
19. An old project whose packages no longer agree on versions failed to install; npm is now tried a second time the way it worked before it was strict.
20. A Go program that embeds web files which have to be built first failed to build (frp, new-api). That build is now run first. Neither of the two repositories runs yet, for other reasons.
21. The Mac app compared two folders as written, not by their real paths, so it missed that build for folders under /var. Found by the test that holds the two apps to the same decisions.
22. A package tool that opens hundreds of connections at once (bun) made the Mac's name lookups fail for a moment, and the proxy answered each failure with a refusal ("403"). Both proxies now remember a name for a minute and try a failed lookup twice more. Seen: new-api and OpenBot installed after this.
23. A web part made from the usual Vue starter failed its type-check before building (frp). Its plain build is now used when the checked one fails.
24. A start command that only compiles or watches files left the trial on "Working" for thirty minutes (smolcoder). After two and a half minutes with nothing listening it is now left ready to type to.
25. A workspace project that names its own package tool in package.json was installed with npm, which cannot install it (dsh-browser, opencode). The named tool is now used.
26. A fault of the session's own: an option given to pnpm to run every build script clashed with projects that list their own (cc-switch). Removing it broke satnaing/shadcn-admin, which had run before; the rule is now to force them only when the project lists none, and to stop pnpm re-checking packages at start. shadcn-admin was run again afterwards and reads Running.
27. A project whose start command launches Tauri was treated as a web project and failed. It is now turned away as a desktop app.
28. PHP (Laravel) and Ruby on Rails apps carry a package.json for their page assets and were taken for Node projects; they failed with raw errors or were shown as ready with nothing to run. Both apps now recognise them and say what they need.


Buttons pressed on real repositories, 28 November: "Run on the Mac instead" in both apps (N3rson/Solar-System-3D: the tab run was replaced by a sealed run that reads Running); Remove in both apps, with the trial folder count going to 0 (stefanprodan/podinfo in both; N3rson/Solar-System-3D in the web app).

## Checked on 28 November, second pass (real repositories)

| What | Web app (fresh copy, WebKit, `scripts/prove-real.ts`) | Mac app (its own controls, through accessibility) |
|---|---|---|
| Videos | jesseduffield/lazygit: five listed with their real titles | the Videos menu is there; the catalog file holds the same five titles. The menu was not opened |
| Catalog | lazygit stays listed after Remove, with its last state and "tried 1 time" | shown at the next start with last state and counts; "Try again" pressed for lazygit, which ran again |
| A tool that opens no page | lazygit lands as "Ready: type to it" | the same; `./.coolimac-app --version` typed and its answer read |
| Sleeping and waking | stefanprodan/podinfo, sleep set to 18 seconds: Asleep, then Wake, then its page answered 200 | the same repository: the Asleep note read, Wake pressed, its page read |
| One command with limits | lazygit: the version command's answer read; `sleep 30` stopped at a 4-second limit | `sleep 30` stopped at a 4-second limit |

| Videos found by search | stefanprodan/podinfo: one found and listed; pressed, and YouTube's player loaded it in the page (picture looked at: `real-video-player.png`) | satnaing/shadcn-admin: two found; the first chosen from the Videos menu played in the app's player window (picture looked at: `real-native-video-player.png`) |
| Write code and run it | 13 languages offered; Python, Swift and C++ starters run from the page; `test/code.test.ts` runs every language's starter inside the seal, checks code cannot list the home folder, and checks the time limit | the JavaScript starter run; a typed program printed 42 and was refused the home folder (EPERM). Other languages were not run in the Mac app |

| Every language | `test/code.test.ts`: all 13 starters | `Coolimac --languages`: all 13 starters pass through the app's own engine, and a test runs that |
| Files editor | N3rson/Solar-System-3D: Files listed 9 text files, none from node_modules; the page's title was changed and saved, and its running page then served "Changed in Coolimac" | the same repository: title changed in the Files window and saved; its running page then served "Changed in the Mac app" |

Both files editors have a test that they list only the project's own text files and refuse to read or write outside the project, by path or through a link.

| Video sources and notes | jesseduffield/lazygit: the list showed five named in its README and more found by search; a note written under the first video was read back from the Catalog | the same repository: the app's catalog file held five from the README, three from search and three from its author's channel; a note typed in the Videos window was kept in that file. The Videos window's own text was not read |

| Shorts | louislam/uptime-kuma: three Shorts listed; one pressed and played in an upright player, 270 by 480 (picture looked at: `real-short-player.png`) | the same repository: three Shorts in the app's catalog file; one played in an upright player window, 360 by 672 (picture looked at: `real-native-short-player.png`) |

| Monaco | N3rson/Solar-System-3D: the file opened in Monaco, its text in 9 colours (counted in the page; picture looked at: `real-files-editor.png`); the title change saved and was served; code ran from the Monaco code box. Text was put in through the editor's own interface, not typed | "Write code": picture looked at (`real-native-code-editor.png`); a line typed with the keyboard ran and printed 42. Files window: a title typed with the keyboard was saved and served by the running page (picture looked at: `real-native-files-editor.png`) |

| Videos page and daily picks | jesseduffield/lazygit: the page showed six picks (three videos, three Shorts) and fourteen videos; pressing the first pick opened a player 860 by 484 (picture looked at: `real-videos-page.png`). `test/code.test.ts` checks the picking rules | from the app's real catalog of six repositories: thirteen picks shown in the Videos window (picture looked at: `real-native-videos-page.png`); `Coolimac --picks` printed the same kind of list twice running. No Play button was pressed in that window |

| Made for the Mac | yt-dlp/yt-dlp: with the setting off, none of the listed videos named Windows, Linux or Android; with it on, two Windows install videos appeared | through the code its Videos window uses (`Coolimac --picks --all`): 35 videos, none made for another system; the two Windows videos still in its saved file are dropped as the file is read. The window's own rows could not be read as text. A test holds both apps to the same answer for twelve titles |

| Online on this Mac | `node scripts/prove-online.ts QuantumNous/new-api`, every step passed: tried in the page; "Put it online" offered `new-api.localhost`; that address, asked of Coolimac's own port, gave the program's own page; the program was killed and came back at the address by itself; Coolimac was stopped and started and it came back by itself; "Take offline" closed the address | its "Put it online…" button opens the web app at the hand-over address, which now starts the repository there and puts it online. That path was not run after this change |

| A database of its own | yt-dlp/yt-dlp in the page: Database pressed, the button then read "Database: SQLite", and a command run in it stored a row and read it back, with DATABASE_URL pointing into its own folder. `test/code.test.ts` covers seeding, the program being told, and taking it away | through the engine (`Coolimac --database-check`, and a test that runs it): no database is told of before, and after one is given a command stored 42 and read it back. The window's Database menu was not pressed |
| Online, handed over from the Mac app | `node scripts/prove-online.ts stefanprodan/podinfo --handover master`, every step passed: the hand-over address opened "Put it online", the repository was fetched and put online at `podinfo.localhost`, came back after its program was killed and after Coolimac restarted, and was taken offline | its button was not pressed in that run |

| The run record | `node scripts/prove-record.ts N3rson/Solar-System-3D d3a9af0…`, every step passed: an older version run once, its entry written (worked, page 200 titled "Solar System", output kept), its files deleted and the record kept; tried again, that version was fetched and run from the record and the page offered "Scan the new version (5085e18)"; a file changed here was written into the record and put back on the next run (title became "Altered for Coolimac"); the scan made a second entry for the newer version without that change; tried again, the newest version ran from its entry. Picture looked at: `real-run-record.png` | not built |
| The run record, Mac app | In the real app window, driven by accessibility scripts, on N3rson/Solar-System-3D: "Run once" ticked and an older version pasted (`…/tree/d3a9af0…`): its entry was written (worked, page 200 "Solar System") and no trial folder was left on disk. Pasted again in the ordinary way: the window read "Run the way its record says this version (d3a9af0)" and offered "Scan the new version"; pressing it made a second entry (5085e18). A file was changed in the Files window with a real mouse click and real key presses and saved: the change was in the record; after Remove and pasting again the page served began with the typed words. Record window pictured and looked at: `native-run-record.png`. The test change was then taken out of the record | — |
| Postgres and MySQL | Web app: two automated tests (`test/code.test.ts`: seeded, asked through its own client, reached from inside the seal on its one port while another port on this Mac was refused, container gone when taken away), and in the page on the real yt-dlp/yt-dlp for both kinds: the button read "Database: Postgres" / "Database: MySQL", a table was made and read back in the page's "Ask" box (PostgreSQL 17.11, MySQL 8.4.13), a command run in the repository reached the database from inside the seal, and after "Take it away" Docker listed no container. Mac app: `Coolimac --served-check postgres` and `mysql` gave the same four results from its engine; in the real window yt-dlp was given Postgres from the Database menu, a command typed to it reached the database from inside the seal, the "Ask it something" window answered `select version()` (pictured and looked at: `native-postgres.png`), and after "Take it away" Docker listed no container. Later the same evening MySQL was also chosen in the Mac app's window for yt-dlp: a command typed to it reached the database from inside the seal, "Ask" answered 8.4.13 (picture looked at: `native-mysql.png`), and after "Take it away" Docker listed no container | — |
| Docker languages | Web app: the test that runs every offered language's starter passed with 39 languages (13 on this Mac, 26 in Docker); in the page, PHP, Kotlin and Haskell starters were run and printed their line. Mac app: `Coolimac --languages` ran all 39 starters and each printed its line; in the real Write code window Kotlin, C# and Haskell were chosen and run and each printed its line. No container was left afterwards | — |
| storytold/gridcraft | Pasted into the web page: built with Trunk in about four minutes, read "Running", its page answered 200 titled "GridCraft"; the picture `real-storytold-gridcraft.png`, looked at, shows the spreadsheet drawn (ribbon, grid, sheet tab). It took four tries: desktop-web refused it, then Trunk could not fetch wasm-bindgen, then wasm-opt; all four are in its run record | not run in the Mac app |
| The storytold apps (14), web app | Pasted into the page one by one; each picture named here was looked at. **Run, picture looked at:** gridcraft (spreadsheet drawn; also in the Mac app window, `native-storytold-gridcraft.png`), soundcraft (a multitrack editor with tracks and clips), designcraft (its welcome screen with page sizes). **Also run, pictures looked at later:** vectorcraft (welcome screen with tools), pdfcraft (its tool list), wordcraft (templates), cadcraft (a drawing with its tool sets), deckcraft (a sample slide deck), figcraft (an empty design canvas with its panels). **Not known:** effectcraft (its page still read "Loading EffectCraft…" 2.5 s after opening, when the picture was taken). **Ready to type to, no page:** lightcraft. **Not working:** photocraft (built with this Mac's Rust; in the browser the app stops: "time not implemented on this platform"), filmcraft (desktop-web, which shows an eframe window as a page, refuses an eframe that is not the one published on crates.io), artcraft-services (its download timed out once, not tried again) | — |
| The thirteen that failed before, web app | **Now run:** morluto/rea and NousResearch/hermes-agent (ready to type to). **Still not working, with the reason found:** Doodle3D-Transform (starts on Node 16 and its page answers, but the page is empty: two packages it takes from GitHub arrive unbuilt), wqty123/dsh-browser (a plugin of another program, DeepSeek Harness, whose parts it names but does not contain), iamlukethedev/Hermes3D (Next.js's Turbopack fails inside; the repair step then refused Coolimac's own install command, a fault passed to the other session), paperclip (its own built-in Postgres's setup was killed), deepseek-harness (its build stops with exit code 1), openclaw (pnpm refuses: its lockfile does not match its patched packages), reactive-resume (pnpm keeps its store outside the folder, and it needs further services), anomalyco/opencode (still building after 17 minutes; unknown). genoffice, principle-app and OmniRoute stopped on files of this project because my test data folder was inside it. Rerun from a folder outside it: **myreceiptt/principle-app now runs** (picture looked at: its home page with menu, Store, Spaces, Labs, Media); genspark-ai/genoffice reads Running and its page has the title "GenOffice Docs", but the picture is empty, so **not working**; cheaper-inference/OmniRoute was still installing after 20 minutes, **unknown** | — |
| Fault of my own, on this Mac | While testing the Rust pin rule I ran `rustup toolchain list` in a scratch folder pinning Rust 1.100.0; rustup installed that Rust (1.3 GB) into `~/.rustup/toolchains/1.100.0-aarch64-apple-darwin` at 21:08. It was not removed; that is the owner's to decide. The rule's check no longer calls rustup | — |

Sleeping is judged by whether anything holds a connection to the program's port, looked at every 5 seconds; a visit shorter than that between looks can be missed. With the real 20-minute setting it was not waited out.

## Not done, and unchecked

- **Online means on this Mac, at an address this Mac answers.** Coolimac listens on this Mac only, so the address is reached from this Mac. For other devices or the internet to reach it, Coolimac has to be started listening beyond the Mac and the address has to point at the Mac; neither was done or tried. There is no HTTPS for these addresses. A dev server that refuses names it does not know would refuse a custom domain; only `*.localhost` names were tried.
- The separate-server way (Servers, Projects, Deployments, as in Coolify) is still in the web app; nothing was deployed to a separate server, and the page no longer leads there from "Put it online".
- The run record has no automated test; it was checked by the runs above on one repository in each app. The version is read from the downloaded archive itself; when it cannot be read, nothing is recorded for that try. A Postgres or MySQL started again from a record starts empty (seed only): what was in it before is not kept.
- Driving the Mac app's editor through accessibility alone (without a real click) made Monaco insert lines of its own; a real keyboard does not do this as far as was seen, but it was seen only in that one check.
- A Docker language is offered only when compiler's image for it is on this Mac; on a Mac without the owner's compiler images none is offered. The memory limit of a Docker run is at most 2048 MB.
- In the web page, a tall dialog's title sits a little outside its box (seen in `real-run-record.png`); not fixed.
- The Mac app's "Put it online…" was pressed once: Safari opened the web app at the hand-over address. The web app was at the owner's sign-in screen, so the form after signing in was not seen.
- Five repositories is a small sample. Vue and Svelte projects in the tab are untested on real repositories. `import.meta.glob`, Tailwind and Vite plugins are not supported in the tab; such projects go to the Mac lane or report a problem.
- Compiler's containers are used for two things only, as the owner allowed on 28 November: Postgres and MySQL databases (J22) and the languages this Mac has no tool for (J23, 26 of them). Everything else is still done with the seal (J9, J10). Compiler's other databases (MariaDB, Mongo, Redis, ClickHouse and the rest) and its remaining languages are not in either app.
- GitTube's AI judge is in both apps, switched off unless the owner turns it on (J19). Where it is off, its absence shows: for N3rson/Solar-System-3D the rule kept a video about a different solar-system project ("Solar System 3D simulation on Python 3"), because the name is plain words and the description's words matched. For Shorts the rule was tightened (the description's words no longer count), after two unrelated Shorts were kept for the same repository. An AI judge would use the owner's Claude account; it was not added without his say.
- The web page's file list had collapsed to one row once Monaco was beside it; it was given a fixed height. That fix was not looked at again in a picture. The search asks YouTube's results page directly, as GitTube's plain read does; if YouTube changes that page, no videos are found and nothing else breaks (not tested).
- **A tried page acting on the web app with the owner's sign-in.** Examined on 28 November against the running app: every changing request under `/ui/` is refused without a special header (a request without it got 403 "Missing UI header."), and a page on another port asking leave to send that header is refused (403, no permission headers), so a browser will not send it. The terminal uses the same requests, not WebSockets (read in `src/web.ts` and `ui/app.ts`). Not examined: every reading (GET) address for side effects, and the sign-in and sign-out addresses.
- The tab server has no automated test of its own; it was exercised only by the real repositories above.
