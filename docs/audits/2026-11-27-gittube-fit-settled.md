# Audit, settled — can coolify-macos be used as part of GitTube?

**Date:** 2026-11-27
**Replaces:** the verdicts of the two audits of 2026-11-26, which disagreed with each other. Their test results stand; their verdicts do not. Corrected later on 27 November when the owner said what the product is; the first version of this file answered a flat "no" on the wrong picture.
**Question asked by the owner:** can this project be used as part of GitTube?

## Read this first: the picture every earlier verdict used was wrong

The owner said on 27 November: the product is **online**, and his Mac is only where it is **tested** before it goes online ("that was only so we could test the web app"). GitTube's documents of 22 November, and all three verdicts written in this project, treated the Mac as the product's permanent server. Anything below that depends on "the Mac is the server" is about the test bench, not the product.

## Verdict

**What coolify-macos is.** A program that runs on one Mac and uses a browser window as its screen. It is not a web app (nothing is online, nobody else can reach it) and not a native Mac app (no application, no installer). It is a clone of another product, Coolify, under that product's name.

**Can it be used as part of GitTube?** Not as it is. One part of it is the kind of thing an online GitTube needs: an engine that takes a GitHub address, builds the repo (its own Dockerfile, its compose file, or automatically with Railpack), runs it on a Linux computer, and gives back an address, logs and a terminal. It already drives remote Linux servers over SSH, which is the online case.

**What decides it, and is not known.** It runs every app as a container on one shared Docker engine. That is not safe for code from strangers. Online, each run needs its own sealed space on the server. Whether this engine can be given that on a real server has **not been researched**. If it cannot, the engine is the wrong base however well the rest works.

**What else it lacks for an online product.** Runs that end by themselves and clean up; visitors (it has one owner, no accounts for other people, no rule that only the person who started a run can open it); everything about the repo itself (licence handling, videos, the catalog).

## What steps A to E are worth for an online product

| Step | What was built | Worth |
|---|---|---|
| A | The engine runs inside an Apple `container` machine instead of Docker Desktop | Only as a local stand-in for a server while testing on the Mac |
| B | Ports of apps in that machine open on the Mac at 127.0.0.1 | None. Test bench only |
| C | A member opens only their own team's containers; the first account only from the Mac itself | Some. An online version needs both ideas |
| D | The machine is cut off from the internet and the home network, with a relay as its one way out | The idea carries over (a run online should not reach whatever it likes). The Apple-specific parts do not |
| E | A "Try a repo" page: paste a GitHub address, it is built, run, opened and removed | Yes. It is the paste-a-repo flow. Six repos tried: four ran |

## What was wrong in the earlier audits

| Earlier statement | Where | Correction |
|---|---|---|
| "No, not as a component." | first audit | Correct. It should have stopped here. |
| "A credible base for stage 2", "Yes, as a base" | second audit | **Withdrawn.** It needs Node and Apple's `container` tool installed by hand, runs only on Apple silicon with macOS 26, and has no installer or window of its own. A person cannot download and use it. |
| Steps A to F as a way forward | second audit, the plan | Steps A to E were built here and their checks ran. They made this clone safer and added a "Try a repo" page. They did not move GitTube forward: GitTube's own plan was still at phase 0 afterwards. This repeated a failure GitTube's assessment had already named: retrofitting a Mac app instead of building the hosted one. |

## Facts about the test bench (Apple's `container` tool on the owner's Mac)

These matter only for testing on the Mac. They say nothing about a real server. These are facts from commands run on the owner's Mac (Apple `container` 1.5.0, macOS 26.5.1) on 26 November. Each bears on GitTube's design part 01 (`runner`). They are evidence for GitTube to use, not code to copy.

