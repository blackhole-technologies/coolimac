# Coolify for macOS Plans — Status

**Last updated:** 2026-11-26
**State:** Two plans. The build plan's tickets T1–T13 are closed. The sealed-engine plan (steps A–F) has steps A to E done: the engine is a Docker Engine in its own Apple `container` machine, Docker Desktop is not used, published ports answer on the Mac at 127.0.0.1, a member's terminal is limited to the team's own resource containers, the first account can only be made from the Mac itself, and the machine is on an internal network whose one way out is a relay that passes HTTPS and HTTP to public addresses only. One gap remains and is named in the plan: Mac services that listen on every address. A "Try a repo" page takes a public GitHub address, chooses how to run it by rule and runs it in the machine; six real repositories were tried. Checks: `npm test` (53); `scripts/seal-check.ts` (19 of 19); `scripts/e2e.ts` against the engine machine (36 of 36 of the steps run); `scripts/ui-check.ts` in WebKit.
**Awaiting owner:** whether to build step D2 (a machine with no network, which closes step D's gap) before anything else; step F is GitTube's own work.

## Index

| Document | What it holds | Status |
|---|---|---|
| [2026-11-22-coolify-macos-build-plan.md](2026-11-22-coolify-macos-build-plan.md) | Architecture choices and tickets T1–T13 | complete · 13 of 13 done |
| [2026-11-26-sealed-engine-steps.md](2026-11-26-sealed-engine-steps.md) | Steps A–F from the second audit; what step A built and its checks | current · 5 of 7 done |
