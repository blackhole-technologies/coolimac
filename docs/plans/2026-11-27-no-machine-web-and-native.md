# Plan — Coolimac with no Linux machine: the web app and the native app

**Date:** 2026-11-27
**From:** the owner's goals of 27 November: "get this project working as stated. web app AND native app in swift", then "complete … do not stop until it is 10/10". As stated by him that day: the reason for Coolimac is to avoid the Linux machine (it took 6 GB, and a whole machine sat under every repo); a small thing should not cost what a big thing costs.

| Item | What | Status | Checked |
|---|---|---|---|
| N1 | Run a repo directly on the Mac, sealed by macOS, with no machine | done | 2026-11-27 |
| N2 | The seal holds against ways out other than files (clipboard, other apps, screen, keychain, other programs, the network) | done, with one limit named below | 2026-11-27 |
| N3 | How to run a repo is chosen from its files: pages, Node, Python, Go, Rust, command-line tools | done | 2026-11-27 |
| N4 | The web app | done | 2026-11-27 |
| N5 | The native Mac app in Swift | done | 2026-11-27 |
| N6 | Both apps decide the same and seal the same, held by tests | done | 2026-11-27 |
| N7 | Tried with real GitHub repositories | **not done**: the session was refused a fourth time on 2026-11-27. `scripts/prove-real.ts` is written and has never been run | |
| N9 | Both apps taken end to end through their real page and real window, with the projects in `examples/` | done; these are projects the session wrote, not real repositories | 2026-11-27 |
| N8 | Small JavaScript and Python projects run inside the browser tab (WebAssembly) | not started | |

## How to run them

- **Web app:** `node bin/coolify.ts` starts it and opens Safari at `http://127.0.0.1:8389/`. The first visit creates the owner's account. With no Linux machine, which is the default, the first page is "Try a repo".
- **Native app:** `node scripts/build-native.ts` builds `native/build/Coolimac.app`; open it like any app.
- **Checks:** `npm test` (103 tests; the native app's are skipped if it has not been built).

## What a repository can do when it runs here

Every program a repository starts runs inside macOS's own sandbox (`sandbox-exec`) under a seal written for it. Each line below is an automated test that runs the attempt under the app's real seal (`test/seal-escape.test.ts`, `test/tryrepo-native.test.ts`).

| A sealed program… | Result |
|---|---|
| reads or lists anything in the home folder, or on another disk | refused |
| writes anywhere outside its own folder | refused |
| reads the clipboard | refused |
| launches another app outside the seal | refused |
| controls another app with AppleScript | refused |
| starts a background job outside the seal | refused |
| takes a picture of the screen | refused |
| opens the login keychain | refused (it sees no keychain at all) |
| reads the Mac's settings | refused |
| sees the list of running programs, or signals one | refused |
| lists other programs' temporary files | refused |
| connects to the internet directly | refused |
| connects to another program on this Mac | refused |
| reaches the internet through the app's proxy | allowed, to public addresses on web ports only |
| reaches this Mac, the home network or a private address through the proxy, by address or by a name that points there | refused |
| writes inside its own folder | allowed |

It gets a home folder, a temp folder and caches of its own inside its folder, so nothing it installs lands anywhere else. Removing a trial deletes that folder.

**The limit.** macOS's sandbox cannot stop a program from listening on every network address; four sets of rules were tried and none does. Node and Python programs are made to listen on this Mac only by a small hook the app adds (tested: not reachable at the Mac's network address). Any other program that listens more widely (Go and Rust servers do by default) still runs, and its trial says in plain words that other devices on the network can reach it while it runs.

A trial that uses more memory than one trial may (4 GB; `COOLIMAC_MAX_MEMORY_MB`) is stopped and says why.

## How a repository is run

