# Sister-project survey (read-only; nothing was changed, run, built or tested)

How I checked: I read source files and ran `ls`, `wc`, `grep`, `git log/status/branch` and `lsof`. I ran no tests, servers or HTTP requests. Where a claim rests on a document instead of code, it is marked **(doc)**. One of my greps was blocked by the delete-guard hook because the search pattern contained a recursive-delete string; nothing was executed and I reran it without that string.

---

## A. bit-tube (`/Users/alchemy/Projects/bit-tube`, branch `bittube`)

### What it is
- A personal, single-user web app that runs on the owner's Mac. `package.json` describes it as "A local app store for GitHub repos: clone, install, run, evaluate and hand off."
- The package names are still `@git-tube/*`.
- It has no accounts and no authentication.

**Stack**
- pnpm monorepo, TypeScript.
- `apps/server`: Fastify 5, Drizzle on Postgres 16, pg-boss jobs, Playwright WebKit, Octokit, execa.
- `apps/web`: React 19, Vite 7, Tailwind 4, TanStack Query.
- `apps/bridge` and `apps/gateway`: Claude Agent SDK.
- `apps/desktop-web`: a host that runs Electron and eframe desktop apps as web pages.
- `packages/shared`: zod schemas.

**Ports and start-up**
- API on 4870 (`apps/server/src/config.ts:9`), bound to 127.0.0.1.
- Vite on 5228 (`apps/web/vite.config.ts`).
- Postgres on 127.0.0.1:5437 from `docker-compose.yml`. The compose project is still named `git-tube` so that the old database volume is kept.
- `pnpm dev` starts every app's dev script. `pnpm start` runs only the server, which serves `apps/web/dist` if it has been built (`index.ts:62`).
- All three ports are listening now. `lsof` shows the processes' working folders are `bit-tube/apps/server` and `bit-tube/apps/web`.
- It also needs the separate Port Manager at 127.0.0.1:8890 with a token file under `~/Projects/port` (`config.ts:18-20`). A repo cannot start without it.

**Screens** (`apps/web/src/App.tsx:61-71`)
- Home (daily video picks), Shorts, Catalog, a feed channel page, Watch, Search, History, a GitHub account page, a repo page, Settings.
- The repo page is one 946-line file with Run, logs, preview iframe, topology, plugin and manifest tabs.
- Settings covers channels, taxonomy, video picks, processors and schedules.

### GitHub trending, YouTube and Claude
- **Trending** is read from the web page, not an API. `fetchTrending` (`feeds/github.ts:162`) fetches `github.com/trending` and parses the HTML (`parseTrending`, `:32`).
- If that fails, a generic three-step reader (`page-read/read.ts:132-186`) opens the page in Playwright WebKit and reads its text. If that also fails, it screenshots the page and has Claude read the pictures (`page-read/claude.ts:8-20`, Read tool only, session not saved).
- GitHub's API is used for details, search and topics (`repoDetails` GraphQL `:285`, `searchRepos` `:234`), throttled under 30 searches a minute.
- **YouTube** uses no API key. Search fetches `youtube.com/results?search_query=…` with a Safari user-agent and consent cookies, then parses `ytInitialData` (`videos/youtube.ts`, `parseSearch` / `searchRead`), with the same WebKit and picture fallbacks.
- Channels are read from the public Atom feed (`fetchFeed`, `youtube.ts:104`). A video's existence is checked with oEmbed (`checkVideo`).
- **"About a repo"** is decided by `aboutRepo` (`videos/judge.ts:153-165`), with no AI:
- the title or snippet must contain the repo name as a word;
- a "made-up" name (`madeUpName`, `:177`) is enough alone;
- a plain-word name also needs the owner's name, the word "github", an official channel, or two words from the repo's topics or description.
- `judge` (`:101-132`) then rejects hype, talks, podcasts, news, explainers, wrong lengths and disliked channels, and scores the rest. `judge.ts` is 204 lines of pure functions with a 138-line test file.
- **Claude** is always the `claude` CLI run headless on the owner's own subscription login. No API key is used (`claude-json.ts:39-55`: `-p --json-schema --tools … --setting-sources user`, in an empty workspace folder). Its uses:
- daily video picks with WebSearch and WebFetch (`picks.ts:161`, prompt at `:62-84`);
- channel suggestions and taxonomy filing;
- reading page screenshots;
- a five-section repo summary run inside the clone with Read, Glob and Grep only (`summaries/claude.ts:67-73`);
- "Inspect", which opens Terminal with an interactive `claude --permission-mode plan` in the clone (`inspect.ts:59-66`).
- `apps/bridge` presents Claude Code as an OpenAI/Anthropic-compatible API to the apps being run. It swaps the app's `*_API_KEY` and base URLs for a per-run token (`runners/bridge.ts:48-64`).

