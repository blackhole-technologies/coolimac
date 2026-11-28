# Coolify for macOS Plans — Status

**Last updated:** 2026-11-28
**State:** Five plans. The build plan (T1–T13) is closed. The sealed-engine plan stopped after step E. The no-machine plan of 27 November is superseded in part by the two plans of 28 November, which are the current ones: the three-projects plan (what each app has, and the real repositories tried) and the code-reader plan (reading code before it runs, repairing a failed run, pnpm in place of npm; web app only). On 28 November, after the code reader was joined in, `node --test --test-concurrency=1 test/*.test.ts` was 173 of 173. Of the three weaknesses in the seal the audit of 28 November showed by test, the output log and the seal file are closed in both apps and the child that survives Stop in the web app only; the audit's other seal findings (allow by default, no limits, the shared Python folder) are open.
**Awaiting owner:** whether npm stays as the fallback when pnpm cannot install a project (it does today); and nothing else here: the Mac app now gets the reading, pnpm and the repair by calling the web app's own code carried inside it.

## Index

| Document | What it holds | Status |
|---|---|---|
| [2026-11-22-coolify-macos-build-plan.md](2026-11-22-coolify-macos-build-plan.md) | Architecture choices and tickets T1–T13 | complete · 13 of 13 done |
| [2026-11-26-sealed-engine-steps.md](2026-11-26-sealed-engine-steps.md) | Steps A–F from the second audit; what step A built and its checks | stopped · A to E done, D2 and F not to be done here |
| [2026-11-27-no-machine-web-and-native.md](2026-11-27-no-machine-web-and-native.md) | Running repos with no Linux machine: what the seal refuses, how a repo is run, what each app has, the checks, what is unchecked | superseded in part by the 28 November plan · N1–N6 and N9 (end to end with example projects) done, N7 (real repositories) not done, N8 not started |
| [2026-11-28-three-projects-two-apps.md](2026-11-28-three-projects-two-apps.md) | Coolimac, compiler and GitTube joined in both apps: the browser-tab lane, the shared package store, gittube.json, Put it online; five real repositories run; what is unchecked | current · J1–J26, deployment to a real server not run |
| [2026-11-28-code-reader-and-self-repair.md](2026-11-28-code-reader-and-self-repair.md) | Reading a repository's code before it runs (rules on every file, an AI on what matters, remembered by fingerprint), watching where it connects, repairing a run that fails, pnpm in place of npm, and three of the audit's seal findings; what was measured and what it does not do | current · R1–R8 and S1–S4 seen working in the web app, R6 once on a real repository; R9 to R12 (the reading, holding install scripts back, pnpm, repair and the watch on connections in the Mac app) seen through its engine, its window drawn off screen and looked at |
