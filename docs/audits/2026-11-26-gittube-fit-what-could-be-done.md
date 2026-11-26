# Audit, second half — what could be done with coolify-macos for GitTube

**Date:** 2026-11-26
**Follows:** [2026-11-26-gittube-fit.md](2026-11-26-gittube-fit.md), which measured the code as it stands. This file tests what it could become.
**Measured against:** the owner's three stages, stated that day: (1) a web-facing app that runs permissible repos for a person to try; (2) a self-hosted app the person downloads to work with a repo on their own machine; (3) later, the main product, chaining repos into workflows, begun in `~/Projects/git-canvas`.
**Verdict:** The first audit's "no" was too narrow. With one setting changed and no code changed, coolify-macos deployed five test apps inside a sealed Apple `container` machine, which removes its worst blockers. It is a credible base for stage 2. For stage 1 it can supply the build-and-run engine inside the sealed machine, but not the web product around it. For stage 3 it supplies running services that git-canvas can use.

## What was tested, on this Mac

Apple `container` 1.5.0, macOS 26.5.1, Docker Desktop not used. Every command and its output is in the session record.

### 1. What a sealed machine can see and reach

| Test | Result |
|---|---|
| A machine's own kernel and disk | Kernel 6.18.35; the only disk is its own (`/dev/vdb`); `/Users` does not exist |
| Default network: internet | Open |
| Default network: a Mac service bound to all addresses (test listener on 8389) | **Reachable**, by the gateway address and by the Mac's LAN address |
| `--internal` network: internet, by name and by literal address | Blocked |
| `--internal` network: the same Mac test listener | **Still reachable**, by the gateway address and by the Mac's LAN address |
| A Mac service bound to loopback only (coolify-macos on 127.0.0.1:8389), from an app inside the machine | Not reachable |
| The home network's router | No answer on either network; not proven blocked |

What follows: on this version `--internal` does stop the internet, so issue #2062's report did not reproduce here. Issue #1320 did: the Mac is reachable from every machine. The only protection today is that a service bound to loopback cannot be reached. Anything on the Mac bound to all addresses can be.

### 2. A Docker engine inside a sealed machine

| Attempt | Result |
|---|---|
| `docker:dind` with default capabilities | Fails: `mount: permission denied` |
| With `--cap-add ALL` | Fails: `/proc/sys/net/ipv4/ip_forward: read-only file system` |
| With `--cap-add ALL` and `/proc/sys` remounted writable before the engine starts | **Works.** Docker 29.10.1, overlayfs, cgroup v2, 4 CPUs and 6 GB as set |
| A container in that engine mounting `/` | Sees the machine's disk only; no Mac folder |

The capabilities apply inside the machine's own kernel, not on the Mac. This still goes against GitTube's D-02 sealing 4 ("no `--cap-add`"), so it is an owner decision, not a settled fact.

### 3. coolify-macos pointed at that engine

Started with `COOLIFY_DOCKER_HOST=tcp://<machine>:2375` and a scratch data folder. No code was changed.

| Deployment | Result |
|---|---|
| Server validation | Pass |
| An inline Dockerfile, with a port mapped | Finished in 95 s (first run builds the helper image). The Mac read the page at `<machine>:18089` |
| A public repo, static pack | Finished in 7 s |
| A public repo with its own Dockerfile | Finished in 73 s |
| A compose file asking for `/Users`, `/` and the Docker socket, privileged | Started. `/Users` is an empty folder made inside the machine; `/` is the machine's disk. Nothing of the Mac |
| A public repo with **no Dockerfile**, built by Railpack | Finished in 170 s. The Mac read `<machine>:18090/ping` → `pong` |

The machine used 3.5 GB of its 6 GB with six containers and the Railpack builder running.

## What this does to the first audit's blockers