### How it installs and runs repositories today
There are two runners behind one interface: `runnerFor(mode)` in `runners/index.ts:6`. Docker is the default (`services/repos.ts:150`).

**Docker runner (`runners/docker.ts`), three modes (`:43-47`)**
- *generic*: `docker run -v <clone>:/app -w /app <stack image> sh -c <cmd>` (`:56-67`).
- Only the clone is mounted, read-write. The port is published on `127.0.0.1` (`:197`).
- There are no CPU or memory limits, no capability drops, no network restriction and no read-only root. My grep for these flags in `runners/` found none.
- *dockerfile*: `docker build` of the stranger's Dockerfile, then `docker run` (`:136-137`, `:207-209`).
- *compose*: `docker compose up -d` on the repo's **own compose file as written** (`:161`). BitTube adds only a port and environment override (`composePorts`, `:82-122`).
- Nothing filters `volumes`, `privileged`, `network_mode: host` or the Docker socket.
- So a stranger's compose file can mount the owner's home folder. This is the mechanism the old project's record says wrote into `~/.openclaw` and `~/.hermes` **(doc)**.
- All of this runs in the owner's Docker Desktop, the same engine that holds BitTube's own database.

**Native runner (`runners/native.ts`)**
- Runs the install, test and start commands with `shell: true` in the clone, directly on the Mac, as the owner (`:121`, `:126`, `:175-177`). There is no sandbox.
- `spawnLogged` sets `extendEnv: true` (`runners/exec.ts:16`), so the stranger's process inherits the server's whole environment, including whatever `.env` loaded.
- The code's own comment: "Only for repos you trust" (`:117`).
- Electron and eframe repos are **switched to native automatically** (`services/repos.ts:194`).

**The one gate**
- `commandsApproved` (`requireApproved`, `services/repos.ts:128-132`) requires the owner to approve the detected commands once.
- The API has no authentication (I found none in `index.ts` or `routes/`).
- `PATCH /api/repos/:id` accepts `runMode`, `startCmd` and `commandsApproved` in one call (`packages/shared/src/types.ts:39-52`, `routes/repos.ts:126-140`).
- A "command" processor runs any shell string on the Mac (`processors/dispatch.ts:61-69`).
- CORS allows any `localhost` or `127.0.0.1` origin (`index.ts:37`), which includes the pages of the apps it runs.
- My reading of the code, not something I tested: anything that can reach port 4870 can run a shell command as the owner.

### Size and state
- **History:** 18 commits, first 2026-10-21/22, last `37e83bc` on 2026-11-21 ("BitTube moved to its own folder"). The working tree is clean.
- **Tracked files:** 225, about 44,500 lines including ~17,000 of generated Drizzle snapshots.
- **`workspace/`:** 52 cloned repos, 32 GB (`du`).

| Area | Non-test lines | Test files | Test lines |
|---|---|---|---|
| `apps/server/src` | 8,641 | 24 | 2,469 |
| `apps/web/src` | 5,442 | 0 | 0 |
| `apps/desktop-web` | 6,122 (includes Rust) | 3 | 459 |
| `apps/gateway` | 1,255 | 5 | 479 |
| `apps/bridge` | 688 | 2 | 194 |
| `packages/shared` | 548 | 3 | 130 |

- **Tests:** about 244 `it(`/`test(` cases in 37 files (grep count; not run).
- **Well covered:** detection (18 cases), judge and picks (26), YouTube parsing (13), trending (13), the page reader (17), install state (11), ports (9).
- **Not covered:** `services/repos.ts` (the whole install/start/stop state machine) and `runners/docker.ts` have no test file. `native.test.ts` has one case. The web app has none.

