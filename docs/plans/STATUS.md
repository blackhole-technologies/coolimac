# Coolify for macOS Plans — Status

**Last updated:** 2026-11-27
**State:** Three plans. The build plan (T1–T13) is closed. The sealed-engine plan stopped after step E. The no-machine plan of 2026-11-27 is the current one: repos run directly on the Mac sealed by macOS, in the web app and in a native Swift app, for pages, Node, Python, Go, Rust and command-line tools. `npm test` is 103 of 103, with tests that run escape attempts under the real seal and tests that hold the two apps to the same decisions and the same seal. No real GitHub repository has been run yet.
**Awaiting owner:** to paste a real repository into the web app and into `native/build/Coolimac.app` and see whether it runs (the session is not allowed to run third-party repositories by itself).

## Index

| Document | What it holds | Status |
|---|---|---|
| [2026-11-22-coolify-macos-build-plan.md](2026-11-22-coolify-macos-build-plan.md) | Architecture choices and tickets T1–T13 | complete · 13 of 13 done |
| [2026-11-26-sealed-engine-steps.md](2026-11-26-sealed-engine-steps.md) | Steps A–F from the second audit; what step A built and its checks | stopped · A to E done, D2 and F not to be done here |
| [2026-11-27-no-machine-web-and-native.md](2026-11-27-no-machine-web-and-native.md) | Running repos with no Linux machine: what the seal refuses, how a repo is run, what each app has, the checks, what is unchecked | superseded in part by the 28 November plan · N1–N6 and N9 (end to end with example projects) done, N7 (real repositories) not done, N8 not started |
| [2026-11-28-three-projects-two-apps.md](2026-11-28-three-projects-two-apps.md) | Coolimac, compiler and GitTube joined in both apps: the browser-tab lane, the shared package store, gittube.json, Put it online; five real repositories run; what is unchecked | current · J1–J21; J21 (the run record) web app only, deployment to a real server not run |