| Blocker | With the engine in a sealed machine |
|---|---|
| B1 Docker Desktop | Gone. Docker Desktop is not touched |
| B2 Docker socket in the build helper | Contained: it is the socket of the machine's own engine. A repo can take over that machine and nothing else |
| B3 `--network host` builds | Contained to the machine's network, which still has the internet and the Mac's open services |
| B4 compose files run as written | Contained, as tested |
| B5 host-path storage, privileged options | Contained to the machine |
| B6 host terminal | Lands in the machine, not on the Mac. Not tested |
| B7 commands run in the Mac's shell | **Remains.** The Mac still runs `docker` client commands through `/bin/sh`, with values the app supplies quoted by `q()`. The repo's own code no longer runs on the Mac, but the control path is not GitTube's "fixed arguments only" |
| B8 no egress filter | **Remains.** Internet open; Mac services bound to all addresses reachable |
| B9 built for the person at the Mac | A fault for stage 1. **The right shape for stage 2** |
| B10 members can open any container's terminal | Remains, but now limited to the machine's containers |

One machine holding one engine is shared by every app in it. That is fine for one person on their own Mac. For stage 1, strangers' runs would need a machine each.

## Fit by stage

| Stage | Fit | Why |
|---|---|---|
| 1. Web app that runs permissible repos | **Partly.** The engine, not the product | It showed the thing GitTube's design part 01 has no proven answer for: repos that ship a Dockerfile or compose file, and repos with neither (Railpack), running inside a sealed machine. It has nothing for licences, GitHub facts, videos, accounts for strangers, run limits, idle stops or the sweep. It is built for apps that stay up, not short runs |
| 2. Self-hosted app on the person's machine | **Yes, as a base** | It is already a single-owner app on a Mac that takes a repo, builds it, runs it, keeps it running, shows logs and a terminal, and manages its settings. With the engine in a sealed machine, the person's own home folder is protected from the repos they try, which is the owner's own worry |
| 3. Chaining repos into workflows | **Indirectly** | git-canvas chains repos for an agent and has "Service" cards with Start. coolify-macos has an API that starts a repo as a service and reports its address and health. That is a join, not a merge. git-canvas's own record notes a job whose sandbox refused to bind a port; a service run by coolify-macos in a machine is a way round that. Not tested |

## What it would take, in order

Each step is small enough to test by itself, as the owner asked.

| Step | Change | Size | Check |
|---|---|---|---|
| A | Make the sealed machine the default engine: create and start it from the app, stop detecting Docker Desktop | Small: `bootstrap.ts`, one new file | Fresh install, no Docker Desktop running, first deploy passes |
| B | Publish ports on the Mac's loopback so the app opens at `127.0.0.1:<port>` instead of the machine's address | Small | A deployed app opens in Safari from the UI's link |
| C | Fix B10, and close first-visitor registration when not on loopback | Small | A member cannot open another team's container |
| D | Seal the network: `--internal` network plus a relay bound to the gateway address; confirm no Mac service is bound to all addresses | Medium, and the part most likely to surprise | The sealing tests of GitTube design D-02, run from inside the machine |
| E | "Try a repo": paste a GitHub address, pick the pack by rule (Dockerfile, compose, else Railpack), deploy, and remove it when done | Medium | The first slice of stage 2, on five repos |
| F | For stage 1 only: one machine per run, lifetime and idle stop, and GitTube's catalog and licence check in front | Large; this is GitTube's own `runner` and `planner` work | GitTube's phase 1 |

Steps A to E make the stage 2 app. Step F is where GitTube's own design takes over, and where this project's tested recipe (engine in a machine, Railpack through BuildKit) is evidence for GitTube's phase 1, not code to copy.

## Open questions for the owner

1. Capabilities: the in-machine engine needs `--cap-add ALL`. GitTube's design says none. Accept it inside a per-run machine, or look for a narrower set?
2. Is stage 2 a separate product (this project, renamed) or a part of GitTube's repository? GitTube's rules (pnpm, packages, Postgres, three browsers) differ from this project's.
3. Stage 2 on machines other than a Mac: Apple `container` is Mac-only. Not looked at.

## Not tested

The terminal, databases, the proxy with domains, remote servers over SSH, and backups against the in-machine engine. An `--internal` machine with a relay. More than one machine at once. Restart behaviour after the Mac sleeps or reboots. Any repo beyond Coolify's own example repo.