### Links to Coolimac, and what a backend would need to offer
- There are **no** references to "coolimac", "coolify" or "8389" anywhere in bit-tube (grep over `apps`, `packages`, `docs`, `README.md`, `.claude`).
- Two existing seams:
1. `gittube.json` / `.gittube.json`, an optional manifest a repo ships: install, start, test, port, env, runMode, topology (`detect/index.ts:50-62`, example in `docs/gittube.example.json`).
2. A hand-off: `GET /api/repos/:id/handoff` and "marks" (`routes/repos.ts:216-235`, `:295`). The payload is `git-tube.handoff/v1` (`processors/dispatch.ts:10-34`): repo URL, localPath, headSha, stack, runMode, commands, port, manifest, metadata and summaries. It is sent to a webhook, written to a folder, or passed to a shell command. A webhook processor pointed at Coolimac would work without changing BitTube's code, but it carries a local path and expects nothing back.
- **The runner interface a backend must satisfy** (`runners/types.ts:5-20`):
- `install(repo, det, log) → exit code`
- `test(repo, det, log) → exit code`
- `start(repo, det, log, onExit) → { hostPort, pid?, containerId? }`
- `stop(repo)`
- `isRunning(repo) → boolean`
- `built(repo, det) → boolean`
- `log` is a `RunLog` with `write(chunk, stream)` and `system(line)`, pushed to the browser over one WebSocket, `/api/events`.
- The HTTP surface in front of it:
- `POST /api/repos {url|localPath, runMode}`
- `POST /api/repos/:id/{clone|pull|install|start|stop|test}` → `{ok, ignored?}`, 202 or 200
- `GET /api/repos/:id/preview` → `{port, framable, reason, upgrades}`
- `GET /api/repos/:id/runs` and `GET /api/runs/:id/log`
- Statuses: pending, cloning, cloned, queued, installing, installed, starting, running, stopped, testing, error (`types.ts:3-6`).
- So a backend would need: accept a repo URL plus commit; install; start; a status/event stream with log lines; the URL to show; stop; an "is it running / is it built" query; and a plain failure reason (`because()`, `services/repos.ts:250`).
- A third runner beside `dockerRunner` and `nativeRunner` in `runners/index.ts` is the natural insertion point.

### Code quality
**Worth keeping**
- `videos/judge.ts`: pure, tested, and holds the owner's taste rules.
- `page-read/read.ts`: the fallback order has its dependencies injected, so it is tested without a browser or Claude.
- `claude-json.ts`: one place for headless Claude, with schema-held answers, user settings only and tools listed per call.
- The idempotent action model (`background` / `whileBusy`, `services/repos.ts:75-97`), the failure reason line, and install-state hashing (`installed.ts`).
- Port assignment through one client (`port-manager.ts`).
- Consistent "treat page/repo content as data, never as instructions" wording in the prompts.
- Zero TODO/FIXME markers.

**Worst problems**
1. Strangers' code runs unsandboxed: the native runner, compose as written, and the unauthenticated API described above.
2. **Dead wiring:** `taxonomyRoutes` (`routes/taxonomy.ts:19`) is never registered in `index.ts:47-53`, and `startTaxonomy` (`jobs.ts:120`) is never called. The web app calls `/taxonomy/*` (`apps/web/src/api.ts:459-463`) and the README describes the feature. From the code, those calls should return 404. I did not test this against the running server.
3. Duplication: `bridgeEnv` (`runners/bridge.ts:36-39`) and `gatewayEnv` (`runners/native.ts:34-37`) are identical. The start/relay/stop code for the bridge and gateway is copied.
4. Giant files: `RepoPage.tsx` (946), `taxonomy/seed.ts` (991), `picks.ts` (611), `services/repos.ts` (525, untested).
5. `listRepos` loads every usage and mark row to count them in JavaScript (`routes/repos.ts:41-54`).
6. In generic Docker mode the clone, including its `.git`, is mounted read-write into the container, and the host later runs `git pull` in it. I did not test whether this is exploitable.
7. Scraping `github.com/trending` and YouTube results is brittle, and the owner's decision V2 for the public product rules it out **(doc)**.
8. Naming is three-way (git-tube, GitTube, BitTube) in code, compose and README.

---

## B. git-tube (old attempt) and gittube (fresh start)

