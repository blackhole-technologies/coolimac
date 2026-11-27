# Coolify for macOS Docs — Status

**Last updated:** 2026-11-27
**State:** Coolimac runs a pasted GitHub repo directly on the Mac, sealed by macOS, with no Linux machine: as a web app (`node bin/coolify.ts`, port 8389) and as a native Swift app (`native/build/Coolimac.app`, built by `node scripts/build-native.ts`). Pages, Node, Python, Go and Rust programs and command-line tools can run; Docker-only repos are turned away with the reason. What the seal refuses, and the one thing it cannot stop, are in the no-machine plan. Checked with the session's own stand-in repositories and probes: `npm test` 103 of 103. No real GitHub repository has been run yet. The original Coolify-style screens (servers, deployments, databases, proxy) need the Linux machine and are off unless `COOLIFY_ENGINE=machine`.
**Awaiting owner:** to try a real repository in both apps.

## Index

| Document | What it holds | Status |
|---|---|---|
| [specs/](specs/STATUS.md) | The frozen spec of 2026-11-22 and requirement status | current |
| [plans/](plans/STATUS.md) | The build plan (complete); the sealed-engine plan (stopped after E); the no-machine plan, web app and native app (current) | current |
| proof/ | Pictures saved by the end-to-end runs of 2026-11-27 (`web-*` from the web page, `native-*` from the Mac app's window), made with the example projects, not real repositories | current |
| [audits/](audits/STATUS.md) | Whether this project can be part of GitTube: corrected answer of 2026-11-27 and what the `sealed-engine` work is worth | current |

## Not tracked

| Folder | Reason |
|---|---|
| designs/ | empty: the architecture choices live in the build plan |
| archive/ | empty |