| # | Fact | Bears on |
|---|---|---|
| 1 | A machine has its own kernel and disk. `/Users` does not exist in it. | D-02 sealing 1: holds |
| 2 | On the default network a machine reaches the internet **and the home network** (it pinged the router). | D-02 sealing 2: the default network must not be used |
| 3 | On an `--internal` network a machine reaches neither the internet nor the home network. Tested by name, by address and by ping. | D-02 sealing 2: holds for those |
| 4 | On an `--internal` network a machine **still reaches the Mac** at the network's gateway address, for any Mac service that listens on every address. A service bound to 127.0.0.1 is not reachable. Apple's issue 1320, open. | **D-02 sealing 2 is not fully met by `--internal`.** GitTube's api, database and relay must bind to loopback or a chosen address, and the owner's other services (on this Mac: Ollama, Docker Desktop's published ports, ControlCenter) stay reachable |
| 5 | `container run --network none` gives a machine with only a loopback interface, and `--publish-socket` lets the Mac reach a socket inside it. | A way to close fact 4 without administrator rights: everything travels over sockets the Mac opens. Not built |
| 6 | A relay on the Mac, bound to the internal network's gateway address, can be the machine's only way out: it reads the TLS server name or HTTP Host, resolves the name itself and passes only public addresses. Rules inside the machine point ports 443 and 80 and DNS at it. If a program removes those rules it loses the internet and gains nothing. | D-02's relay: works, and works for tools that ignore proxy settings, which D-02 listed as a consequence it expected to suffer |
| 7 | Relay traffic forwarded straight on to a nested container crawls (70 MB in 116 s). Ended at the machine by a small forwarder it is fast (11 s). | D-02: applies only if containers are nested in the machine |
| 8 | A Docker Engine runs inside a machine, but only with `--cap-add ALL` and `/proc/sys` remounted writable. | D-02's open question (b): **yes it works**, and it breaks D-02 sealing 4 ("no `--cap-add`"). An owner decision |
| 9 | Inside such a machine, a compose file that asks for `/Users`, `/` and the Docker socket, privileged, sees only the machine's own disk. | The failure of the old audit (compose files writing into the owner's home folder) cannot happen this way |
| 10 | The machine's link carries packets of 1280 bytes. Docker's default is 1500 and must be lowered. | Any Docker-in-machine design |
| 11 | Railpack (`prepare`, then build through BuildKit) builds a repo with no Dockerfile inside a sealed machine. Measured: 146 s and 170 s. | Design part 02, the planner tool |
| 12 | macOS refuses an ordinary process a listener on 127.0.0.1 below port 1024 (`EACCES`), and allows one on all addresses. | Design part 03 (`door`): ports 80 and 443 |
| 13 | Common ports a repo publishes (8000 was the case) are often already taken on the Mac. | Design part 03: never assume the repo's port is free |
| 14 | A socket path for `--publish-socket` must be shorter than about 104 characters. | fact 5 |
| 15 | Six repos tried from a pasted address: a plain web page, a Dockerfile repo, a Railpack build and a compose repo ran and opened; one failed because its own Dockerfile is broken; one had nothing to run. | Small sample. Not a run-rate. GitTube's real measure is 5 of 60 |

## What coolify-macos does not give GitTube

A machine per run; lifetimes, idle stop and the sweep; accounts for other people; the invite list; a run's address that opens only for the person who started it; a terminal as the screen for command-line tools; the catalog, licence check and removal requests; videos; the run-rate measure and recipes; Postgres and the job queue; three browsers. That is most of GitTube.

## Where things are

- The code of steps A to E is on the `sealed-engine` branch of the private repo `blackhole-technologies/coolimac`. `main` is the build as it was on 22 November.
- The mechanisms behind the facts above are in `src/machine.ts` (machine, internal network, rules), `src/relay.ts` (relay and DNS), `src/doors.ts` (ports on the Mac), `src/exposure.ts` (what the Mac exposes) and `scripts/seal-check.ts` (the sealing tests). GitTube's rule is that anything brought across is rebuilt to its own rules with tests, and that waits on its OD-02.
- Nothing from this project runs on the Mac. No machine, volume or network of this project exists. The owner's real data folder was never touched by the new code.
- Work on this project is stopped. Steps D2 and F of the plan are not to be done here.

## For the next session in this project

- Do not continue steps D2 or F. They are test-bench work.
- The open question that decides whether this engine is worth anything to the owner's product: can strangers' runs be isolated on a real Linux server with this design? Research it, with sources read that day, before building anything.
- The owner is not a developer. Tables of passes, code and screenshots of this app's screens told him nothing.
- This session did not open or change `~/Projects/gittube` or `~/Projects/bit-tube` beyond reading; the owner does not want this project's sessions working there.