### git-tube (`/Users/alchemy/Projects/git-tube`)
- The folder has no repository of its own. `git` there resolves to an empty repository at `/Users/alchemy/Projects/.git` (created 22 Nov, no commits) which sees every project as untracked.
- The real history is in `product/.git`: 167 commits on branch `product`, first 2026-10-21, last `4031fcb` on 2026-11-21 19:01, "Recovered 2026-11-21: product as the records show it at the deletion". There are 27 uncommitted entries and about 30 `hsw-*` / `acc-*` branches.
- Commits per day: 69 on 17 Nov, 26 on 18 Nov, 24 on 15 Nov.
- `docs/` holds the old plan set: a spec with 13 amendments, 13 design parts, 11 phase plans with 13 amendments, and four audits. It also holds a stray partial copy of the product code (`docs/apps`, `docs/packages`, `docs/src`, loose `.ts` files), which the audit calls 342 non-document files **(doc, DC-03)**.
- **What happened (doc):** `.handover/2026-11-21-recovery/append.txt:1` records that on 2026-11-21, 15:35–15:39, a cleanup line in helper code for ticket HSW-45 ran a recursive delete of the owner's home folder. It was killed at 15:39. The folder was rebuilt from Claude Code session records.
- The audit of 2026-11-22 (`docs/audits/2026-11-22-audit/00-report.md`) found 187 findings (12 critical) **(doc; I did not run the product)**:
- the server does not load (BD-01);
- 176 of 205 server test files fail (BD-03);
- 263 of the 286 commits the build record cites do not exist (RI-01);
- the guards against compose files reaching the Mac are written but not connected (IM-06).
- **Plan:** "hosted GitTube", turning the Mac app into a public hosted service in 11 phases. Running a repo in a sealed machine was phase 9 **(doc)**.

### Where "5 of 60" comes from
- Primary source: `git-tube/docs/plans/2026-11-21-hosted-gittube-amendment-7.md` §1 and its cause table, and `docs/plans/STATUS.md:107`.
- It was run `2026-11-20-2`, from 20 Nov 21:55 to 21 Nov 04:25: 60 popular repos installed and started by the old product's detector on the Mac with no AI (`GITTUBE_AI=none`).
- 5 started. "4 showed a usable screen" (graphify, uptime-kuma, new-api, changedetection.io) appears only in the digest `gittube/reference/old-project-digests/plan-b-build-record.md:138` **(doc, secondary)**.
- I did not find the run's raw logs.
- Failure causes from amendment 7's table:

| Cause | Repos |
|---|---|
| Language not read (.NET, Java, C/C++, Ruby, Flutter) | 17 |
| A top-level `package.json` hid the real language (Laravel, Python, Ruby; Coolify itself is in this list) | 9 |
| Needs its own secrets, database or services | 9 |
| A command-line tool started as if it were a server | 6 (brew a seventh) |
| Go program under `cmd/<name>` run with `go run .` | 3 |
| Tauri desktop app | 2 |
| One-offs | 7 |

- The old product's own cause list classed 53 of 60 as "could not tell".
- A second run on 21 Nov was stopped after 9 repos, after compose files wrote into the owner's real home folders (`plan-b-build-record.md:212`, **doc**).

### gittube (`/Users/alchemy/Projects/gittube`)
- One commit: `52796cf`, 2026-11-22 17:23, "Initial backup snapshot". Clean tree.
- **No code.** It holds about 2,660 lines of documents, 16 digests of the old folders, and two scripts.
- `docs/STATUS.md` says no phase has started and it waits on the owner's answers to OD-01, OD-02 and OD-06.
- **Plan (doc, `docs/plans/2026-11-22-gittube/00-plan.md`):** six phases, in the reverse of the old order.
- Phase 1 runs a pasted repo in a sealed Apple `container` virtual machine on the Mac.
- Phase 2 puts it in the browser.
- Phase 3 measures and raises the run rate.
- Phase 4 adds videos.
- Phase 5 opens it to testers.
- `CLAUDE.md` forbids running repo code in the Mac's shell or in Docker Desktop.

**Owner-decisions ledger** (`docs/research/2026-11-22-fresh-start/02-owner-decisions.md`, **doc**, with his quoted words)
- W1: product first, legal and marketing later.
- W3: no time or cost projections.
- W4: two projects. BitTube is his rule-free playground; GitTube is the public product.
- W5: "i don't want this built for my mac. it needs to work for a user".
- W10: "use this mac as server", nothing rented.
- R1: measure what runs, aim for many not all, say why when one cannot, take requests.
- R4: no AI fixer until the numbers are in.
- R7: command-line tools sealed from the home folder.
- V2: no reading of `github.com/trending`; build its own trending from dated searches.
- L1–L4: licensing is a priority, but read only the top-level licence for now.
- N1: the name is GitTube.
- §4 lists what AI sessions decided without him: no paste-and-run, one VM per repo, 30 free minutes, E2B and Fly.io hosting.
- Nine owner decisions (OD-01 to OD-09) are open in the spec. Only OD-03 is answered.

