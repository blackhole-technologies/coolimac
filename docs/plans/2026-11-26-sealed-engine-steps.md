# Plan — the sealed engine, steps A to F

**Date:** 2026-11-26
**From:** the second audit, [../audits/2026-11-26-gittube-fit-what-could-be-done.md](../audits/2026-11-26-gittube-fit-what-could-be-done.md). One step at a time; each is checked before the next starts.

| Step | What | Status | Checked |
|---|---|---|---|
| A | The engine is a Docker Engine in its own Apple `container` machine, made and started by the app. Docker Desktop is not looked for or used | done | 2026-11-26 |
| B | Apps and the proxy answer on the Mac's loopback (`127.0.0.1:<port>`), not only at the machine's address | done | 2026-11-26 |
| C | A member cannot open another container's terminal; registration closed when not on loopback | done | 2026-11-26 |
| D | Network sealing: internal network plus a relay; proved by tests from inside the machine | not started | |
| E | "Try a repo": paste a GitHub address, pack chosen by rule, deploy, remove when done | not started | |
| F | For GitTube's web stage only: a machine per run, lifetimes, the catalog and licence check in front | not started; GitTube's own work | |

## Step A — what was built

- `src/machine.ts` (new): makes the machine `coolify-macos-engine` from the pinned image `docker:29.10.1-dind` with two volumes of its own (`…-docker` for images, `…-data` mounted at `/data`), starts the container service and the machine when they are off, and waits for the engine. Settings: `COOLIFY_ENGINE_NAME`, `COOLIFY_ENGINE_IMAGE`, `COOLIFY_ENGINE_CPUS` (4), `COOLIFY_ENGINE_MEMORY` (6G), `COOLIFY_CONTAINER_BIN`.
- `src/shell.ts`: commands for the localhost server run with the machine's own shell through `container exec`. The Mac's `/bin/sh`, the Docker Desktop path and `DOCKER_HOST` are gone. The terminal is a pty on `container exec`.
- `src/bootstrap.ts`: the Docker socket detection is removed. The localhost server's files live in the machine at `/data/coolify`, as on a Linux server (R-34). An instance made before this is switched over at start; what ran on the old engine is not carried over.
- `src/servers.ts`: validating the localhost server creates or starts the machine first. `server.ts` does this in the background at start.
- `src/web.ts`: the localhost server terminal is a shell in the machine. The privileged `nsenter` host shell is removed.
- `scripts/e2e.ts`: its `docker …` checks run inside the machine.

The engine has no TCP listener. The machine needs `--cap-add ALL` and `/proc/sys` remounted writable, both inside its own kernel; without them `dockerd` does not start (audit, test 2).

## Step A — checks run on 2026-11-26

| Check | Result |
|---|---|
| `tsc --noEmit`; `npm test` | 0 errors; 35 of 35 |
| Fresh data folder, fresh machine name, server started with `PATH=/usr/bin:/bin` (no `docker` on it) | Machine and volumes created from the pinned image; `Engine: Connection: ok. Docker Engine: 29.10.1. Docker Compose: 5.8.0.` |
| `scripts/e2e.ts … setup deploy unhealthy git railpack database` | 27 pass, 2 fail. Both failures read `127.0.0.1` on the Mac (compose port 18091; the proxy): that is step B. The compose app answered at the machine's address |
| Localhost server terminal, through the UI endpoints | Lands in the machine: `HOST=coolify-stepa-engine KERNEL=Linux`, `/Users` does not exist, `/data/coolify` does |
| Server stopped, machine stopped, server started | Machine started by the app; the five apps and the database came back |
| `node bin/coolify.ts --no-open` | `Coolify is ready`, engine validated |

Not run: the launcher against the owner's real data folder (it would switch that instance to the new engine and create the real machine, about 6 GB of memory while it runs); the proxy, services and SSH steps of `e2e.ts`; `scripts/ui-check.ts`.

## Step B — what was built

