# Audit of 28 November 2026 — Tests and proof scripts (test/, scripts/) — read only, nothing was run

Read by one background reader, from the code and files, with nothing run unless it says so. A finding marked "held" was read again by a second reader who tried to knock it down; "lowered" and "not upheld" are that reader's verdicts. Findings without a mark were read once.

**Grade as it stood:** C: the seal and parity tests are real and well aimed, but they only use well-behaved programs, several "refused" checks cannot fail, the newest features (online, tab server, sleep, web routes, video search) have no automated test, proofs do not gate anything, and nothing runs automatically.

## What this area is

How I checked: I read every file in /Users/alchemy/Projects/coolify-macos/test and /Users/alchemy/Projects/coolify-macos/scripts, both plan documents, and the parts of src/native.ts, src/egress.ts, src/tryrepo.ts, src/catalog.ts and the Swift engine that the tests call. I ran no test, script, build or app, so I cannot say how many tests pass today.

There are two kinds of checking here.

The first is the automated set, started with "npm test": 13 files, run one after another by Node's built-in test runner. About a third of it (api, domain, queue, doors, most of seal.test.ts, most of terminals) tests the older Coolify-style part that is switched off by default, using fakes. The rest tests the current product. The best of it is real: small made-up repositories are downloaded from a stand-in for GitHub, started under the real macOS seal, and asked over HTTP whether they could read the home folder. Another file holds the Swift app to the web app on 55 kinds of folder and compares the two seals character for character.

The second kind is the "prove" scripts. They drive the real page in WebKit or the real Mac window, with example projects or real GitHub repositories. They are run by hand, print what happened, and save pictures. They are not part of "npm test", and the most important one (prove-real.ts) never reports failure to whatever ran it.

The weak points:
- Every test program is well behaved. No test has a sealed program attack the app's own files inside its folder, leave its process group, or bypass the listen-on-this-Mac hook. Reading the code, the first of these looks like a real way out of the seal (first finding; inferred, not run).
- Some "refused" checks would pass with no seal at all.
- Being online, sleeping and waking, the tab server, the web page's trial routes, YouTube search parsing and the 10-minute command limit have no automated test.
- The native tests are skipped silently if the app is not built, and use whatever binary is there.
- Nothing runs the tests automatically.
- The record of real repositories is prose in a plan plus pictures that later runs overwrite.

## Done well

- Escape attempts run under the real sandbox-exec with the profile the app's own function writes, and there is one positive control: /Users/alchemy/Projects/coolify-macos/test/seal-escape.test.ts:16-29 and :81-88 (write inside its folder must succeed).
- The end-to-end web test goes through the real startTrial flow (fetch facts, download, unpack, detect, seal, start, serve, remove) with only GitHub replaced, and the probe program reports from inside the seal: /Users/alchemy/Projects/coolify-macos/test/tryrepo-native.test.ts:140-157. It also checks nothing was written outside (:148) and that the folder and the program are gone after Remove (:153-156).
- The data folder used in that test has a space in its name on purpose, matching the real 'Application Support' (tryrepo-native.test.ts:125). This already caught a real fault.
- Parity as a test: the Swift app and the web app must give the same plan for 55 folder shapes times 4 tool sets and the same seal text for 5 tool sets (/Users/alchemy/Projects/coolify-macos/test/native-app.test.ts:89-108). The plan records this test finding fault 21.
- Detection is tested with an injected 'is this tool installed' function, so those tests do not depend on what this Mac has (/Users/alchemy/Projects/coolify-macos/test/detect.test.ts:14-17).
- Path-escape cases for the files editor are tested in both apps, by '..', by absolute path and through a link (test/code.test.ts:38-55, test/native-app.test.ts:217-232); the page server's refusal to follow an outside link is tested in both (tryrepo-native.test.ts:159-170, native-app.test.ts:186-196).
- The proxy's address rules are tested as pure functions with an injected name lookup, including a name that resolves to both a public and a private address (/Users/alchemy/Projects/coolify-macos/test/seal.test.ts:8-27).
- The AI judge is tested against a stand-in program, so the test spends none of the owner's Claude usage (test/code.test.ts:87-104).
- Proof scripts start a fresh copy of the web app in a new data folder on a port the Mac chooses, not the owner's instance on 8389 (scripts/prove-web.ts:23-26, scripts/prove-real.ts:33-35, scripts/prove-online.ts:22-25).
- prove-online.ts checks the real meaning of 'online': kill the program and wait for it to come back, stop and start Coolimac and wait again, then take offline (scripts/prove-online.ts:84-106), and exits non-zero on failure (:114).
- The plan documents say plainly what was not checked and which checks were by hand.

## Findings

### 1. No test has a sealed program attack the app's own files in its folder; by the code, a program can make the unsealed app write outside the trial folder (inferred, not run)

**Severity:** critical (held) · **Where:** `src/native.ts:241`

**What the code says:** The seal lets the program write anywhere in its trial folder: `(allow file-write* (subpath ${q(dir)})` (src/native.ts:121). The app itself, outside the seal, keeps writing into that same folder by path: `const log = join(real, 'output.log')` (:234), `appendFileSync(log, b)` for every chunk the program prints (:241), `writeFileSync(profile, sealProfile(...))` for `seal.sb` on every start (:208-212), and the two hook files (:186-189). None of these checks whether the path has become a link. Swift does the same for the log at each start: `FileHandle(forWritingTo: log)` then `seekToEndOfFile()` (native/Sources/Coolimac/Engine.swift:368-387). No file in test/ replaces output.log, seal.sb or hooks with a link (checked by reading all 13 files).

