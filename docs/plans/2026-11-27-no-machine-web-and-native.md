# Plan — Coolimac with no Linux machine: the web app and the native app

**Date:** 2026-11-27
**From:** the owner's goal of 27 November: "get this project working as stated. web app AND native app in swift". As stated by him that day: the reason for Coolimac is to avoid the Linux machine (it took 6 GB, and a whole machine sat under every repo); small things should not cost what big things cost.

| Item | What | Status | Checked |
|---|---|---|---|
| N1 | Run a repo directly on the Mac, sealed by macOS, with no machine (`src/native.ts`) | done | 2026-11-27 |
| N2 | The web app's "Try a repo" uses N1; the Linux machine is off unless asked for | done | 2026-11-27 |
| N3 | The native Mac app in Swift (`native/`), built as `native/build/Coolimac.app` | done | 2026-11-27 |
| N4 | Tried with real GitHub repositories | **not done by the session**: see below | |
| N5 | Small JavaScript and Python projects run in the browser tab (WebAssembly) | not started | |
| N6 | Python, Rust and Go projects run directly on the Mac, sealed | not started | |

## What was built

- **The seal.** A repo's program is started through macOS's own `sandbox-exec` with a profile written for it: reading anything under `/Users` or `/Volumes` is refused except its own folder and Node itself; writing is refused everywhere except its own folder; connecting to this Mac's own services is refused. It may listen on its port and reach the internet to install its packages. No Docker, no virtual machine, no Apple `container`.
- **Two ways of running, chosen from the files at the top of the repository.** A plain web page (`index.html`, no `package.json`) is served as its files and nothing is run. A Node project (`package.json`) is installed and started as a sealed Mac program on a port the Mac chooses. A Python, Rust or Go project, and a repository that only says how to run in Docker, are turned away with the reason.
- **The web app** (`server.ts`, `src/tryrepo.ts`, `ui/app.ts`). With the machine off, which is now the default, the first page after signing in is "Try a repo" and the menu leaves out the screens that only work with Docker. The page shows each repo's state, an Open button, its output, and Remove, which stops it and deletes its folder. Everything is stopped when the app closes. `COOLIFY_ENGINE=machine` turns the Linux machine and the Docker-based screens back on. The pages now say Coolimac.
- **The native app** (`native/`, Swift and SwiftUI). A window with a box to paste a GitHub address, the list of repos being tried, and the running repo shown inside the window. The same two ways of running and the same seal, written in Swift. `node scripts/build-native.ts` builds `native/build/Coolimac.app`, signed for this Mac only.

## Checks run on 2026-11-27

| Check | Result |
|---|---|
| `tsc --noEmit`; `npm test` | clean; 58 of 58 |
| A probe program written by the session, run through `src/native.ts` | Installed a package from the internet. Refused: listing the home folder, listing Projects, reading a file in the home folder, writing outside its folder, reaching another program on this Mac (port 8389). Allowed: writing inside its folder |
| `test/tryrepo-native.test.ts`: the web app's whole flow, with a stand-in for GitHub handing over a Node program and a plain page written in the test | 3 of 3: downloaded, unpacked, sealed, started, served; the seal held; the output was readable; Remove left no folder and no program; a link pointing outside the repository was not served; a Docker-only repo was turned away and nothing was downloaded |
| `scripts/try-page-check.ts` in WebKit, against the running web app | 4 of 4: titled Coolimac; first page after signing in is Try a repo; the menu has no Docker-only screens; no page errors |
| `swift build -c release` | built |
| `Coolimac --selftest <probe folder>` (the Swift engine, no window) | Same result as the web app's probe: home folder, outside writes and this Mac's services refused; nothing left on disk |
| `Coolimac.app` opened | Running; macOS reports one window, "Coolimac", 980 by 652 |

## Not done, and why

- **No real GitHub repository was run by the session.** Three attempts to try real repositories were refused by the session's own safety layer before they ran, with the reason "Unauthorized Access": running someone else's repository on the owner's Mac is not something the session is allowed to do by itself. So the fetch from the real GitHub, and the behaviour of real projects (their size, their start scripts, their ports), are **unchecked**. The owner can check them by pasting a repository into either app.
- The native app's window was opened and counted, not looked at: its screen has not been seen by the session, and nothing was pasted into it.
- A Node project that needs a build tool compiled for Linux, a database, or secrets will fail; nothing asks for settings yet.
- `sandbox-exec` is marked deprecated by Apple (web search of 2026-11-27, Google's AI answer; not read on Apple's own page).
- The sealed program can still reach the internet and the home network. Only this Mac's own services and files are refused.
- The native app needs Node installed on the Mac for Node projects; it finds it through the login shell.

## Departures

- The project's `CLAUDE.md` says TypeScript only. The native app is Swift, by the owner's direction of 2026-11-27.
- The frozen spec's R-33 makes a Linux Docker engine the localhost server. With the machine off, the Docker-based parts of the spec (servers, deployments, databases, the proxy) are not available; they return with `COOLIFY_ENGINE=machine`.