**Why the earlier attempt failed** (`01-assessment.md` §2, **doc**)
1. It never ran a repo online; that was phase 9 of 11.
2. It retrofitted the Mac app behind a "hosted switch".
3. The spec contradicted the product: "pasting an arbitrary repo address does not run it".
4. The documents outgrew any reader.
5. AI sessions made policy and wrote it as settled.
6. "Landed" was claimed without proof.
7. Strangers' code ran on the Mac.

The same assessment rates `bit-tube` as "reference and donor" (about 1,500 lines of pure logic worth porting, `judge.ts` first) and `git-tube/product` as dead.

---

## C. compiler (`/Users/alchemy/Projects/compiler`)

**What it is**
- A reapp-made clone of OneCompiler (onecompiler.com), per its `CLAUDE.md`.
- Next.js App Router with React and Redux on the front.
- A Hono/Node execution service (`server/main.ts`) that runs each language, framework and database in Docker through the Docker Engine API, with Monaco, xterm and noVNC.
- Port 8293, which is listening now with its working folder in this project.

**State**
- About 45,500 lines of TypeScript across `server/`, `src/`, `scripts/`, `tests/`.
- 27 unit test files and 23 end-to-end files.
- `docs/STATUS.md` (last updated 2026-11-09) claims 30 of 31 requirements done, Vitest 363/363 and the WebKit suite 96 of 97 **(doc; not run by me)**.
- **Only 47 files are committed** (2 commits, 5 and 9 Nov, mostly docs). `git status` shows 132 untracked entries, including `package.json`, `CLAUDE.md` and most tests. Most of the code exists only on disk.

**glasspane**
- The in-browser preview runner: `server/glasspane.ts` (630 lines) plus `server/glasspane/{shell,sw,bridge}.ts` (303 lines).
- It is a separate origin (`glasspane.localhost:8293`) serving a shell page with an iframe.
- A service worker holds each session's files at `/__vfs__/<sessionId>/<file>` (`sw.ts:1-21`).
- A transform endpoint turns JSX, TS, Vue, Svelte and SCSS into browser modules with esbuild (`transformFile`, `glasspane.ts:182`).
- A local mirror answers bare imports and CDN URLs from `mirror/node_modules` instead of esm.sh or a CDN (`:44`, `serveCdn :553`).
- Front-end code therefore runs entirely in a browser tab with no server process per project.

**pens**
- `server/pens/` (about 280 KB): persistent full-stack projects.
- Each has its own origin, a container lifecycle of asleep → starting → running → stopping, an idle sleep (`runtime.ts:2-3`, `COMPILER_PEN_IDLE_MS` at `:44`), quotas, its own databases (`databases.ts`), history, sync and 30-odd framework starters.

**What Coolimac took**
- `coolify-macos/src/tab/server.ts` references glasspane.
- `src/tryrepo.ts:215,311,341,370,412` and `src/native.ts:213` cite compiler's sleeping pens, single runs, SQLite pen database, and editor-and-run in their comments.

---

## D. reapp, REA and the research vault

**reapp** (`/Users/alchemy/Projects/reapp`; README, CLAUDE.md and docs/STATUS.md only, **doc**)
- The owner's tool, running at 127.0.0.1:8168 (listening now).
- You point it at any software: an app, a binary, a capture or a website.
- It reads the target with **REA** ("Reverse Engineer Anything", an outside reverse-engineering toolset attached as an MCP server), keeps every finding as an "Evidence" record, and then starts Claude Code runs that produce three things: a research vault, a frozen spec, and a built project.
- Its first commit is 2026-10-15, the earliest in the family. It was called "reap" then.

**How coolify-macos was generated on 2026-11-22**
- The vault and the project have matching commit pairs: `reapp: before/after run run-20261122-055647…` at 16:56, `…060215…` from 17:02 to 17:55, and `…065531…` from 17:55 to 18:59.
- That is three automated runs in about two hours: project laid down, vault and spec written, clone built. Which run did which step is my inference from the README's pipeline description.
- coolify-macos now has 54 commits: 6 on 22 Nov, then 4, 9 and 35 on 26, 27 and 28 Nov.

