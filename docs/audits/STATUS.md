# Coolify for macOS Audits — Status

**Last updated:** 2026-11-28
**State:** The owner's product is online and his Mac is only the test bench; every earlier verdict here assumed the Mac was the server. Corrected answer: not as it is; its build-and-run engine is the kind an online GitTube needs, but whether strangers' runs can be isolated on a real server with it is not researched, and that decides it. The settled audit holds the verdict and the tested facts GitTube's design needs. The two audits of 2026-11-26 keep their test results; their verdicts are replaced. The full audit of 28 November is the newest: it grades every area of Coolimac as it stood that afternoon and found three weaknesses in the seal, which are not fixed.
**Awaiting owner:** the decisions in section 8 of the full audit's report (which project is the public front and under what name; whether the old Coolify code is removed; whether the Mac app becomes a window around one engine; whether videos move to YouTube's official interface).

## Index

| Document | What it holds | Status |
|---|---|---|
| [2026-11-28-full-audit/](2026-11-28-full-audit/STATUS.md) | The full audit of 28 November: what Coolimac is, its history, the idea and its space, every area graded with its findings, three weaknesses in the seal shown by test, the order of work | complete |
| [2026-11-27-gittube-fit-settled.md](2026-11-27-gittube-fit-settled.md) | The corrected verdict, what steps A to E are worth for an online product, facts about the test bench, notes for the next session | current |
| [2026-11-26-gittube-fit.md](2026-11-26-gittube-fit.md) | The code as it stood on 26 November against GitTube's rules; vendor facts read that day | stale: its blockers B1 to B10 describe `main`, not the `sealed-engine` branch; its verdict stands |
| [2026-11-26-gittube-fit-what-could-be-done.md](2026-11-26-gittube-fit-what-could-be-done.md) | Tests in Apple `container`; a fit by stage; steps A to F | stale: "a credible base for stage 2" is withdrawn; the test tables are true |
