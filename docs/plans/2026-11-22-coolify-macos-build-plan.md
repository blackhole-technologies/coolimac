# Coolify for macOS — Build plan

**Date:** 2026-11-22 · **Spec:** [../specs/2026-11-22-coolify-macos-spec.md](../specs/2026-11-22-coolify-macos-spec.md) (frozen) · **Vault:** `/Users/alchemy/Vaults/coolify-macos`

## Architecture (design choices inside the spec's frame)

- **One foreground Node.js 26 process, TypeScript run directly** (`node server.ts`, native type stripping, no build step). It hosts the store, the deployment queue, the REST API, server-sent events and the UI.
- **Store:** `node:sqlite` in the data directory (`$COOLIFY_DATA` or `~/Library/Application Support/coolify-macos`). One table per entity kind, JSON documents keyed by integer id and `uuid`; all domain writes are synchronous, so admission runs atomically (stands in for upstream's row locks, QUE).
- **Secrets:** AES-256-GCM with a 0600 master key file in the data directory (private keys, env values, tokens hashed with SHA-256).
- **Servers:** every server is reached through one `Shell` interface. Remote servers: the system `ssh` with the key written to `<data>/ssh/keys/ssh_key@<uuid>` (0600), a per-server pinned `known_hosts`, ControlMaster multiplexing. The **localhost** server: the Mac's Docker engine (Docker Desktop / OrbStack socket), commands run by `/bin/sh` on the Mac, data root `<data>/localhost/data/coolify` instead of `/data/coolify` (a macOS path the engine can bind-mount). Remote servers use `/data/coolify` (R-34).
- **Compose files** are written as JSON (valid YAML 1.2, read by `docker compose`).
- **Helper image:** `coolify-macos-helper:3`, built on each server on first use from `docker:cli` + git, ssh and the Railpack CLI 0.43.0 (U3 unknown → design choice in R-19). Railpack builds run as upstream does: `railpack prepare` then `docker buildx build` with the Railpack frontend on a `coolify-railpack` docker-container builder. Nixpacks is not included (deprecated upstream; the spec allows omitting it).
- **UI:** a single-page app in TypeScript, served after `module.stripTypeScriptTypes`; opened in Safari or any WebKit view by `bin/coolify.ts`. Live updates by SSE (R-29). Terminal: xterm.js over SSE + POST, with a real PTY from `node-pty` (local `/bin/sh` or `ssh -tt`), resizable.
- **Port:** none is assigned in the registry yet; the process listens on `$PORT`, or an OS-chosen port when unset, and prints its URL. `bin/coolify.ts` uses `$PORT`, else the registry entry for coolify-macos, else an OS-chosen port. Nothing hard-codes a port.
- **Dependencies:** `yaml` (template parsing), `bcryptjs` (basic-auth labels), `@xterm/xterm` + `@xterm/addon-fit` (terminal), `node-pty` (terminal PTY); dev: `playwright` (WebKit checks), `typescript`.

## Tickets

| # | Ticket | Requirements | Status |
|---|---|---|---|
| T1 | Scaffold, store, ids, crypto, seed instance records | R-2, R-3, R-33 | done |
| T2 | Teams, users, roles, tokens, scoping | R-4 | done |
| T3 | Projects and environments | R-1 | done |
| T4 | Private keys, servers, settings, validation, destinations | R-5, R-6, R-7, R-8, R-9 | done |
| T5 | Labels, names, Traefik labels, proxy | R-10, R-11, R-12, R-20, R-34 | done |
| T6 | Applications and environment variables | R-13, R-24 | done |
| T7 | Deployment queue: admission, dedupe, concurrency, supersede, cancel | R-14…R-18 | done |
| T8 | Deployment job: helper, Dockerfile/image/compose/static, rolling update, health gate, logs | R-19, R-21, R-22, R-23 | done |
| T9 | Databases and services | R-25, R-26 | done |
| T10 | REST API | R-27, R-28 | done |
| T11 | Live status, logs, terminal, metrics | R-29, R-32 | done |
| T12 | UI shell and screens | R-30, R-31 | done |
| T13 | macOS launcher, end-to-end runs on Docker Desktop, reapp-verify.json, docs | R-33, R-34, all | done |

### T1 — Scaffold, store, ids, crypto, seed
`package.json`, `tsconfig.json`, `server.ts`, `src/store.ts`, `src/ids.ts`, `src/crypto.ts`. Seed root team, owner user, localhost server (flag `is_localhost`, undeletable), its settings and destination `coolify`. Check: unit tests + first run creates records.

### T2 — Teams, users, roles, tokens
Roles member<admin<owner by rank; personal team per user; API tokens (team, abilities, SHA-256 hash, shown once). Every lookup goes through a team-scoped finder. Check: unit tests (cross-team 404/403, role ranks).

### T3 — Projects and environments
Create project → environment `production`; delete cascades environments and project shared vars; ordering rules. Check: unit tests on ordering.

### T4 — Keys, servers, validation, destinations
ed25519/RSA generation with `ssh-keygen`; server create side effects; validation exactly as R-6 (skip rule, `ls /`, no retries, host-key pin/pending, Docker ≥ 24 + Compose → usable); `isFunctional`; destination name rule, network create + `network connect … coolify-proxy`. Check: unit tests + validating localhost on Docker Desktop + an SSH container.

### T5 — Labels, names, proxy
`defaultLabels`, `fqdnLabelsForTraefik` behaviour, container names, Traefik compose (R-10 list), proxy start/stop/restart/logs. Check: unit tests for labels; proxy run on Docker Desktop routing a deployed app by Host header.

### T6 — Applications and env vars
Application record with build packs, create routes' sources; env var flags/defaults, `is_shown_once` lock, shared scopes, generated `COOLIFY_*`. Check: unit tests.

### T7 — Queue
Admission (limit 25, dedupe, commit fallback), `next_queuable`, build servers, advance in `created_at` order, supersede, cancel, final statuses with `finished_at`. Check: unit tests against a fake executor.

### T8 — Job
Helper container named after the deployment, log strings of R-19/R-21/R-22, Dockerfile (git or inline), image, compose, static packs, rolling update rules, health gate with rollback, redacted log entries. Check: real deployments on Docker Desktop — a healthy one, a failing health check keeping the old container, a host-port-mapped one.

### T9 — Databases and services
Nine engines (images, credentials, ports, volumes, labels), start/stop/restart, logs, backups (dump to `<data root>/backups`). Templates with headers, `SERVICE_URL_*`, `SERVICE_PASSWORD_*`/`SERVICE_USER_*`. Check: start a Postgres and Redis, deploy the uptime-kuma template.

### T10 — REST API
Health/version/404/auth/abilities/sensitive masking/API toggle and the R-28 routes. Check: HTTP tests.

### T11 — Live status, logs, terminal, metrics
Status poller (docker ps by labels) → SSE events per team; container logs with line count (default 100, max 10000); terminal; metrics sampler. Check: watched in WebKit.

### T12 — UI
Shell per R-30, screens per R-31. Check: Playwright WebKit walkthrough with screenshots.

### T13 — Launcher and end to end
`bin/coolify.ts` (start + open Safari), `reapp-verify.json`, STATUS files. Check: run as the owner will.