- `src/doors.ts` (new): for every TCP port a container publishes inside the machine, a listener on this Mac at the same port that forwards to the machine's address. It reads the published ports from `docker ps` every 5 seconds, when a deployment finishes and when the proxy starts; a door closes when its port is no longer published. The machine's address is looked up each time, so a restart that changes it is followed.
- Ports from 1024 up listen on `127.0.0.1` only. macOS refuses an ordinary process a loopback-only listener below 1024 (tested: `EACCES` on 80 and 443) but allows one on all addresses, so 80 and 443 listen on all addresses and drop every connection that did not arrive at `127.0.0.1` from `127.0.0.1`.
- The localhost server page has a "Ports on this Mac" card (`/ui/doors`). A port already in use on the Mac shows there as failed with the reason.
- `scripts/ui-check.ts` checks the card; `test/doors.test.ts` checks the port parsing.

## Step B — checks run on 2026-11-26

| Check | Result |
|---|---|
| `tsc --noEmit`; `npm test` | 0 errors; 37 of 37 |
| `scripts/e2e.ts … setup deploy unhealthy ports proxy database service git railpack`, fresh data folder and fresh machine | 36 of 36 pass, including the two that failed after step A (mapped port 18091; the Railpack app through the proxy) and the service at its `…127.0.0.1.sslip.io` address |
| From the Mac's own LAN address | Port 80: connection dropped, nothing returned. Ports 18091 and 8080: refused |
| From a container inside the machine, to the Mac's gateway address and LAN address | Ports 80, 18091 and the control plane's 8389: all blocked |
| An app stopped | Its door on 18091 closed within 7 seconds |
| `scripts/ui-check.ts` in WebKit | All pass, including the two new checks on the ports card |
| Server and machine stopped, started again through `node bin/coolify.ts --no-open` | Doors reopened; `hello.127.0.0.1.sslip.io` answered through the proxy |

Not run: the launcher against the owner's real data folder; the SSH step of `e2e.ts`; a port clash on the Mac (the failed state is coded, not exercised); UDP, which is not forwarded.

## Step C — what was built

- `src/terminals.ts` (new), two rules:
  - **Terminals.** A container is opened by name only after it is found among the server's running managed containers. A member may open a container of an application, database or service of their own team. The proxy (which holds the Docker socket) and any managed container without a resource are for admins and owners. A container that is not managed is for nobody. The terminal picker lists by the same rule.
  - **First account.** The first account owns the instance, so it can be created only by a direct loopback connection with no forwarding header. From anywhere else the request is refused (403) and the page says so. Other setups use `COOLIFY_ROOT_EMAIL` and `COOLIFY_ROOT_PASSWORD`.
- `src/web.ts` applies both; `/ui/state` reports `registration_open`; `ui/app.ts` shows "Coolify is not set up yet" in place of the form.

## Step C — checks run on 2026-11-26

| Check | Result |
|---|---|
| `tsc --noEmit`; `npm test` | 0 errors; 41 of 41 (4 new in `test/terminals.test.ts`) |
| Fresh instance listening on all addresses, called at the Mac's LAN address | `registration_open: false`; creating the first account refused, 403 |
| The same instance at 127.0.0.1 with an `X-Forwarded-For` header | Refused, 403 |
| The same instance at 127.0.0.1 | First account created, 201 |
| Owner, live engine with an app, the proxy and an unmanaged container | Picker offers the app and the proxy, not the unmanaged one; the unmanaged one by name 404; the proxy opens |
| A member of the owner's team | Picker offers the app only; the proxy by name 404; the unmanaged container by name 404; the server terminal 403; the team's own app container opens |
| `scripts/first-run-check.ts` in WebKit, fresh instance on loopback | 4 of 4: registration through the page still works |

Not run: the "Coolify is not set up yet" page seen in a browser (its data was checked, the page was not viewed); two teams on one server.

## Departure from the frozen spec

R-33 says the localhost server is "the local Docker socket of Docker Desktop or OrbStack, or a Lima VM". After step A it is a Docker Engine in an Apple `container` machine and no Docker socket on the Mac is used. The spec text is unchanged; this is the owner's direction of 2026-11-26.

## Known gaps after steps A and B

- Ports 80 and 443 show as open on all of the Mac's addresses to a port scan, although only loopback callers are served. HTTPS with Let's Encrypt cannot work while they serve loopback only.
- UDP ports (HTTP/3 on 443) are not forwarded.
- Database backups are written inside the machine (`/data/coolify/backups`), not to a folder on the Mac.
- The machine can still reach the internet and any Mac service that listens on all addresses (step D).
