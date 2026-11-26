# Plan — the sealed engine, steps A to F

**Date:** 2026-11-26
**From:** the second audit, [../audits/2026-11-26-gittube-fit-what-could-be-done.md](../audits/2026-11-26-gittube-fit-what-could-be-done.md). One step at a time; each is checked before the next starts.

| Step | What | Status | Checked |
|---|---|---|---|
| A | The engine is a Docker Engine in its own Apple `container` machine, made and started by the app. Docker Desktop is not looked for or used | done | 2026-11-26 |
| B | Apps and the proxy answer on the Mac's loopback (`127.0.0.1:<port>`), not only at the machine's address | done | 2026-11-26 |
| C | A member cannot open another container's terminal; registration closed when not on loopback | done | 2026-11-26 |
| D | Network sealing: internal network plus a relay; proved by tests from inside the machine | done, with the gap named below | 2026-11-26 |
| E | "Try a repo": paste a GitHub address, pack chosen by rule, deploy, remove when done | done | 2026-11-26 |
| D2 | Close step D's gap: a machine with no network at all, reached only through sockets (found possible on 2026-11-26; see below) | not started; owner to decide | |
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

## Step D — what was built

What was found first, by test: on the tool's default network the machine reaches the internet and also the home network (it pinged the router). On an `--internal` network it reaches neither, but still reaches this Mac at the network's gateway address.

- **Internal network.** The machine is made on its own `--internal` network (`<engine>-net`). A machine made earlier on the default network is replaced on the new one; its images and files are in its two volumes and are picked up. `COOLIFY_ENGINE_NETWORK=open` turns the seal off.
- **The relay** (`src/relay.ts`), in the app's own process, listening on the internal network's gateway address on ports the system chooses. It reads where a connection wants to go from the TLS server name or the HTTP Host header, resolves the name itself, and passes the connection only when every address the name has is a public internet address. It also answers the machine's DNS questions through the Mac's ordinary name lookup, giving out public IPv4 addresses only.
- **Rules in the machine** (`sealScript` in `src/machine.ts`): outbound 443, 80 and DNS are pointed at the relay; everything else towards the Mac or a private range is refused. Containers go through two small forwarders (`socat`, installed in the machine when it is sealed) because relay traffic sent straight on to a container crawled. The rules are put back after the machine or the app restarts, and within a minute if the machine is restarted by hand.
- **What the rules are and are not.** They only point traffic at the relay. Removing them takes the internet away and opens no other route out. They are not what keeps the machine off the internet and the home network: the internal network is.
- **The report** (`src/exposure.ts`, the "Network seal" card on the server page): what the relay passed and refused, and every service on this Mac that listens on every address, because those are what a program that took over the machine could still reach.
- `scripts/seal-check.ts`: the sealing tests, run from inside the machine. `test/seal.test.ts`: the address policy, reading a TLS hello and an HTTP head, the DNS answers, the rules, the report.

## Step D — checks run on 2026-11-26

| Check | Result |
|---|---|
| `tsc --noEmit`; `npm test` | 0 errors; 48 of 48 |
| `scripts/e2e.ts … setup deploy unhealthy ports proxy database service git railpack`, fresh sealed machine | 36 of 36: every image pull, git clone, package download and the Railpack build went through the relay |
| `scripts/seal-check.ts`, from an app container and from the machine itself | 19 of 19. Public HTTPS and HTTP get out. Refused or unreachable: a public name that points at 127.0.0.1; this app's port on the Mac; a Mac service that listens on every address; the home network's router; ping; port 853 |
| The rules removed inside the machine | No internet by name or by address; home network still unreachable; this app's port still unreachable. **A Mac service that listens on every address became reachable** (ControlCenter, port 5000). Validating the server put the rules back |
| The machine stopped and started by hand while the app ran | Rules back and internet working after 41 s; apps answering through the proxy |
| The app restarted (relay on new ports) | Sealing checks pass again; apps kept running |
| `COOLIFY_ENGINE_NETWORK=open`, then sealed again | Machine replaced each time, its 11 images kept; open: ping to the internet works; sealed: blocked |
| `scripts/ui-check.ts` in WebKit | All pass, with a new check on the "Network seal" card |
| A 70 MB download from a container | 11 s sealed (the Mac itself: 17 s). Before the forwarders: 116 s and dropped connections |

Two faults were found and fixed on the way: Docker's default packet size (1500) is larger than the machine's link carries (1280), so the engine now starts with the link's size; and the first DNS forwarder sent questions to one fixed resolver, which stopped answering when this Mac listed an IPv6 resolver first.

## The gap that remains after step D

Apple's `container` tool has no way to stop a machine reaching the Mac at the gateway address (apple/container issue 1320, open; read 2026-11-26). So a program that gets root in the machine, which any build can through the engine's socket, can remove the refusing rule and reach **any service on this Mac that listens on every address**. On this Mac today that list includes Ollama (11434), ports published by Docker Desktop (5440, 6390) and ControlCenter (5000, 7000). Services bound to 127.0.0.1 only, including this app, are not reachable. Closing this needs either root on the Mac for a host firewall, or a change in Apple's tool. Until then the server page lists the services so the owner can see them.

## What sealed means for apps (limits)

