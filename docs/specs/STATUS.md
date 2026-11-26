# Coolify for macOS Specs — Status

**Last updated:** 2026-11-26
**State:** One frozen spec, written from the research vault at `/Users/alchemy/Vaults/coolify-macos`. All 34 requirements are built, and each was checked by the unit/HTTP tests (`npm test`), the end-to-end run on Docker Desktop (`scripts/e2e.ts`) or the WebKit walkthroughs (`scripts/ui-check.ts`, `scripts/first-run-check.ts`), as listed under Items. There is no scenarios file, because the original is not a program that runs on this Mac. The OpenAPI file describes github.com, not Coolify; R-28 says the build is not held to it.
**Awaiting owner:** a port for coolify-macos in the port registry (the build's sandbox cannot write it); the five open unknowns in the vault's `synthesis/09-questions-and-unknowns.md`, which stay design choices until a live Coolify instance is observed.

## Index

| Document | What it holds | Status |
|---|---|---|
| [2026-11-22-coolify-macos-spec.md](2026-11-22-coolify-macos-spec.md) | The build contract: product, domain model, R-1…R-34, UI shell, non-functional, port, stack | current · 34 of 34 done |
| [2026-11-22-coolify-macos-api.openapi.json](2026-11-22-coolify-macos-api.openapi.json) | reapp's reading of the observed API (github.com pages, not Coolify) | current |

## Items

Checks: **U** = `npm test` (35 unit/HTTP tests), **E** = `scripts/e2e.ts` on Docker Desktop, **W** = WebKit walkthroughs.

| ID | Item | In | Premise verified | Status |
|---|---|---|---|---|
| R-1 | Team → Project → Environment → Resource | spec | 2026-11-22 | done (2026-11-22; U: production env, ordering, cascade delete) |
| R-2 | Public ids, addressing by uuid | spec | 2026-11-22 | done (2026-11-22; U: CUID2-shaped ids) |
| R-3 | Root team, localhost server, local destination | spec | 2026-11-22 | done (2026-11-22; U; W first run: root user owns team 0, localhost listed) |
| R-4 | Roles and team scoping | spec | 2026-11-22 | done (2026-11-22; U: ranks, cross-team 404) |
| R-5 | Server record and creation side effects | spec | 2026-11-22 | done (2026-11-22; U; E ssh: remote server created with key) |
| R-6 | Server validation over SSH | spec | 2026-11-22 | done (2026-11-22; E ssh: real sshd, host key pinned, rotated key refused and kept pending, trusted, deploy over SSH) |
| R-7 | Functional-server rule | spec | 2026-11-22 | done (2026-11-22; U; E: not functional after host-key mismatch) |
| R-8 | Private keys | spec | 2026-11-22 | done (2026-11-22; U: ed25519, encrypted at rest) |
| R-9 | Destinations | spec | 2026-11-22 | done (2026-11-22; U: name rule; E: network `coolify`) |
| R-10 | Proxy `coolify-proxy` | spec | 2026-11-22 | done (2026-11-22; U config; E: traefik:v3.7 running with coolify labels) |
| R-11 | Routing labels, HTTPS | spec | 2026-11-22 | done (2026-11-22; U labels; E: Traefik routes sslip.io hosts to apps and services) |
| R-12 | Ownership labels, status discovery | spec | 2026-11-22 | done (2026-11-22; U; E labels on app, compose and service containers) |
| R-13 | Application record and build packs | spec | 2026-11-22 | done (2026-11-22; E: inline Dockerfile, docker image, public repo with dockerfile, static, dockercompose and railpack; nixpacks omitted as allowed) |
| R-14 | Queue limit | spec | 2026-11-22 | done (2026-11-22; U) |
| R-15 | Duplicate skip | spec | 2026-11-22 | done (2026-11-22; U) |
| R-16 | Concurrency and queue advance | spec | 2026-11-22 | done (2026-11-22; U) |
| R-17 | Superseding deployments | spec | 2026-11-22 | done (2026-11-22; U) |
| R-18 | Status vocabulary, cancellation | spec | 2026-11-22 | done (2026-11-22; U; E: failed with finished_at) |
| R-19 | Helper container | spec | 2026-11-22 | done (2026-11-22; E: helper log lines, repo import, commit recorded) |
| R-20 | Container naming | spec | 2026-11-22 | done (2026-11-22; U; E generated names) |
| R-21 | Rolling update and exceptions | spec | 2026-11-22 | done (2026-11-22; E: replace after health; host port disables it) |
| R-22 | Health gate and rollback | spec | 2026-11-22 | done (2026-11-22; E: unhealthy deploy fails, old container keeps serving) |
| R-23 | Log entries and live log | spec | 2026-11-22 | done (2026-11-22; E redaction incl. Railpack; W live log grows without reload) |
| R-24 | Environment variables | spec | 2026-11-22 | done (2026-11-22; U; E build-time var in build, COOLIFY_* at runtime, compose interpolation, Railpack secrets kept out of image) |
| R-25 | Standalone databases | spec | 2026-11-22 | done (2026-11-22; U nine engines; E Postgres healthy, backup written) |
| R-26 | Services from templates | spec | 2026-11-22 | done (2026-11-22; U templates; E whoami routed by generated URL; delete removes its network) |
| R-27 | API health, version, auth, abilities, 404 | spec | 2026-11-22 | done (2026-11-22; U) |
| R-28 | API resource endpoints | spec | 2026-11-22 | done (2026-11-22; U; E drives everything through /api/v1) |
| R-29 | Live status updates | spec | 2026-11-22 | done (2026-11-22; W live deployment log and status) |
| R-30 | UI shell and design language | spec | 2026-11-22 | done (2026-11-22; W sizes 48/224/36/30, #0a0a0a, light theme, split button) |
| R-31 | Screens | spec | 2026-11-22 | done (2026-11-22; W every screen family renders) |
| R-32 | Logs, terminal, metrics | spec | 2026-11-22 | done (2026-11-22; W logs stream, PTY terminal runs commands, 240px chart; HTTP: server shell resizes) |
| R-33 | macOS platform, localhost server | spec | 2026-11-22 | done (2026-11-22; E on Docker Desktop; launcher `bin/coolify.ts` run; failed service start shown in UI). Since 2026-11-26 the engine is an Apple `container` machine, not a Docker socket: a departure from the spec's text, recorded in `plans/2026-11-26-sealed-engine-steps.md` |
| R-34 | Host layout compatible with Coolify | spec | 2026-11-22 | done (2026-11-22; E ssh: /data/coolify layout and compose file on the remote server) |
