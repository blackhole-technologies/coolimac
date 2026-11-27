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
| J5 | From coolimac: "Put it online" on a tried repository makes it an application on a server of the owner's own | done in the web app; the Mac app hands the repository to the web app. **No real server was deployed to** | 2026-11-28 |
| J6 | Real repositories, pasted through each app's own page or window | five ran in both apps | 2026-11-28 |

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

Faults these found, none of which the session's own example projects had shown:

1. Both apps forced production mode, so npm left out build tools (Vite itself).
2. Node behind a version manager's link could not be followed inside the seal; npm could not launch install scripts.
3. A repository that ships `node_modules` made on Windows had launchers that would not run.
4. A stored package without the packages it needs beside it lost its list of exports (`react-dom`).
5. The newest Python broke an older pinned Streamlit; projects now get the Python they name, else 3.12, fetched once by `uv`.
6. A Go repository with two programs had the wrong one built.
7. pnpm stopped with an error over unapproved build scripts.
8. Styles that packages carry inside them were dropped in the tab; the page ran unstyled. Found only by looking at the picture.

## Not done, and unchecked

- **No deployment to a real server.** There is no server to deploy to from this session. "Put it online" was checked as far as: the page says what is needed when no server exists (WebKit), and with a server the application is created from the repository's address (`test/api.test.ts`). Building and starting it on a server was not run.
- The Mac app's "Put it online…" was pressed once: Safari opened the web app at the hand-over address. The web app was at the owner's sign-in screen, so the form after signing in was not seen.
- Five repositories is a small sample. Vue and Svelte projects in the tab are untested on real repositories. `import.meta.glob`, Tailwind and Vite plugins are not supported in the tab; such projects go to the Mac lane or report a problem.
- Compiler's other two ways of running (short-lived containers, sleeping pens) use Docker and are left out: Docker on a Mac needs a Linux machine.
- GitTube's catalog and videos are not in either app.
- A page run in the tab or on the Mac is served on its own port. A hostile page there could still send requests to the web app on port 8389 with the owner's cookie (same host, different port). Not examined.
- The tab server has no automated test of its own; it was exercised only by the real repositories above.