**What the vault says** (`/Users/alchemy/Vaults/coolify-macos/Home.md`, `synthesis/01–09`, **doc**)
- Coolify is a self-hosted platform: Laravel 12, Livewire 3, Postgres 15, Redis 7.
- It drives Linux servers over SSH and turns git repos, images, databases and 390 Compose templates into labelled Docker containers behind a Traefik or Caddy proxy with automatic HTTPS.
- Each deployment is a queued job built in a throwaway helper container, swapped in only after Docker's health check passes.
- **Method limits, stated by the vault itself:**
- it read the GitHub repository as web pages: the repository page, 37 files and 13 directory listings;
- "no Coolify instance was installed or observed";
- no Coolify API traffic was captured, and the one network capture is GitHub's own;
- five unknowns are recorded, two of them high: how a running instance looks and behaves, and whether macOS can be a managed host.
- **Conclusions for a Mac version** (`08-macos-port.md`, self-labelled "mostly inference"):
- Coolify's installer refuses anything but Linux.
- Upstream uses macOS only for development, with a Lima VM.
- A Mac version is a control plane on the Mac that needs a Linux Docker engine for workloads.
- Postgres and Redis can be replaced by an embedded store.
- The hierarchy, queue rules, labels and `/api/v1` shape should be preserved.
- `evidence/index.json` is an empty list, although `Home.md` describes it as reapp's index of the envelopes.

---

## Timeline (commit dates unless marked)

| Date | Event |
|---|---|
| 2026-10-15 | reapp ("reap") first commit. |
| 10-21/22 | git-tube first commits: clone, detect, run in Docker or natively, summaries, hand-off. Ports 4870, 5228, 5437 registered (registry.tsv). |
| 10-22/23 | Port Manager integration; Inspect; about 50 repos installed (registry rows). |
| 10-25 to 10-27 | compiler code written (file dates); glasspane and pens. |
| 11-05, 11-09 | compiler's only two commits; status says "built". |
| 11-08 | bit-tube: video picks, feeds, Shorts, desktop apps as web apps, Claude bridge. |
| 11-14 | Owner brainstorms the hosted product; hosted-GitTube research, spec and design written in a day **(doc)**. |
| 11-15 | Split decided: BitTube is the playground, GitTube the product. Product branch build starts; 167 commits by 11-21. |
| 11-18 | bit-tube: WebKit and picture fallbacks for Trending and YouTube. |
| 11-19 | Owner: measure, do not promise all repos; no AI fixer yet **(doc)**. |
| 11-20/21 | Install audit: 5 of 60 started **(doc)**. |
| 11-21 | Second audit run writes into the owner's home folders and is stopped **(doc)**. bit-tube moved to its own folder at 12:33. Home folder deleted 15:35–15:39 **(doc)**. Recovery commit at 19:01. |
| 11-22 | Audit of the recovered git-tube: 187 findings, product dead **(doc)**. coolify-macos generated by reapp 16:56–18:59. gittube fresh-start docs committed 17:23, no code. |
| 11-26 to 11-28 | coolify-macos: 48 more commits. gittube unchanged since 11-22. bit-tube unchanged since 11-21 but still running. |

---

## What I could not determine

- Whether bit-tube's tests pass, or whether `/api/taxonomy/*` really returns 404. I ran nothing; both are read from code.
- Whether the Port Manager (8890) is running. My `lsof` listing was truncated before I could confirm it.
- Whether the read-write `.git` mount or the unauthenticated API has ever been exploited; these are code-reading inferences.
- The raw logs of the 60-repo run, and the list of the 60. Only the amendment and the digests were read.
- The "4 showed a screen" figure in a primary file.
- Whether the commit `ba4f858` that produced the measurement still exists. The audit says most cited commits do not.
- Anything about git-tube's `product/` code first-hand. I relied on the 2026-11-22 audit and did not read the 187 finding files.
- compiler's claimed test results, and how much of its untracked code differs from what was tested on 11-09.
- reapp's internals beyond its README, CLAUDE.md and status.
- Which of the three reapp runs did which step; the spec file in coolify-macos (left to you).
- Whether the owner has answered OD-01, OD-02 or OD-06 since 22 Nov; nothing on disk says so.
- How the owner's description — BitTube as the frontend, Coolimac as the backend — relates to decision W4, where BitTube is the playground and GitTube the public product. No document in these folders states the new arrangement, and bit-tube's code has no link to Coolimac.
