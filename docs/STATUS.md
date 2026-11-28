# Coolify for macOS Docs — Status

**Last updated:** 2026-11-28
**State:** Coolimac runs a pasted GitHub repo directly on the Mac, sealed by macOS, with no Linux machine: as a web app (`node bin/coolify.ts`, port 8389) and as a native Swift app (`native/build/Coolimac.app`, built by `node scripts/build-native.ts`). What each app has, and the real repositories tried, are in the three-projects plan of 28 November. Since 28 November the web app also reads a repository's code before any of it runs, holds it for the person when the reading says stop, repairs a run that fails where it can, and installs with pnpm in place of npm (the code-reader plan); the Mac app has the same, by calling the web app's own code carried inside it, except that it reports unexpected connections and cannot hold them back. Checked on 28 November: `node --test --test-concurrency=1 test/*.test.ts` 173 of 173, the page in WebKit, and one real repository through the web app with the real Claude. Of the three weaknesses in the seal the audit of 28 November showed by test, two are closed in both apps and the third in the web app only; its other seal findings are open (the code-reader plan lists which). The original Coolify-style screens (servers, deployments, databases, proxy) are still in the web app's menu.
**Awaiting owner:** the two questions in [plans/STATUS.md](plans/STATUS.md).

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