Chosen from its files, in this order (`src/detect.ts`; the native app's `Detect.swift` follows it rule for rule):

| It has | It is run as |
|---|---|
| `package.json` with a `start`, `dev`, `serve` or `preview` script | A Node program, started with that script, with the package manager its lock file names when this Mac has it (pnpm, bun, yarn; npm otherwise). Vite, Next, Astro, Nuxt and Angular are passed the port they would otherwise ignore |
| `package.json` with only a `build` script | Built, and the page it builds is shown |
| `package.json` with a `bin` | A command-line tool: installed, and typed to |
| Python (`requirements.txt`, `pyproject.toml`, `setup.py`, or a usual script) | In an environment of its own (uv when this Mac has it). Django, Streamlit, Gradio, FastAPI and the like, and Flask are each started their own way; a program that serves is started; a script or a command-line tool is typed to |
| `go.mod` | Built. A program that serves is started; a tool is typed to; `cmd/<name>` is found |
| `Cargo.toml` | Built. A web program is started; a tool is typed to; a desktop app that opens its own window is turned away |
| `index.html` (at the top or in `public`, `docs`, `site`, `www`, `dist`) | Shown as it is. Nothing is run |
| only a `Dockerfile` or compose file | Turned away: Docker needs a Linux machine |
| none of these | Turned away, with the reason |

A program that ignores the port it is given is found by the port it actually opened. A program that needs a tool this Mac does not have is turned away naming the tool.

## What each app has

| | Web app | Native app |
|---|---|---|
| Paste a GitHub address (`owner/name`, a github.com address, or one pointing at a branch and folder) | yes | yes |
| Licence shown, with "respecting it is up to you" | yes | yes |
| States: working, running, ready (a tool), ran and stopped, failed with the last line it printed, cannot run here with the reason | yes | yes |
| Open the running page | a button that opens it in a new tab | shown inside the window, and "Open in browser" |
| Output | a link to everything it printed | a toggle beside the page |
| Type to a tool | a real terminal in the page, sealed | a command box, sealed; output below |
| Keep a copy to work on | downloads the files as a `.tar.gz` | copies the files to a folder the person chooses |
| Stop; Remove (stops it and deletes its folder) | Remove | Stop and Remove |
| Everything stopped when the app closes | yes | yes, and its folders are deleted |

## Checks run on 2026-11-27

All with stand-in repositories and probe programs written by the session.

| Check | Result |
|---|---|
| `tsc --noEmit`; `npm test` | clean; 103 of 103 |
| The seal against ways out, under the app's real seal (`test/seal-escape.test.ts`) | 17 of 17 |
| How to run, from files (`test/detect.test.ts`) | 10 of 10 |
| The web app's whole flow, with a stand-in for GitHub, in a data folder with a space in its name (`test/tryrepo-native.test.ts`) | 14 of 14: Node, Python, Go and Rust programs; a built page; a plain page; a tool and its sealed terminal; a program that ignores its port; Node and Python kept to this Mac; the warning for a Go program that is not; the memory limit; keeping a copy; Docker-only turned away; Remove leaving nothing |
| The native app held to the web app (`test/native-app.test.ts`) | 8 of 8: the same decision on 41 kinds of repository with four sets of installed tools (164 comparisons); the same seal, character for character, for five sets of tools; Node, Python, Go, Rust and page stand-ins run through the Swift engine with the same results; the Swift proxy's refusals |
| The web app's home page in WebKit (`scripts/try-page-check.ts`) | 4 of 4 |
| The native app's window, drawn off screen with sample trials (`Coolimac --render`) and looked at | The list with states, the description and licence, the buttons, the network warning, the command box and output all draw as intended |
| The native app opened | Running; macOS reports one window, "Coolimac", 980 by 652 |

Found and fixed on the way: the first seal still let a program read the clipboard, launch other apps, capture the screen, read other programs' temporary files, signal other programs, read settings and reach the home network; a rule meant to keep other devices out did nothing and was removed; a space in the data folder's name ("Application Support") broke Node programs in both apps; Foundation's path resolving dropped `/private`, which would have made the Swift seal wrong for a folder under `/tmp`.

## End-to-end runs on 2026-11-27, with the session's own example projects

The eight projects in `examples/` were written by the session. A stand-in for GitHub (`scripts/fake-github.ts`) serves them. The owner said the same day that these do not count as complete; they show the apps' own paths work, not that real repositories run.

| Run | What it does | Result |
|---|---|---|
| `node scripts/prove-web.ts` | A fresh web app in WebKit: creates the account, pastes each example, opens what runs, types to two tools in their terminals, downloads a copy, removes everything | every step passed |
| `node scripts/prove-native.ts` | The Mac app started with `--prove`: its real window, the same eight examples through the code its buttons call, the page read from inside the window, pictures of the window taken by macOS | every step passed |
| `node scripts/prove-native-clicks.ts` | The Mac app started normally and worked from outside through macOS accessibility: address box filled, Run, Stop, a command typed to a tool, Remove pressed | every step passed |

Pictures are in `docs/proof/`. Changed on the way: "Keep a copy" in the web page was swallowed by the page's own link handling; the Mac app's buttons had no names for accessibility; a newly added repository was scrolled out of the Mac app's list; the Mac app left a trial folder behind after a forced quit and now clears leftovers when it starts.

## Not done, and why

- **No real GitHub repository was run by the session.** Three attempts were refused by the session's own safety layer before they ran ("Unauthorized Access"): running someone else's repository on the owner's Mac is not something the session may do by itself. So the fetch from the real GitHub and the behaviour of real projects are **unchecked**. The owner can check by pasting a repository into either app.
- The native app's "Keep a copy" asks where with a system panel; the copying was run, the panel was not pressed.
- N8: nothing runs inside the browser tab by WebAssembly. A plain page already runs in the tab because it is only files.
- Nothing asks a repository for the settings or secrets it needs; a project that needs a database or keys will fail and say what it printed.
- `sandbox-exec` is marked deprecated by Apple (web search of 2026-11-27; not read on Apple's own page).
- The original Coolify-style screens (servers, deployments, databases, the proxy) need Docker and are off unless `COOLIFY_ENGINE=machine`.

## Departures

- The project's `CLAUDE.md` says TypeScript only. The native app is Swift, by the owner's direction of 2026-11-27. Two small hook files (one JavaScript, one Python) are written into a trial's folder at run time from text inside `src/native.ts` and `Engine.swift`; they are not source files of the project.
- The frozen spec's R-33 makes a Linux Docker engine the localhost server. With the machine off, the Docker-based parts of the spec are not available.