- Only HTTPS on 443 and HTTP on 80 leave the machine. Git over SSH (an app with a deploy key), databases on other hosts, mail, other ports, ping and UDP (so HTTP/3) do not work.
- A TLS connection with no server name is refused.
- The machine has internet only while the app is running, because the relay is part of it. Apps keep running when the app is closed (R-34) but cannot call out until it is opened again.
- The relay passes any public address. It is not a list of allowed sites.
- DNS questions are answered from the Mac's own lookups, so the names a program asks for do leave the Mac as lookups.
- No IPv6.

## Step E — what was built

- A "Try a repo" page (`/try`, in the sidebar) and `src/tryrepo.ts`. A public GitHub address is pasted (`owner/name`, a github.com address, or one pointing at a branch and folder).
- The app asks GitHub's interface for the default branch, the licence and the names of the files at the top of the repository. The repository is not cloned on the Mac; the clone and build happen in the machine.
- The way to run it is chosen by rule, in this order: its own Dockerfile; a compose file; a plain web page (`index.html` with no `package.json`); a project file such as `package.json`, `go.mod` or `pyproject.toml`, built by Railpack; otherwise "Cannot run here" with the reason.
- After the build the app finds the port the container really listens on and starts it again once on that port if the first guess was wrong. A single web container is opened through the proxy at `<name>-<id>.127.0.0.1.sslip.io`; a compose app is opened at the ports its file publishes.
- **A port already taken on this Mac** (found with port 8000) now gets a door on a free port instead of failing; the "Ports on this Mac" card says so (`src/doors.ts`).
- States shown: Building, Running, Ran and stopped, Failed (with the last line the app printed when it cannot stay up), Cannot run here.
- Remove stops it and deletes its containers, images and files from the machine.
- Trials live in a project named "Tried repos" and are ordinary applications, so the deployment log, output and terminal pages work for them.

## Step E — checks run on 2026-11-26

Six public repositories, on a fresh sealed machine, through the page's own endpoints:

| Repository | Chosen | Result |
|---|---|---|
| `github/gitignore` | nothing | Cannot run here, with the reason, in 1 s |
| `mdn/beginner-html-site-styled` | plain web page | Running in 19 s; page opened, 200 |
| `traefik/whoami` | its Dockerfile | Running in 39 s; opened, 200 |
| `heroku/node-js-getting-started` | Railpack | Running in 146 s; opened, 200 |
| `docker/awesome-compose` `/flask` | its compose file | Running; its port 8000 was taken on this Mac, so it opened on a free port, 200 |
| `coollabsio/coolify-examples` `/go/gin` | its Dockerfile | Failed, correctly: the repository's own Dockerfile makes an image that cannot start ("exec /server: no such file or directory"), and the page says so |

| Check | Result |
|---|---|
| `tsc --noEmit`; `npm test` | 0 errors; 53 of 53 (5 new) |
| Remove on all six | No app container, image or folder left in the machine; doors closed |
| `scripts/ui-check.ts` in WebKit | 39 pass, with two new checks on the Try page |

Three faults were found and fixed on the way: a trial stayed on "Building" for ever (a deployment looked up by the wrong identifier); a crashing app was described as a command-line tool; images built by a compose file were left behind on Remove.

Not run: a private repository; a repository whose build takes longer than a few minutes; a real command-line tool; two trials building at once; GitHub's limit on unauthenticated questions (60 an hour), which is coded as a plain message and not exercised.

## Step E — limits

- When a repository's own Dockerfile fails, Railpack is not tried as a second way.
- A compose file that needs settings (an `.env` file, secrets) will fail or half-work; nothing asks for them yet.
- The first build of each kind is slow because the machine downloads base images through the relay.
- The licence is shown as GitHub reports it. Nothing is refused on licence grounds; that is GitTube's stage 1 work.

## Step D2 — a way to close step D's gap (not built)

Asked by the owner: is Apple's `container` the only way? Tested on 2026-11-26: `container run --network none` gives a machine with only a loopback interface, and `--publish-socket` lets the Mac reach a socket inside it (the Docker Engine answered through one). A machine with no network cannot reach the Mac at all, which closes the gap of step D without administrator rights. The cost: the relay and the doors would have to travel over sockets the Mac opens into the machine, which needs a small agent program inside the machine and an engine image built with it. Other ways read about that day and not tested: Lima (2.3 adds a setting that stops the guest reaching the host's loopback, but a service on all addresses stays reachable, the same gap); a VM run directly with a user-mode network stack such as gvisor-tap-vsock, which Podman uses (every packet would pass through a program on the Mac, so the same closure, with more to build and run).

## Departure from the frozen spec

R-33 says the localhost server is "the local Docker socket of Docker Desktop or OrbStack, or a Lima VM". After step A it is a Docker Engine in an Apple `container` machine and no Docker socket on the Mac is used. The spec text is unchanged; this is the owner's direction of 2026-11-26.

## Known gaps after steps A to D (besides the two sections above)

- Ports 80 and 443 show as open on all of the Mac's addresses to a port scan, although only loopback callers are served. HTTPS with Let's Encrypt cannot work while they serve loopback only.
- UDP ports (HTTP/3 on 443) are not forwarded.
- Database backups are written inside the machine (`/data/coolify/backups`), not to a folder on the Mac.
