# Audit — can coolify-macos be used as part of GitTube?

**Date:** 2026-11-26
**Measured against:** GitTube's `CLAUDE.md`, its owner-decisions ledger (`docs/research/2026-11-22-fresh-start/02-owner-decisions.md`), and its design parts 00, 01 and 08, as they stood that day.
**Verdict:** No, not as a component. Its runtime design breaks GitTube's hardest rules. A few small ideas are worth reusing if they are rebuilt to GitTube's rules, which is the owner's OD-02 question.

## What was run

| Check | Result |
|---|---|
| `tsc --noEmit` (strict) | 0 errors |
| `npm test` | 35 of 35 pass (fake executor, no Docker) |
| `node server.ts` on its assigned port 8389, scratch data folder, loops off | `/api/health` → `OK`; `/` → 200; `/api/v1/servers` without a token → 401 |
| A deployment | **Not run on purpose.** It would run a repo's code through Docker Desktop, which GitTube forbids. |

The project works as what it is: a single-owner Coolify clone for one Mac.

## Blockers

Each one breaks a GitTube "Never" rule or design item. The file and line are where it happens.

| # | Finding | Where | GitTube rule broken |
|---|---|---|---|
| B1 | Repo code is built and run in **Docker Desktop**. The localhost server finds `~/.docker/run/docker.sock` first. | `src/bootstrap.ts:18`, `src/shell.ts:65` | "Never in Docker Desktop"; D-01 (only `container`) |
| B2 | The build helper mounts **`/var/run/docker.sock`** into the container that clones and builds the repo. A repo's Dockerfile or compose file then controls the whole engine, which is root on that VM. | `src/job.ts:195` | D-02 sealing 1 (no socket of the Mac) |
| B3 | Images are built with **`--network host`**. | `src/job.ts:405` | D-02 sealing 2 (internal network, relay only) |
| B4 | A repo's **compose file runs as written**: its `volumes`, `privileged`, `network_mode` and host ports all pass through. This is the path that wrote into the owner's home folder before. | `src/job.ts:541-568` | "Never with a `--mount` of any Mac folder" |
| B5 | Persistent storage can be a **host path**, and custom run options let you add `--privileged`, `--cap-add` and `--device`. | `src/job.ts:367-381`, `:442-447` | D-02 sealing 1 and 4 |
| B6 | The **server terminal** for localhost runs `docker run --privileged --pid=host … nsenter -t 1`, which gives a root shell on the Docker VM. The pty itself starts `/bin/sh` on the Mac with `cwd` set to the home folder. | `src/web.ts:84`, `src/shell.ts:110` | "Never in the Mac's own shell"; R7 |
| B7 | The localhost server runs every command with **`/bin/sh -c` on the Mac**, with the full `process.env`. | `src/shell.ts:72-76` | D-31: only `MacMachines` starts a process, and only `container` |
| B8 | **No egress filtering.** Containers reach the Mac (`host.docker.internal`), the home network and each other's networks. | whole design | D-02 sealing 2; the 15 Nov breach |
| B10 | A team **member** can open a terminal in **any container on the server** by name. The name is only pattern-checked, not checked against the team's managed containers. On Docker Desktop that includes the owner's other containers. Upstream Coolify had advisories of this class (see vendor facts). | `src/web.ts:217-224` | R5; "Never in Docker Desktop" |
| B9 | It is built **for the person at the Mac**: it opens Safari, "This Mac's Docker engine", and the first visitor to register becomes root owner. | `bin/coolify.ts`, `src/teams.ts:45` | W5, "Never build a feature for the person sitting at this Mac" |

## Mismatches that are not about safety

| # | Finding | GitTube expects |
|---|---|---|
| M1 | Deploys long-lived apps with rolling updates, Traefik or Caddy, Let's Encrypt and `restart: unless-stopped`. | Short runs that are thrown away, with lifetime, idle stop and sweep (D-04) |
| M2 | Uses npm (`package-lock.json`), one flat `src/` folder and no package boundaries. | pnpm only; one package per concern with `index.ts` boundaries (D-31) |
| M3 | Uses an in-memory store written through to `node:sqlite`, and sessions live in a process `Map`. | Postgres, drizzle, pg-boss, migration files (D-33, D-34) |
| M4 | Runs as one process. | api, worker and door as separate processes (D-32) |
| M5 | Has no notion of GitHub facts, licences, videos, run-rate or recipes. | Most of GitTube's concerns |
| M6 | Safari only. | Safari, Firefox and Chrome (W9) |

## Worth rebuilding inside GitTube (only if the owner says yes to OD-02)

These are ideas, not files to copy. Each would be rewritten into the named package with its own tests.

