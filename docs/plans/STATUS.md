# Coolify for macOS Plans — Status

**Last updated:** 2026-11-26
**State:** Two plans. The build plan's tickets T1–T13 are closed. The sealed-engine plan (steps A–F) has steps A, B and C done: the engine is a Docker Engine in its own Apple `container` machine, Docker Desktop is not used, published ports answer on the Mac at 127.0.0.1, a member's terminal is limited to the team's own resource containers, and the first account can only be made from the Mac itself. Checks: `npm test` (41); `scripts/e2e.ts` against the engine machine (36 of 36 of the steps run); `scripts/ui-check.ts` in WebKit.
**Awaiting owner:** the go-ahead for step D.

## Index

| Document | What it holds | Status |
|---|---|---|
| [2026-11-22-coolify-macos-build-plan.md](2026-11-22-coolify-macos-build-plan.md) | Architecture choices and tickets T1–T13 | complete · 13 of 13 done |
| [2026-11-26-sealed-engine-steps.md](2026-11-26-sealed-engine-steps.md) | Steps A–F from the second audit; what step A built and its checks | current · 3 of 6 done |