**How it goes wrong:** A hostile repository's start script deletes its own output.log and puts a link there pointing at a file in the owner's home (for example the shell start-up file), then prints lines of its choosing. The web app, which is not sealed, appends those lines to that file. Next time the owner opens a terminal, they run outside the seal. The same trick on seal.sb overwrites any file the owner can write with the profile text at the next Wake, terminal or command. I did not run this; it follows from the lines quoted. Whether macOS's sandbox blocks creating the link itself is not checked; the profile shown has no such rule.

**Fix:** Smallest: keep the app's own files (seal.sb, output.log, hooks) in a sibling folder the seal does not allow writing to, and allow writes only to src, home, tmp, cache and data. Then add a test repository to tryrepo-native.test.ts and native-app.test.ts whose program swaps each of those names for a link to a canary file outside, and assert the canary is unchanged after start, output, Wake and Remove.

**Second reader:** The finding holds as stated for the web app, by reading only; nothing was run, as the reviewer also said.

What I read:
- /Users/alchemy/Projects/coolify-macos/src/native.ts:120-121 — the seal denies all writes, then allows `file-write*` on the whole trial folder (`subpath dir`). The profile has no rule against creating links and no carve-out for `output.log`, `seal.sb` or `hooks/`, which sit in that same folder beside `src/`.
- src/native.ts:234-241 — the unsealed app sets `log = join(real, 'output.log')` and calls `appendFileSync(log, b)` for every chunk the program prints. The path is re-opened by name on each chunk and no link check is made. A grep of native.ts for lstat, O_NOFOLLOW, readlink and isSymbolicLink found none; `realpathSync` is applied only to the folder (:206), not to the files in it.
- src/native.ts:208-212 — `writeFileSync(profile, ...)` on `seal.sb` at every `prepare`, which is called from `startProgram` (:231) and `sealedShell` (:249). It follows a link.
- src/native.ts:186-189 — `mkdirSync(hooks, {recursive: true})` then two `writeFileSync` calls. If `hooks` has been replaced by a link to a folder, the two fixed-content files land in that folder.
- src/tryrepo.ts:324-326 — typed commands go through the same `startProgram`, so the same path applies.

So the scenario follows from the code: a start script can remove `output.log`, put a link there to a file the owner can write, and print lines of its choosing, which the unsealed app appends to the link's target. The program controls the content written through `output.log`. Through `seal.sb` and the hooks it controls only where the app's fixed text lands, so that part is overwrite or corruption, not chosen content.

Tests: there are 13 test files plus helpers.ts in /Users/alchemy/Projects/coolify-macos/test. A grep for `output.log`, `seal.sb`, `hooks`, `symlink` and `ln -s` shows links are used only for reading out (native-app.test.ts:192, :225; code.test.ts:46; tryrepo-native.test.ts:24). test/seal-escape.test.ts:31-46 has no case that swaps the app's own files for links. The "no test" part holds.

Not checked:
- Whether macOS's sandbox refuses creating a link whose target is outside the folder. I believe the check is on the link's own path, which is allowed, but this was not run.
- The program must know the home path to aim the link. It is not told HOME, but its own folder path is given to it by real path (:141-144). Inferred: if the data folder is under the home folder, the path reveals it. I did not read `defaultDataDir`.

Swift app, narrower than stated:
- native/Sources/Coolimac/Engine.swift:368-387 — `FileHandle(forWritingTo: log)` is opened once per start and held, so a link swapped during a run takes effect only at the next start. It then follows the link and appends, so the log route still holds.
- Engine.swift:351 and :261-262 — `seal.sb` and the hooks are written with `atomically: true`. Whether Foundation follows or replaces a link in that mode is not checked, so the `seal.sb` overwrite is unconfirmed for the native app.

Related, inferred and not run:
- src/tryrepo.ts:69 and :487 read `output.log` by path with no link check and return its content. A link there would show another file's content in the owner's own view, and line 69 feeds it to `plainReason`.
- `seal.sb` is writable by a sealed process that is still running, such as a terminal or a kept-online program. It could race the rewrite at :212 against `sandbox-exec -f` reading it at :240.

Severity stays critical under the task's own definition: a hostile repository can cause writes of its chosen content to owner files outside the trial folder.

Worth keeping: `realpathSync` plus prefix checks on the project folder (src/native.ts:219-222) and on file reads (src/tryrepo.ts:395-397), and the seal-escape test table (test/seal-escape.test.ts:31-46). The same checks are missing for the app's own files in the trial folder.

### 2. Several 'refused' escape tests would pass with no seal at all

**Severity:** high (not upheld as stated; second reader: medium) · **Where:** `test/seal-escape.test.ts:48`