| Idea | Where here | GitTube package |
|---|---|---|
| Railpack `prepare`, then build the plan through BuildKit, with build variables passed as secrets | `src/job.ts:461` `buildRailpackImage` | `planner` / `runner` (design 02 already names Railpack) |
| Masking secret values in streamed output | `src/job.ts:64` `redact` | `runner` (D-05) |
| The deployment state vocabulary, plus cancel and supersede rules | `src/queue.ts` | `runner` (D-03) |
| AES-256-GCM secrets at rest with a 0600 key | `src/crypto.ts` | `core` (D-35) |
| `q()` single-quote escaping | `src/shell.ts:23` | only if a shell string is ever built; D-01 prefers fixed argv |

## Vendor facts, read on 2026-11-26

Read by web search that day. Where only a search summary or a third-party page was read, the row says so.

| Claim the audit rests on | What the web says | Effect |
|---|---|---|
| Docker Desktop runs all containers in one Linux VM; without Enhanced Container Isolation they are true root in it; `host.docker.internal` reaches the host's services | Confirmed by Docker's security FAQ and ECI docs | B1 and B8 stand |
| Access to the Docker socket equals root on the engine's host | Docker's own page says only trusted users should control the daemon. OWASP's cheat sheet says socket access is unrestricted root and a read-only mount does not fix it | B2 stands |
| Apple `container` `--internal` gives a network with no route out | **Not reliable.** Issue #1320: the host gateway stays reachable and pf does not filter it. Issue #2062: outbound TCP to the internet works, and the isolation test passes only because DNS fails. No fix found. A third-party doc reports the opposite for egress on 1.0.0 | **Corrects this audit**, which first said "add `--internal` networks" as if that sealed a run. It also bears on GitTube's D-02 sealing 2, which must be proved by test on the installed version |
| Installed `container` is current | Installed: 1.5.0 (29 Sep). One third-party review says 1.6.0 shipped 20 Oct; not confirmed on Apple's releases page | Check before GitTube phase 1 |
| Railpack: `prepare --plan-out`, then a BuildKit frontend from GHCR; pinned 0.43.0 | CLI reference and production guide confirm the flow. v0.43.0 (19 Oct) is the newest release seen. Licence shown as MIT on an old package index page; the LICENSE file was not read | The reusable idea stands; read the LICENSE file before reuse |
| Coolify is Apache-2.0 | Third-party review only; the LICENSE file was not read. Latest release seen: v4.7.8, 25 Nov | Read it before any reuse of behaviour docs |
| Upstream Coolify's security record | Many 2025–2026 advisories: command injection as root via git fields, compose commands, deployment hooks and log viewing; missing authorisation on the terminal for members (CVE-2026-34047/34048, from a third-party roundup) | This clone copies the same features by design. B10 is the same class, found in this code |
| `node:sqlite` | Official Node 26.13.1 docs: stability 1.2, release candidate, not stable | Adds to M3 |
| Dependencies | `npm audit --omit=dev` against the live registry: 0 vulnerabilities | No finding |

Sources: [Docker security FAQ, containers](https://docs.docker.com/security/faqs/containers/) · [Docker ECI](https://docs.docker.com/enterprise/security/hardened-desktop/enhanced-container-isolation/) · [Docker Engine security](https://docs.docker.com/engine/security/) · [OWASP Docker cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Docker_Security_Cheat_Sheet.html) · [apple/container #1320](https://github.com/apple/container/issues/1320) · [apple/container #2062](https://github.com/apple/container/issues/2062) · [apple/container discussion #1170](https://github.com/apple/container/discussions/1170) · [apple/container 1.5.0](https://github.com/apple/container/releases/tag/1.5.0) · [Railpack CLI reference](https://railpack.com/reference/cli) · [Railpack in production](https://railpack.com/guides/running-railpack-in-production/) · [Railpack releases](https://github.com/railwayapp/railpack/releases) · [Coolify releases](https://github.com/coollabsio/coolify/releases) · [Coolify CVE roundup](https://wz-it.com/en/blog/coolify-cve-security-vulnerabilities-update-2025-2026/) · [Coolify CVE-2025-66209…66213](https://github.com/0xrakan/coolify-cve-2025-66209-66213) · [node:sqlite, Node 26.13.1](https://nodejs.org/download/release/v26.13.1/docs/api/sqlite.html)

## What would have to change for it to become GitTube's runner

Replace the Docker executor with Apple's `container` behind the `Machines` interface. Remove the socket mount, host networking, host-path volumes, run options, the compose pass-through and the host terminal. Add network sealing that is proved by test; `--internal` alone is reported not to block the host gateway or outbound TCP (vendor facts above), so the relay design needs enforcement inside the machine or another route. Move to Postgres and pnpm packages. That is close to a full rewrite of `shell.ts`, `job.ts`, `servers.ts`, `proxy.ts` and `status.ts`, which is most of the product. Starting GitTube's `runner` from its own design is the smaller job.