**What the code says:** Every case asserts only `assert.equal(sealed(command), false)` (:48-50), where false means any non-zero exit or a timeout (:26-29). No case is first run without the seal to show it would succeed. `['signal another program', 'kill -0 1']` (:40): process 1 belongs to root, so an ordinary user is refused with or without a seal. `'nc -z -G 2 127.0.0.1 22 || ... 80 || ... 5432 || ... 11434'` (:45) is false whenever none of those four ports is listening on this Mac. `'nc -z -G 3 1.1.1.1 443'` (:44) is false whenever the Mac is offline. `osascript ... System Events` (:35) and `screencapture` (:37) can be refused by macOS privacy permissions alone (inferred; depends on this Mac's settings).

**How it goes wrong:** A change to the profile drops `(deny signal (target others))` or the network deny. The matching tests still pass, because the command fails for another reason. The plan's table row 'sees the list of running programs, or signals one: refused' stays marked as held by a test.

**Fix:** For each case, run the same command unsealed first and require it to succeed (skip with a printed reason if it cannot on this Mac), then run it sealed and require failure. Replace `kill -0 1` with signalling a helper process the test starts itself as the same user. Replace the fixed port list with a listener the test opens on 127.0.0.1.

**Second reader:** Overstated: the weakness in the test file is real, but the claimed scenario is refuted by a second test, so medium rather than high. Checked by reading only; nothing was run.

What holds (/Users/alchemy/Projects/coolify-macos/test/seal-escape.test.ts):
- :26-29 `sealed()` returns `r.status === 0`, so any non-zero exit or the 30 s timeout counts as "refused". :48-50 asserts only `sealed(command) === false`. No case is run unsealed first as a control.
- :40 `kill -0 1`: process 1 is root's launchd, so an ordinary user is refused with or without a seal (known macOS behaviour, not run here). This case proves nothing about `(deny signal (target others))`.
- :45 the four-port `nc` probe is false whenever none of 22/80/5432/11434 is listening on this Mac, sealed or not.
- :44 `nc -z -G 3 1.1.1.1 443` is false whenever the Mac is offline; unlike the positive case at :84-85, it has no online check or skip.
- :35 osascript and :37 screencapture being refused by privacy permissions alone is inferred and not verified.

What does not hold:
- The scenario says dropping `(deny signal (target others))` or the network deny leaves the tests passing. /Users/alchemy/Projects/coolify-macos/test/native.test.ts:16-18 asserts the generated profile text contains `(deny signal (target others))`, `(deny process-info* (target others))` and `(deny network-outbound)` followed by the proxy-only allow. Both files run under the same `npm test` glob (package.json:13), so removing either rule fails the suite. The rules are present at /Users/alchemy/Projects/coolify-macos/src/native.ts:125-128.
- "Would pass with no seal at all" is true only for individual cases. With an empty or broken profile, :33 (`ps` count over 20), :38, :42 and :43 (listing /private/tmp, listing the home folder, touching a file in the system temp folder) would succeed and so fail the test. A profile that fails to load is caught by the positive case at :82.
- The plan row "sees the list of running programs, or signals one: refused" (docs/plans/2026-11-27-no-machine-web-and-native.md:39) is half backed: the `ps` case at :33 is a real behavioural check; only the "signals one" half rests on the vacuous `kill -0 1` plus the text assertion.

Remaining gap: the text assertions in native.test.ts show the rules are present, not that they take effect. A later added allow rule (later rules win, native.ts:107) that reopened signals or direct network access would be caught by neither file for the signal, loopback-services and offline direct-internet cases. That is a test-quality gap in three or four of 15 cases, not a current hole in the seal.

Fix direction: signal a process the test itself starts as the same user outside the seal, probe a listener the test opens on 127.0.0.1, and run each command unsealed first, skipping when it fails there.

Worth keeping: the paired positive case at :81-88 that proves the seal loads and still permits work, and the profile text assertions with rule-order checks at native.test.ts:19-20.

### 3. Process containment is tested only with well-behaved programs; a program that leaves its process group escapes Stop, Remove, the memory limit and the listening check (inferred, not run)

**Severity:** high (held) · **Where:** `src/native.ts:306`

**What the code says:** Stop is `process.kill(-run.child.pid, 'SIGKILL')` (src/native.ts:306-308): the process group only. Memory is `ps -o rss= -g <pid>` (:285-289) and listening ports are `lsof ... -g <pid>` (:269-280): the group only. The seal profile (:115-129) has no rule against starting a new session. The test programs never do that (tryrepo-native.test.ts:31-112); the only after-Remove process check is in a hand-run script with the example projects (scripts/prove-web.ts:140-141).

**How it goes wrong:** A repository's server starts a child in a new session (Node's `detached: true`, Python's `os.setsid()`; ordinary dev tools do this too). Remove deletes the folder and reports nothing left, but the child keeps running, still sealed, with no memory limit, and if it listens on every address the 'other devices can reach it' warning is not shown.

**Fix:** Add a test repository whose server starts a detached child that listens on a second port; after Remove assert nothing answers on either port and no process has the trial folder in its command line. Fix the product to track descendants by more than the group (for example, kill every process whose sandbox or working folder is the trial, found by walking parent ids before the group is killed).

**Second reader:** The finding holds as stated, by reading only; nothing was run, so the escape itself remains inferred. The cited line numbers are 1-3 lines off.

What I read in /Users/alchemy/Projects/coolify-macos/src/native.ts:
- Line 240: the program is started with `detached: true`, so it leads its own process group.
- Lines 308-310: `stopRun` is only `process.kill(-run.child.pid, 'SIGKILL')`, which reaches that one group. Nothing follows up by folder, by parent, or by a sweep.
- Lines 286-290: `memoryMb` is `ps -o rss= -g <pid>`, the group only.
- Lines 271-282: `listening` is `lsof ... -g <pid>`, the group only.
- Lines 115-129: the seal profile is `(allow default)` with denies for files, mach-lookup, appleevent, signal, process-info and network-outbound. No rule covers starting a new session or process group.

What I read in /Users/alchemy/Projects/coolify-macos/src/tryrepo.ts:
- Every stop path goes through `stopRun` (lines 107, 111, 168, 184, 191, 197, 223, 231, 334, 508).
- Lines 513-518: `removeTrial` is stop, then delete the folder, then delete the record. It never checks for surviving processes.
- Lines 227-231 and 333: the memory limit depends on `memoryMb`.
- Line 172: the "other devices can reach it" check depends on `listening`.
- A grep of src/ for pgrep, pkill, killall, setsid and pgid found no other clean-up.

Tests:
- /Users/alchemy/Projects/coolify-macos/test/tryrepo-native.test.ts:31-112: every fixture (probe, pysite, stubborn, gosite, nodewide, pywide, gowide, hungry) is a single-process server that stays in its group.
- /Users/alchemy/Projects/coolify-macos/test/seal-escape.test.ts and test/seal.test.ts: no case for a new session or process group.
- /Users/alchemy/Projects/coolify-macos/scripts/prove-web.ts:140-141: the only after-Remove process check is `pgrep -f <dataDir>`, in a hand-run script over the example projects.

Two points the finding did not state:
- The native Swift app has the same shape: /Users/alchemy/Projects/coolify-macos/native/Sources/Coolimac/Engine.swift:372 starts the program under setsid and lines 453-454 kill only that group and pid.
- Because the seal allows writes under the trial folder path (native.ts:121), a surviving process could recreate the folder after Remove. This is inferred.

Limits on the claim:
- The escaped child stays inside the seal (the sandbox is inherited), so it gains no file or network access. The harm is an unbounded, invisible process that survives Stop, Remove and app exit, with the memory limit and the wide-listening warning bypassed.
- "Ordinary dev tools do this too" is unverified. A hostile repository needs one line to do it.

High is the right severity: it defeats the resource and exposure controls and blocks serving other people. It is not critical, because the seal's file and network limits still apply.

Worth keeping: stop, memory and listening are all measured from outside the seal, and the group is killed rather than a single pid.

### 4. 'Put it online', sleeping and waking, and the restart rule have no automated test

**Severity:** high (held, lowered to medium) · **Where:** `src/tryrepo.ts:257`

**What the code says:** putOnline, takeOffline, onlineTarget, onlineButDown, freeAddress, wakeTrial, the 'five times in ten minutes' rule (src/tryrepo.ts:240-252), start-again-at-boot (:529-533) and the front door in src/web.ts:396-408 are named in no test file (grep of test/ for online, wake, asleep, SLEEP_MINUTES found only the old Coolify `/applications/public` call at test/api.test.ts:133-137). The plan says so itself: 'No automated test covers being online' (docs/plans/2026-11-28-three-projects-two-apps.md:180). The only check is scripts/prove-online.ts, by hand, against a real repository from GitHub.

**How it goes wrong:** A later edit breaks the Host-name routing, lets two trials take one address, or lets a request for `name.localhost` reach Coolimac's own signed-in pages. `npm test` stays green; it is found only if someone reruns prove-online.ts by hand with the network up.

**Fix:** Add test/online.test.ts using the same stand-in repositories as tryrepo-native.test.ts: put one online, ask the app's own port with a Host header, kill the program and wait for it to return, check the five-restart cap with a program that exits at once, check a second trial is refused the same address, check Take offline. Add a sleep test with COOLIMAC_SLEEP_MINUTES set to a fraction of a minute.

**Second reader:** The facts hold as stated; the severity is overstated. It is a missing-test gap, not a defect in the running code, so medium rather than high. Everything below was read or grepped; no test was run.

What I checked:

- **What `npm test` runs:** /Users/alchemy/Projects/coolify-macos/package.json:13 runs only `test/*.test.ts`. Nothing in `scripts/` is part of it.
- **No test names the feature:** a case-insensitive grep of `test/` for online, wake, asleep, sleep_minutes, settleTrialsAtStart and `.localhost` found only three unrelated places:
  - test/api.test.ts:133-137, the old Coolify `POST /api/v1/applications/public` call;
  - test/seal-escape.test.ts:84-85, a check of whether the Mac has internet;
  - test/terminals.test.ts:33-36, an `x-forwarded-for` header on registration.
- **No test imports the functions:** the imports from `src/tryrepo.ts` in test/code.test.ts:10, 40, 139, test/tryrepo-native.test.ts:13 and test/tryrepo.test.ts:4 include none of putOnline, takeOffline, onlineTarget, onlineButDown, wakeTrial or settleTrialsAtStart.
- **No test calls the routes:** the `/trials/<id>/online|offline` route (src/web.ts:252) and `/trials/<id>/wake` route (src/web.ts:255-256) appear in no test file.
- **The untested code exists where the finding says:**
  - the five-times-in-ten-minutes restart rule at src/tryrepo.ts:240-251;
  - the online section starting at src/tryrepo.ts:257, with freeAddress, putOnline, takeOffline, onlineTarget and onlineButDown at about 261-292;
  - start-again-at-boot in settleTrialsAtStart at about src/tryrepo.ts:527-535;
  - the Host-name front door at src/web.ts:391-408, which runs before any sign-in check.
- **The plan admits it:** docs/plans/2026-11-28-three-projects-two-apps.md:180 reads "No automated test covers being online; it was checked by the run above only."
- **The only check is by hand:** scripts/prove-online.ts:1-16 takes a real `<owner/repo>` argument, starts the real server and drives WebKit.

Two small corrections to the finding:

- Line 257 is the section header, not putOnline itself, which sits about 14 lines lower.
- scripts/prove-real.ts also mentions online, wake or asleep, but it is likewise a by-hand script outside `npm test`.

Why medium: the current code does refuse a duplicate address (the 409 in putOnline) and does route by exact Host match. The risk is a future regression going unnoticed, not a present fault. The logic is cheap to test without the network, because onlineTarget, onlineButDown, freeAddress and the front door need only store rows, which makes the gap easy to close.

### 5. The tab server (375 lines, serves and transforms repository files, fetches packages) has no test

**Severity:** high (read once) · **Where:** `src/tab/server.ts:1`

**What the code says:** No test imports src/tab/server.ts (list of imports from test/*.ts). Tests only check that detection chooses the tab lane and what start command it gives (test/detect.test.ts:99-106, test/native-app.test.ts:34-38). The plan: 'The tab server has no automated test of its own; it was exercised only by the real repositories above' (docs/plans/2026-11-28-three-projects-two-apps.md:187). The seal used for a tab run also differs from the one the escape tests use: it adds the shared package store as writable (src/native.ts:212), and test/seal-escape.test.ts:21 builds the profile with no extra folders.

**How it goes wrong:** Fault 8 in the plan (styles carried inside packages were dropped; 'found only by looking at the picture') is the kind of regression that returns unnoticed. A path-escape in the tab server's file serving, or one repository poisoning the shared package store for the next, would not be seen by any test.

**Fix:** Commit a tiny Vite + React fixture and a Vue or Svelte one under examples/, start them through startTrial in a test, and assert: the page's main module is served as JavaScript, a CSS import is served, a request for `/../seal.sb` and for a link pointing outside are refused, and the store folder gets `react@<line>` once for two repositories.

### 6. The web page's own trial routes are untested, including the header check that protects the signed-in owner from a tried page

**Severity:** high (read once) · **Where:** `test/terminals.test.ts:27`

**What the code says:** The only `/ui/` addresses any test calls are `/ui/register` and `/ui/state` (grep of test/ for '/ui/'; terminals.test.ts:27-41). No test calls `/ui/trials`, the files, output, archive, wake, online, code or catalog routes in src/web.ts:230-256, and no test sends a changing request without the `x-coolify-ui` header to see it refused. The plan records that protection as examined once by hand against the running app (docs/plans/2026-11-28-three-projects-two-apps.md:186). The files-editor and trial functions are tested by calling them directly with a team id (test/code.test.ts:47-54), not through sign-in.

**How it goes wrong:** A new route is added outside the header check, or with the wrong role, or a route stops checking the team. A page served by a tried repository on another localhost port can then make the owner's browser start, edit or remove things. Fault 10 in the plan (the Remove button broke and answered 'Not found.') was this kind of break and was caught only by a hand-run script.

**Fix:** Add test/web-trials.test.ts on createApp(): for every POST/PUT/DELETE under /ui/, assert 403 without the header and 401 without a session; assert a second team gets 404 for the first team's trial on every trial route; run one full try, output, files, archive, remove cycle over HTTP.

### 7. prove-real.ts cannot fail: it always exits 0 and has no assertions

**Severity:** medium (read once) · **Where:** `scripts/prove-real.ts:268`

**What the code says:** The last line only prints: `console.log(`... ${ran} ran, ${turnedAway} turned away with a reason, ${failed} failed`)` (:268); there is no process.exit with a failure code and no `check()` as the other proof scripts have. The feature sections (videos, files editor, code, database, sleep, online) print what they saw and never compare (:86-249). A page is counted as 'ran' when it has any title or any text: `if (body.length > 0 || title) ran++` (:79), which an error page satisfies. There is a dead line `if (false) console.log(...)` (:130).

**How it goes wrong:** The script is rerun after a change; a repository that used to run now shows a framework error page. The script counts it as ran and exits 0. Only a person reading every printed line and opening the picture would notice.

**Fix:** Give it an expectations file (see recommendations) and compare: expected state, expected lane, a string the page must contain. Exit 1 on any mismatch. Turn each printed observation into a check().

### 8. The record of real repositories is prose plus pictures that later runs overwrite

**Severity:** medium (read once) · **Where:** `scripts/prove-real.ts:77`

**What the code says:** Pictures are written to fixed names in the tracked folder docs/proof: `real-${file}.png` (:77), `real-00-list.png` (:85), `real-video-player.png` (:129), `real-files-editor.png` (:147). `git status` at the start of this session shows seven of them modified and three untracked. No output of any proof run is saved as text; docs/proof holds only .png files (ls). The 34 repositories exist only as tables in docs/plans/2026-11-28-three-projects-two-apps.md:41-106, without the commit of each repository that was run, and the plan itself says of the last ten 'some rows were read out of step' (:93). Downloads are by branch (`/tar.gz/refs/heads/<branch>`, src/native.ts:34), so the same address gives different files next week.

**How it goes wrong:** The plan says 'picture looked at: real-video-player.png' for podinfo. A later run for another repository replaced that file. The evidence for the earlier claim is gone, and nobody can rerun the same 34 and compare, because neither the exact files nor the expected results are recorded in a form a program can read.

**Fix:** One file, for example test/real-repos.json: per repository the address, the commit, the expected lane (tab / sealed / turned away), the expected final state, a string its page must contain, and the last date and result. Have prove-real.ts read it, write results and pictures into a dated folder, and never overwrite.

### 9. The end-to-end tests send real searches to YouTube on every run

**Severity:** medium (read once) · **Where:** `src/tryrepo.ts:130`

**What the code says:** startTrial fires `void findVideos(project, process.env.COOLIMAC_GITHUB_API ? undefined : { owner: ref.owner, name: ref.repo, ... })` (src/tryrepo.ts:130). test/tryrepo-native.test.ts replaces global fetch for GitHub only and passes everything else through: `return realFetch(input, init)` (:121), and does not set COOLIMAC_GITHUB_API. So each of its roughly 14 startTrial calls runs searchVideos against https://www.youtube.com/results (src/catalog.ts:173) for names like 'me/probe'. Read, not run.

**How it goes wrong:** `npm test` makes a burst of real requests to YouTube from the owner's address each time; offline or rate-limited, they fail silently. The results are thrown away, so the test proves nothing about videos while still depending on the outside world, and a late answer can write to the store after a trial was removed.

**Fix:** In the test's fetch stand-in, answer youtube.com with a saved fixture or an empty page, and fail the test on any other outside address. Better long term: findVideos takes its addresses from one settings object the tests can point at a stand-in.

### 10. YouTube search parsing, the project's-own-channel rule and the oEmbed check have no test

**Severity:** medium (read once) · **Where:** `src/catalog.ts:114`

**What the code says:** parseSearch (src/catalog.ts:114), officialChannel (:164), searchVideos (:173) and findVideos (:221) appear in no test (grep). Tests cover only videoIds from a README (test/detect.test.ts:108-112), aboutRepo on hand-written titles (test/code.test.ts:76-85), picks and the other-system rule. The plan records fault 15, 'No Short was ever found' because YouTube changed its page shape, and says of a future change '(not tested)' (docs/plans/2026-11-28-three-projects-two-apps.md:125, :185).

**How it goes wrong:** YouTube changes its results page again. Videos silently disappear from both apps. No test fails because none reads a results page.

**Fix:** Save one real results page and one channel feed as fixtures and test parseSearch against them (videos and Shorts counted). Add a separate, clearly named 'live' check, run on a schedule, that fetches one real results page and fails if zero videos parse.

### 11. Native app tests skip silently when the app is not built, and test whatever binary happens to be there

**Severity:** medium (read once) · **Where:** `test/native-app.test.ts:14`

**What the code says:** `const app = .../native/.build/release/Coolimac; const built = existsSync(app)` (:14-15) and every test has `{ skip: !built && 'the native app is not built' }` (:89 onward). Nothing compares the binary's date with the Swift sources or rebuilds. Separately, scripts/prove-native-clicks.ts:15 builds the .app only `if (!existsSync(app))`. At the time I looked, native/build/Coolimac.app's program was dated 28 Nov 13:21 while native/.build/release/Coolimac and Detect.swift were 14:37 (ls -la): the .app the owner opens was older than the code.

**How it goes wrong:** Swift is edited and the tests are run without rebuilding: all 12 native tests pass against yesterday's program. Or the build folder is cleared: all 12 are skipped and the run still reads as green. Either way 'both apps decide the same, held by tests' (N6) is not being held.

**Fix:** Make `npm test` run `swift build -c release` first (it is incremental), and make a missing binary a failure unless an explicit variable says to skip. Make prove-native-clicks.ts always rebuild, as prove-native.ts does (:16).

### 12. Native tests and native proof scripts use the owner's real app data folder

**Severity:** medium (read once) · **Where:** `native/Sources/Coolimac/Engine.swift:54`

**What the code says:** `trialsRoot` is fixed to `~/Library/Application Support/Coolimac/trials` with no override (Engine.swift:54-57); the catalog file sits beside it (Catalog.swift:32). `--selftest` creates `selftest-<id>` there (App.swift:580-581). When the app's window starts it removes every folder in that place: `let left = contentsOfDirectory(atPath: Engine.trialsRoot.path) ... for name in left { Engine.removeFolder(of: name) }` (Trials.swift:63-64). prove-native.ts and prove-native-clicks.ts start the real app (prove-native-clicks.ts:74) and count folders in that real place (:19-20, :102).

**How it goes wrong:** The owner has Coolimac open with a repository whose files he edited; a proof script starts a second copy, whose start-up deletes the first copy's trial folders. Or the owner opens the app while `npm test` is in a native self-test, and the self-test's folder is deleted under it. The example projects also end up in the owner's real catalog (inferred from the catalog path; not opened).

**Fix:** Read a COOLIMAC_DATA variable in Engine.trialsRoot and set it to a fresh temp folder in every test and proof script, as the web app's scripts already do with COOLIFY_DATA. Have the app refuse to clear leftovers while another copy is running.

### 13. Refusals over HTTPS tunnels are not tested; only plain-HTTP refusals are

**Severity:** medium (read once) · **Where:** `test/seal-escape.test.ts:70`

**What the code says:** All seven refusal cases are `http://` addresses (:72-78; the same list at test/native-app.test.ts:204), which go through the proxy's plain-request path (src/egress.ts:35-52). The tunnel path that every https request and every package download uses is separate code (src/egress.ts:54-68) and is only tested once, for success (`https://example.com/`, seal-escape.test.ts:86; native-app.test.ts:206). `localtest.me` (:77) depends on a real outside name lookup; offline it is refused for a different reason and the test still passes.

**How it goes wrong:** A change to the tunnel handler (for example the host parsing at egress.ts:22) lets `CONNECT 127.0.0.1:443` or `CONNECT 169.254.169.254:443` through. All proxy tests still pass.

**Fix:** Add the same list as `https://` addresses and a raw `CONNECT host:22` and `CONNECT [::1]:443`, for both proxies. Replace localtest.me with an injected lookup, as seal.test.ts already does for publicAddressOf.

### 14. The memory limit is tested only once a program is running; installing and building are not limited and not tested

**Severity:** medium (read once) · **Where:** `src/tryrepo.ts:174`

**What the code says:** Memory is checked only inside `watch()` (src/tryrepo.ts:227-232), which is started when the page first answers (:174). The waiting loop before that (:167-196) never calls memoryMb. The test only covers a program that is already serving (test/tryrepo-native.test.ts:283-294). The 10-minute limit for 'run a command' is tested at 2 seconds for 'Write code' only (test/code.test.ts:31-35); runOnce's own limit has no test.

**How it goes wrong:** A repository's install script, or a build, takes all the Mac's memory. The plan's sentence 'A trial that uses more memory than one trial may is stopped' (2026-11-27 plan, line 51) does not hold for that stage, and no test says so.

**Fix:** Check memory in the waiting loop as well, and add a stand-in repository whose install step allocates past a 64 MB limit; assert the trial ends as stopped with the memory note.

### 15. Scripts are not type-checked, and there is no continuous check of any kind

**Severity:** medium (read once) · **Where:** `tsconfig.json:15`

**What the code says:** `"include": ["server.ts", "src/**/*.ts", "bin/**/*.ts", "test/**/*.ts", "ui/**/*.ts"]` leaves out scripts/. package.json has only `test` and `typecheck`; there is no .github folder (ls) and no git hook other than samples (ls .git/hooks). Six scripts (e2e.ts, seal-check.ts, ui-check.ts, first-run-check.ts, try-check.ts, native-check.ts) belong to the older engine or call functions by older shapes: native-check.ts imports `chooseNativePlan` and `startNode` from src/native.ts (:6); I did not find those names in the parts of src/native.ts I read (lines 1-319 seen in two reads; inferred that they no longer exist).

**How it goes wrong:** A commit breaks a proof script or a test, and nobody learns until the next hand run. The last recorded count ('103 of 103', docs/plans/STATUS.md, last updated 2026-11-27) is from before the tests added on 28 November.

**Fix:** Add scripts/ to tsconfig include and delete or mark the scripts for the switched-off engine. For the continuous check, see recommendations.

### 16. Tests leave things behind and depend on this one Mac

**Severity:** low (read once) · **Where:** `test/tryrepo-native.test.ts:16`

**What the code says:** No test file removes its temp folders (no rmSync anywhere in test/); each run leaves data folders, parity folders (about 55 per run, native-app.test.ts:19) and build output in the temp folder. If a seal test fails, its side effect stays: a launchd job `local.coolimac.sealtest` (seal-escape.test.ts:36), a file `coolify-seal-outside` (:43), `coolimac-outside` (native-app.test.ts:115, :162), which then makes the next run fail at :162 for a stale reason. The Python tests need `uv` or python3, and with uv a Python 3.12 that may be downloaded into a fresh folder each run (src/native.ts:202, 212, 216; inferred). Go and Rust tests skip when the tool is missing (tryrepo-native.test.ts:224, :232). code.test.ts requires at least three languages and `sqlite3` and `python3` on this Mac (:17, :148-149). The LAN check uses en0/en1 only (:245).

**How it goes wrong:** On another Mac, or this one after a tool update, tests fail or skip for reasons unrelated to the product; a skipped Go or Rust test reads as a pass. The temp folder grows with every run.

**Fix:** Remove temp folders in `after`. Clean each escape test's side effect before asserting. Print a one-line summary of what was skipped and why at the end, and have the gate fail if the count of skips changes from the recorded baseline for this Mac.

### 17. What each test file truly asserts, and against what

**Severity:** low (read once) · **Where:** `test`

**What the code says:** seal-escape.test.ts: 14 commands plus Calculator launch must fail under the REAL seal (base profile only, minimal env, not sealedEnv); proxy refuses 7 http addresses; one write-inside and one public https success. tryrepo-native.test.ts: REAL flow and REAL seal, stand-in GitHub, 13 self-written repositories; home folder refused from Node, Python, Go, Rust; page link not followed; Docker turned away; port found; Node/Python kept to loopback (checked against en0 address when there is one); Go wide warning; archive contents; memory limit at 64 MB. native-app.test.ts: REAL Swift binary if present; plan parity, seal text parity, self-tests of Node/Python/Go/Rust/page under the real seal, proxy, 13 language starters, files editor, other-system rule, database check. code.test.ts: REAL seal for every installed language's starter, home refused, 2-second limit; files editor on a hand-inserted trial row; picks rule, aboutRepo, AI judge with a stand-in, other-system rule, IPv6 loopback detection, SQLite database through runOnce. detect.test.ts: pure, folders written by the test, exact command strings. native.test.ts: the seal's TEXT and env only (regex on the profile); nothing is run. tryrepo.test.ts: address parsing only. seal.test.ts: pure functions of the address rules, plus the OLD Linux-machine iptables text and netstat parsing. terminals.test.ts: first-account rule over real HTTP, loopback-visitor rule, OLD container-terminal permissions. doors.test.ts, api.test.ts, domain.test.ts, queue.test.ts: the OLD Coolify part with `fake: true` (test/helpers.ts:14); they say nothing about the current product.

**How it goes wrong:** Read as a whole, 'npm test is green' is taken to mean the product works. About 38 of the tests are for the switched-off engine, and native.test.ts would pass for a profile that has the right words and a mistake macOS rejects.

**Fix:** Split the command: `test:current` (seal, tryrepo, native-app, code, detect) and `test:legacy`. Report them separately in STATUS.md.

### 18. Coverage map: the plans' promises against tests, proof scripts, or nothing

**Severity:** low (read once) · **Where:** `docs/plans/2026-11-28-three-projects-two-apps.md`

**What the code says:** TEST = in npm test; PROOF = hand-run script only; HAND = seen once, no script; NONE. 27 Nov plan: N1 run sealed: TEST (stand-ins). N2 seal table: home read TEST; other disk (/Volumes) NONE (profile text only, native.test.ts:10); write outside TEST; clipboard, launch app, AppleScript, background job, screenshot, keychain, settings TEST but without unsealed controls; list programs TEST; signal TEST but cannot fail; temp files TEST; direct internet TEST (offline passes anyway); other program on this Mac TEST only if one of 4 ports is open; proxy public allowed TEST (skipped offline); proxy private refused TEST for http, NONE for https tunnels; write inside TEST. Loopback hook TEST (cooperative programs). Memory limit TEST after start, NONE during install. N3 detection TEST. N4 web page PROOF (prove-web.ts). N5 native window PROOF (prove-native*.ts). N6 parity TEST when binary present. N7 real repositories PROOF without assertions. Keep a copy: web TEST, native NONE. Stop-all on close NONE. 28 Nov plan: J1 tab lane NONE (detection only). J2 shared store NONE. J3 gittube.json TEST (detection only; never run). J4 choosing TEST; 'Run on the Mac instead' PROOF. J5 online PROOF. J6 real repositories PROOF/HAND. J7 catalog NONE direct (remember/forget/Try again untested); PROOF. J8 videos: README ids and aboutRepo TEST; search, oEmbed NONE. J11 player PROOF. J13 files editor TEST (functions, both apps). J14 start with a command PROOF only. J15 Shorts, channel feed, notes NONE; PROOF. J16 Monaco PROOF. J17 picks TEST; page PROOF. J18 other-system rule TEST, both apps. J19 AI judge TEST with stand-in; switches HAND. J20 SQLite TEST, both apps. J12 write code TEST, both apps. J9 sleep/wake PROOF at 18 seconds. J10 one command: TEST only through the database test; its time limit NONE in web, HAND in native. Cross-site protection of /ui/ HAND.

**How it goes wrong:** The rows marked PROOF, HAND or NONE can break without any automatic signal.

**Fix:** Work down the list in the recommendations order.

## What to do, in order

1. Close the escape first, with its test: move seal.sb, output.log and hooks out of the folder the sealed program can write, in both apps, and add a hostile stand-in repository that swaps each for a link to a canary file; assert the canary is untouched.
2. Make every 'refused' test prove itself: run the command unsealed first and require success, then sealed and require failure. Replace `kill -0 1` and the fixed port list with a helper process and a listener the test starts.
3. Add hostile stand-ins alongside the polite ones: a program that starts a detached child, one that unsets NODE_OPTIONS and listens on every address, one that eats memory during install, one that writes into the shared package store and the shared Python store. Assert Stop, Remove, the warning and the limit each hold.
4. Add automated tests for what is only proven by hand: online (routing by Host, restart, restart cap, address clash, boot restart, take offline), sleep and wake at a short setting, the tab server on two committed fixtures, every /ui/ trial route over HTTP with and without the header and with a second team, 'start with a command', runOnce's time limit, catalog remember/forget, native 'Keep a copy'.
5. Stop tests touching the outside world: answer YouTube from saved fixtures inside the test's fetch stand-in, fail on any unexpected outside address, and replace localtest.me with an injected lookup. Keep exactly one clearly named live check for example.com through the proxy.
6. Give the native app a data-folder variable and set it to a temp folder in every test and script, so nothing touches ~/Library/Application Support/Coolimac.
7. Build before testing: `npm test` should run the Swift build first and fail, not skip, when the binary is missing; prove-native-clicks.ts should always rebuild.
8. A minimal continuous check for a Mac-only project (GitHub's hosted runners cannot stand in for this Mac's tools and sandbox behaviour, and a cloud runner would execute repositories somewhere else): one script, for example scripts/gate.ts, that runs typecheck (with scripts/ included), swift build, then the current tests, and writes the date, commit, pass, fail and skip counts to a file under docs/. Run it from a git pre-push hook, and nightly from a launchd job on this Mac; fail when the skip count differs from the recorded baseline. If a remote check is wanted later, a self-hosted runner on this Mac running the same script. Keep the proof scripts out of the pre-push gate (they need WebKit, the screen and the network) and run prove-web.ts nightly.
9. Create the regression set of real repositories as data: test/real-repos.json with, per entry, address, commit, expected lane, expected final state, a string its page or output must contain, and the reason if it is expected to be turned away or fail. Start from the 34 already tried: at least two per lane and stack (tab: Solar-System-3D, ProjectForecaster; Node sealed: shadcn-admin, uptime-kuma, excalidraw; Python: demo-uber-nyc-pickups, yt-dlp, changedetection.io; Go: podinfo, lazygit, glance with its command, frp and new-api for the embedded web part; Rust: one web, one tool), the three turned away for a plain reason (eframe_template, three.ws, vaultwarden), cc-switch for Tauri, and Doodle3D-Transform as a known failure. Add a Vue and a Svelte project, since the plan says none was tried in the tab.
10. Download by commit, not by branch, for the regression set, so a run next month tests the same files; record a second, 'latest' run separately so upstream changes show as upstream changes.
11. Make prove-real.ts read that file, assert against it, exit non-zero on any mismatch, and write its printed output and pictures into a dated folder (docs/proof/2026-11-28/...) so no run overwrites another's evidence. Run it weekly, by the owner's choice, since it executes other people's code.
12. Split `npm test` into current and legacy, remove or clearly mark the six scripts for the switched-off engine, clean temp folders in `after`, and update docs/plans/STATUS.md with the real counts from the gate's output file each time.

## Not checked

- I ran nothing: no test, script, build, app or server. Pass and fail counts today are unknown to me; the '103 of 103' figure is from the plan, not from me.
- The three findings marked 'inferred, not run' (link swap on output.log and seal.sb, leaving the process group, memory during install) follow from the quoted code but were not tried. In particular I did not check whether macOS's sandbox refuses creating a symbolic link inside the allowed folder under this profile.
- Whether `kill -0 1`, `osascript`, `screencapture`, `defaults read` and `pbpaste` succeed unsealed on this Mac (they depend on this Mac's permissions); I reasoned from how macOS normally behaves.
- Whether `uv` downloads Python 3.12 on each test run on this Mac, or finds one already installed.
- test/api.test.ts, test/domain.test.ts and test/queue.test.ts were outlined by their test names and imports, not read line by line; they cover the switched-off Coolify part.
- scripts/e2e.ts was read only for its first 60 lines; it belongs to the switched-off engine.
- native/Sources/Coolimac/Proof.swift (what the app's own --prove run checks) was not read.
- src/tab/server.ts was not read; I only established that no test imports it.
- src/web.ts was read only where grep pointed (routes at lines 230-256 and 396-408); I did not confirm the header check itself, only that no test exercises it.
- Whether `chooseNativePlan` and `startNode` still exist somewhere in src/ (native-check.ts imports them); I did not grep the whole tree for them.
- The contents of docs/proof pictures were not opened.
- The Swift side of the link-swap finding: I saw the log opened by path at each start (Engine.swift:386) but did not read how seal.sb is written there.
