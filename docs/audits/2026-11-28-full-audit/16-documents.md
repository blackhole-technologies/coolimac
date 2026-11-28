# Audit of 28 November 2026 — Documents versus reality (docs/, CLAUDE.md, package.json, .mcp.json, git history)

Read by one background reader, from the code and files, with nothing run unless it says so. A finding marked "held" was read again by a second reader who tried to knock it down; "lowered" and "not upheld" are that reader's verdicts. Findings without a mark were read once.

**Grade as it stood:** C- : the per-plan record is candid about what was and was not seen, but every entry-point document (docs/STATUS.md, CLAUDE.md, specs and audits STATUS) states things that are false today, so a non-programmer owner cannot learn the true state from them.

## What this area is

The project keeps its written record in docs/: one STATUS.md at the top, and one in each of plans, audits and specs, beside dated files. A new session is told by CLAUDE.md to read docs/STATUS.md first. I read every one of these files, CLAUDE.md, package.json, .mcp.json and the port registry, then compared them with the code (grep and reading), with git log, git status and git diff. I ran nothing.

What I found: the detailed plan files are honest in an unusual and valuable way. They say, row by row, what was looked at and what was not ("the switch was not pressed", "why was not captured"). The problem is the layer above them. The four files a newcomer or the owner reads first are wrong today. docs/STATUS.md was last changed on 27 November at 23:33; 37 commits have landed since, and it still says no real repository has been run and that the owner is awaited to try one, while the 28 November plan records thirty-four. CLAUDE.md has not changed since the first commit on 22 November: it still says the goal is a macOS copy of Coolify, TypeScript only, no port. The audit marked "current" says work on this project is stopped and that it is not a native Mac app.

The history shows five changes of direction in seven days: a generated Coolify clone on Docker (22 Nov); the same clone inside an Apple Linux machine (26 Nov); a verdict that this did not help and work should stop (27 Nov, 20:41, revised 26 minutes later); a new product 86 minutes after that, running repositories directly on the Mac with a Swift app (27 Nov, 22:33); and on 28 November the features of two other projects folded in, with "Put it online" changing meaning within 13 hours. Each earlier direction left code and documents behind that still read as live.

"Done" is used loosely: several rows say "done, both apps" and in the same cell say the button was never pressed or the code is not committed.

At 14:41 on 28 November, 21 files were changed and 3 new files were uncommitted; another session was still editing.

## Done well

- The plan files record what was not checked next to what was, in plain words, row by row (for example docs/plans/2026-11-28-three-projects-two-apps.md:24 'The switches themselves were not pressed', :77-80 'why was not captured', :93 'The record of this batch is less clean than the others'). Keep this habit.
- Faults found are numbered and tied to the repository that exposed them (same file, lines 110-137, 27 faults), including two the session caused itself (faults 10 and 26).
- Departures from CLAUDE.md and the frozen spec are written down rather than hidden: docs/plans/2026-11-27-no-machine-web-and-native.md:123-126 (Swift app, run-time hook files, R-33) and docs/plans/2026-11-26-sealed-engine-steps.md:167-169.
- Example projects are kept apart from real repositories in the record, with the owner's remark that they 'do not count as complete' (no-machine plan line 104).
- Superseded audits are kept with a note of which parts still hold (docs/audits/STATUS.md:12-13) instead of being rewritten or deleted.
- Commit messages are plain sentences a non-programmer can read, and the branch is pushed: git status -sb shows sealed-engine level with origin/sealed-engine at 446f42e (as recorded locally; I did not fetch).
- Spot-checked claims that are true in code: server binds 127.0.0.1 by default (server.ts:15); state-changing /ui requests need a header (src/web.ts:429); sleep default 20 minutes (src/tryrepo.ts:300-303, Engine.swift:332-335); memory limit setting exists (src/native.ts:292-294); machine is off unless COOLIFY_ENGINE=machine (src/machine.ts:24-25); the launcher reads the port from the registry (bin/coolify.ts:15-26).

## Findings

### 1. docs/STATUS.md, the file every session is told to read first, is false today

**Severity:** high (held, lowered to medium) · **Where:** `docs/STATUS.md:3`

**What the code says:** docs/STATUS.md:3 'Last updated: 2026-11-27'; :4 'No real GitHub repository has been run yet' and '`npm test` 103 of 103'; :5 'Awaiting owner: to try a real repository in both apps'; :11 lists three plans and calls the no-machine plan '(current)'; :12 says proof/ holds pictures 'made with the example projects, not real repositories'. Against: docs/plans/2026-11-28-three-projects-two-apps.md:106 'thirty-four repositories from the owner's list have been tried'; docs/proof/ holds 21 files named real-*.png; git log -- docs/STATUS.md shows its last change is 6715734 (27 Nov 23:33), with 37 commits after it. CLAUDE.md says 'update both before you finish'.

**How it goes wrong:** The owner or a new session opens STATUS.md, reads that nothing real has been run and that the owner's test is awaited, and either repeats work or decides on a wrong picture. The same file omits Put it online, videos, catalog, files editor, write code and the database.

**Fix:** Rewrite docs/STATUS.md now from the 28 November plan. Longer term: no commit that changes src/, ui/ or native/ without the top STATUS.md date moving; a one-line check in the test run that fails when STATUS.md is older than the newest plan file.

**Second reader:** The finding holds in substance; two details are slightly off and the severity is overstated.

What I read (read-only: cat, ls, git log, git status, git diff --stat):

Confirmed
- /Users/alchemy/Projects/coolify-macos/docs/STATUS.md:3 says "Last updated: 2026-11-27".
- :4 says "`npm test` 103 of 103. No real GitHub repository has been run yet."
- :5 says "Awaiting owner: to try a real repository in both apps."
- :12 (the finding says :11) lists three plans and calls the no-machine plan "(current)". docs/plans/ now holds four plan files, including 2026-11-28-three-projects-two-apps.md, which STATUS.md does not mention.
- :13 (the finding says :12) says proof/ holds pictures "made with the example projects, not real repositories". docs/proof/ holds 42 files, 21 named real-* (19 of them tracked in git, 2 untracked).
- /Users/alchemy/Projects/coolify-macos/docs/plans/2026-11-28-three-projects-two-apps.md:106 says "thirty-four repositories from the owner's list have been tried".
- The last commit touching docs/STATUS.md is 6715734 (2026-11-27 23:33:25 +1100). The file has no uncommitted change, so the other session has not updated it either.
- STATUS.md has no mention of Put it online, videos, the catalog, the files editor or write code. Its only "databases" mention is the old Coolify screens.
- The project CLAUDE.md does say to read docs/STATUS.md first and "update both before you finish".

Corrections to the finding
- 35 commits follow 6715734, not 37.
- The two line numbers above are off by one.

Additional fact, cuts both ways
- /Users/alchemy/Projects/coolify-macos/docs/plans/STATUS.md was updated on 2026-11-28 09:24 (4dc6c48). Its index row at :14 lists the 28 November plan as "current · J1-J19 done", so a session that follows the link from the top file can find the truth one step down.
- That same file contradicts itself: its header at :3-5 still says "Last updated: 2026-11-27", "Three plans", "No real GitHub repository has been run yet" and "Awaiting owner".
- Row :14 says "five real repositories run" while the plan it points to says thirty-four tried.

Severity
Medium, not high. This is a stale document, not a code defect: nothing at run time reads it, no data is at risk, and it does not block serving other people. The cost is real, because the owner cannot check code and every session is told to read this file first, so the stated risk of a wrong picture or repeated work is plausible (inferred, not observed). But the correct state is recoverable from the plans index and the 28 November plan.

Not checked: whether `npm test` still reports 103 of 103 (tests were not run, per the read-only rule), and whether any session actually acted on the stale text.

### 2. CLAUDE.md describes a different product and has never been updated

**Severity:** high (not upheld as stated; second reader: medium) · **Where:** `CLAUDE.md:5`

**What the code says:** git log -- CLAUDE.md shows one commit only, 00eddf8 (22 Nov 16:56). CLAUDE.md: 'Goal: Build a macOS version of Coolify'; 'Port: none'; 'TypeScript only. No JavaScript source, ever'; 'The spec in docs/specs/ is built from it and is frozen'; 'Ask REA before guessing how the original behaves'. Against: registry.tsv:685 '8389 coolify-macos 2026-11-22 auto-assigned'; 11 Swift files tracked under native/; src/native.ts:189-191 and Engine.swift:262-264 write sitecustomize.py and loopback.mjs into trial folders at run time; the Coolify part is off unless COOLIFY_ENGINE=machine (src/machine.ts:25). The words Coolimac, seal, Swift, native and build-native do not appear in CLAUDE.md.

**How it goes wrong:** Every session loads CLAUDE.md as overriding instructions. It is told to build a Coolify clone, to consult a reverse-engineering session on Coolify (.mcp.json still points at inv-20261122-055641-mhu1), and that Swift is forbidden, while a third of the product is Swift. The departures are recorded only in a plan file a session may not open.

**Fix:** Replace the Goal, Stack, Port and language lines with what is true: Coolimac, web app plus Swift app, port 8389, TypeScript for the web app and Swift for the Mac app, run-time hook files allowed. Say the Coolify spec is historical. Remove or mark the REA line.

**Second reader:** Overstated: the quoted facts are right, but the scenario is partly wrong and the severity is medium, not high.

**Confirmed by reading:**
- `git log -- CLAUDE.md` shows one commit, 00eddf8 (2026-11-22 16:56), and `git status` shows no uncommitted change to it.
- /Users/alchemy/Projects/coolify-macos/CLAUDE.md:5 says "Build a macOS version of Coolify"; :7 "Port: none"; :8 calls the spec frozen; :9 says to ask REA about the original; :11 "TypeScript only. No JavaScript source, ever".
- A case-insensitive grep of CLAUDE.md for coolimac, seal, swift and native returns 0 matches.
- ~/.claude/skills/port-manager/registry.tsv:685 reads "8389 coolify-macos 2026-11-22 auto-assigned".
- `git ls-files native` lists 11 tracked .swift files.
- /Users/alchemy/Projects/coolify-macos/src/native.ts:186-192 and native/Sources/Coolimac/Engine.swift:258-265 write `loopback.mjs` and `sitecustomize.py` into a trial's hooks folder.
- /Users/alchemy/Projects/coolify-macos/src/machine.ts:25 turns the Linux machine on only when `COOLIFY_ENGINE=machine`.
- .mcp.json still names inv-20261122-055641-mhu1.

**Where the finding is wrong or overstated:**
1. "The departures are recorded only in a plan file a session may not open" is false. CLAUDE.md:10 tells every session to read docs/STATUS.md first. /Users/alchemy/Projects/coolify-macos/docs/STATUS.md:4 states the real product: Coolimac, sealed by macOS, no Linux machine, web app on port 8389, the native Swift app built by `scripts/build-native.ts`, and the Coolify screens off unless `COOLIFY_ENGINE=machine`. The auto-loaded project memory index also carries "Mac only" and "Coolimac is the server".
2. "Port: none" is stale wording, not a wrong instruction. The same line points to registry.tsv and says to use exactly it, and the registry gives 8389.
3. "Swift is forbidden" is an inference. The line bans JavaScript source by name; "TypeScript only" does conflict with the Swift app, but nothing names Swift.
4. "A third of the product is Swift" is high. `wc -l` on tracked files gives 2,938 Swift lines out of 13,002 non-test .ts and .swift lines, about 23%.
5. The `.mjs` and `.py` hooks are strings inside TypeScript and Swift source, written at run time, so they are a weak breach of "no JavaScript source". Not cited by the finding: tracked `examples/vite-site/src/main.js` and `vite.config.js` are fixture JavaScript.

**Severity:** this is a documentation defect with no runtime effect, and it does not block serving other people. The real risk is that a session takes the stale Goal, REA and TypeScript-only lines as overriding instructions and steers work back toward the Coolify clone or away from Swift. The STATUS.md pointer partly offsets that. Medium.

Not checked: the contents of the plan file the finding alludes to, and whether the REA investigation is still live.

### 3. The audit marked 'current' says work is stopped and the decisive question it set was never answered

**Severity:** high (not upheld as stated; second reader: medium) · **Where:** `docs/audits/2026-11-27-gittube-fit-settled.md:70`

**What the code says:** docs/audits/STATUS.md:11 marks it 'current'; :5 'Awaiting owner: nothing here'. The audit: :13 'not a native Mac app (no application, no installer)'; :69 'Nothing from this project runs on the Mac'; :70 'Work on this project is stopped'; :75 'can strangers' runs be isolated on a real Linux server with this design? Research it, with sources read that day, before building anything'; :77 owner 'does not want this project's sessions working' in GitTube. Committed f8fd816 at 21:07 on 27 Nov; e3ffdb0 at 22:33 the same evening starts the no-machine product and the Swift app. No file under docs/ records that research. The no-machine plan :120 notes sandbox-exec 'is marked deprecated by Apple (... not read on Apple's own page)'.

**How it goes wrong:** The owner's plan is to serve other people later. The one document that judged that question says the answer is unknown and must be researched first; 43 commits were then built on a Mac-only mechanism (sandbox-exec) without that research and without the audit being marked stale. Anyone reading the audits folder concludes the project is closed.

**Fix:** Mark the settled audit stale in docs/audits/STATUS.md with one line saying what replaced it. Write a new dated audit that answers, with sources read that day, whether the seal approach can serve strangers and what Apple says about sandbox-exec.

**Second reader:** Overstated: the quoted facts are real, but the scenario and the severity do not follow from them. Checked by reading the files and git log only; nothing was run.

**Confirmed as quoted**
- /Users/alchemy/Projects/coolify-macos/docs/audits/STATUS.md:11 marks the settled audit "current"; :5 says "Awaiting owner: nothing here"; :3 was last updated 2026-11-27.
- /Users/alchemy/Projects/coolify-macos/docs/audits/2026-11-27-gittube-fit-settled.md:13 says "not a native Mac app (no application, no installer)"; :69 "Nothing from this project runs on the Mac"; :70 "Work on this project is stopped"; :75 sets the research question; :77 is as quoted.
- git log: f8fd816 is 27 Nov 21:07 and e3ffdb0 is 27 Nov 22:33. The last commit touching docs/audits is f8fd816, and there are no uncommitted changes there.
- No file under docs/ records the research. A grep of docs/plans and the STATUS files for "strangers", "real Linux server" and "other people" found nothing; docs/designs and docs/archive are empty.
- /Users/alchemy/Projects/coolify-macos/docs/plans/2026-11-27-no-machine-web-and-native.md:120 has the sandbox-exec deprecation note as quoted.
- So lines 13, 69 and 70 of a document marked "current" are now false: a native app exists, the project runs on the Mac, and work resumed.

**Where the finding goes too far**
1. The commit count is 42, not 43 (`git rev-list --count f8fd816..HEAD`).
2. The research question was about a different design. Audit :17 and :75 ask whether "this engine" (every app a container on one shared Docker engine, driven over SSH) can isolate strangers on a real Linux server. The 42 commits did not build on that engine; they replaced it with a no-machine design, and the Docker path is off unless COOLIFY_ENGINE=machine. "Built without that research" misapplies the audit's precondition.
3. The restart is recorded as the owner's instruction. The no-machine plan :4 quotes his goals of 27 November ("get this project working as stated. web app AND native app in swift"). /Users/alchemy/Projects/coolify-macos/docs/plans/2026-11-28-three-projects-two-apps.md:4 and J5 quote his 28 November statement that Coolimac is the server on this Mac. Later owner words override the audit's "stopped"; the defect is that the audit was not marked superseded.
4. "Anyone reading the audits folder concludes the project is closed" holds only for that folder read alone. /Users/alchemy/Projects/coolify-macos/docs/STATUS.md:4-5, which the project's CLAUDE.md says to read first, describes the running no-machine product. docs/plans/STATUS.md:13-14 marks the 28 November plan current.

**Severity**
- This is a documentation contradiction, not a code defect. It cannot affect the Mac or data, and it does not block anything by itself.
- The real residue is medium: the audits index calls "current" a document whose status lines are false and whose "do not build before researching" instruction was overtaken without a note.
- No document under docs/ assesses whether the sandbox-exec design can serve other people. That is a genuine gap for the owner's later plan, but it is a missing piece of research, not the broken thing the finding describes.

**Related staleness seen**
- docs/STATUS.md:3-5 (dated 2026-11-27) still says "No real GitHub repository has been run yet", while the 28 November plan's J6 says five ran in both apps.
- docs/plans/STATUS.md:4-5 repeats the same stale sentence while its own index row :14 says "five real repositories run".

### 4. Items recorded as 'done, both apps' that the same row says were not seen working or not committed

**Severity:** high (not upheld as stated; second reader: medium) · **Where:** `docs/plans/2026-11-28-three-projects-two-apps.md:25`

**What the code says:** Line 25 (J20): 'done, both apps. **Not committed**'; line 171: 'The window's Database menu was not pressed'. Line 24 (J19): 'done, both apps ... The switches themselves were not pressed'. Line 11 (J3): 'done, both apps; checked by tests only, no real repository with that file was run'. Line 169 (J5, Mac app): 'That path was not run after this change'; line 172 'its button was not pressed in that run'. Line 145: 'The [Videos] menu was not opened'; line 165: 'No Play button was pressed in that window'; line 152: 'Other languages were not run in the Mac app'. docs/plans/STATUS.md:14 summarises all of this as 'J1–J19 done'. git diff HEAD confirms the J20 code (setDatabase in src/tryrepo.ts, route in src/web.ts) exists only in the working tree.

**How it goes wrong:** CLAUDE.md says 'a thing is done when it has been run the way the owner will run it and seen to work'. The owner reads 'done, both apps' twenty times in a table and takes the Mac app's buttons as working; several have only been exercised through command-line flags or tests, never through the window.

**Fix:** Use three words in the Status column and nothing else: 'seen working' (run the owner's way, in that app), 'built, not seen', 'not built', one per app. Do not write 'done' for uncommitted work.

**Second reader:** The quoted evidence is accurate, but the severity is overstated: medium, not high. Checked by reading /Users/alchemy/Projects/coolify-macos/docs/plans/2026-11-28-three-projects-two-apps.md and /Users/alchemy/Projects/coolify-macos/docs/plans/STATUS.md, and by running git status, git diff HEAD and git grep (read-only). Nothing was run or tested.

Confirmed as quoted:
- Line 25 (J20): "done, both apps. **Not committed**".
- Line 171: "The window's Database menu was not pressed".
- Line 24 (J19): "done, both apps ... The switches themselves were not pressed".
- Line 11 (J3): "done, both apps; checked by tests only, no real repository with that file was run".
- Line 169: "That path was not run after this change".
- Line 172: "its button was not pressed in that run".
- Line 145: "The menu was not opened".
- Line 165: "No Play button was pressed in that window".
- Line 152: "Other languages were not run in the Mac app".
- docs/plans/STATUS.md:14 reads "current · J1–J19 done, deployment to a real server not run".
- J20 exists only in the working tree: setDatabase in src/tryrepo.ts and the /trials/<id>/database route in src/web.ts appear only as added lines in git diff HEAD, and git grep for setDatabase at HEAD under src, native and ui returned nothing. The diff covers 21 modified files (189 insertions), all uncommitted.

Why it is not high:
- Every gap is written down by the document itself, in the same row or in the per-feature table. Nothing is hidden; the fault is the word "done" sitting beside a stated caveat, against the CLAUDE.md rule "done means run the way the owner will run it".
- J5 is not labelled "done, both apps". Line 13 says "done in the web app; the Mac app hands the repository to the web app".
- Line 169's "not run after this change" is partly superseded by line 172: the hand-over path was run end to end by scripts/prove-online.ts --handover. Only the Mac app's button press was not exercised.
- The web-app side of most of these items is recorded as pressed in a real page (line 171 for the database, line 165 for the videos page).
- "Twenty times" is wrong: the table has 20 rows and 18 of them say "done, both apps".
- STATUS.md:14 is stale rather than false about J20: it stops at J19 and does not mention J20 or that it is uncommitted. It does flatten the J3 and J19 caveats into "done".

What remains real (medium):
- Mac-app window controls recorded under "done, both apps" but never pressed in the window: the Database menu (J20), the Claude judge toggle (J19), Play in the Videos window (J17), the Videos menu for lazygit (J8), and the "Put it online…" button (J5).
- J3 was checked by tests only.
- All of J20 is uncommitted, so one loss of the working tree loses it.
- A non-developer owner skimming the Status column would take these as seen working in the window.

No security or data-loss consequence follows from the labelling itself, and it does not block serving other people.

### 5. The 28 November plan contradicts itself in at least nine places

**Severity:** medium (read once) · **Where:** `docs/plans/2026-11-28-three-projects-two-apps.md:35`

**What the code says:** Line 35 'Put it online ... creates the application from the repository's address on a chosen remote server (the existing /applications/public)' against line 13 'Coolimac is the server ... kept running on this Mac' and line 179 'the page no longer leads there'. Line 14 'five ran in both apps; a sixth' and line 182 'Five repositories is a small sample' against line 106 'thirty-four ... have been tried'. Line 183 'Its pens' databases are not in either app' against line 25 (J20). Line 184 'An AI judge ... was not added without his say' against line 24 (J19 done). Line 18 (J13) 'in a text box' against line 21 (J16 Monaco). Line 64 frp 'Not fixed' against line 87 'builds'. Line 130 'Neither of the two repositories runs yet' against line 86 'new-api runs'. Line 181 'pressed once ... form after signing in was not seen' against lines 169-172. Items are listed out of order (J8, J11, J13 ... J20, J12, J9, J10). Same staleness in code: native/Sources/Coolimac/Trials.swift:208-209 comment still says putting online is 'on a server of the person's own'.

**How it goes wrong:** The file is appended to through the day and earlier paragraphs are not corrected, so which sentence is true depends on knowing the order they were written. A non-programmer cannot tell.

**Fix:** Correct or strike the superseded sentences now. Pattern: when a later entry overturns an earlier one, edit the earlier one in place ('changed 13:48: now on this Mac') rather than adding a new paragraph.

### 6. The repository tally overstates what was seen running, and 25 of the 34 were tried in the Mac app only

**Severity:** medium (read once) · **Where:** `docs/plans/2026-11-28-three-projects-two-apps.md:91`

**What the code says:** Line 91 'twenty run or are ready to type to'. Counted in that twenty: line 70 three whose 'pages were not looked at'; line 89 OpenBot 'reads Running. Its own output shows connection errors ... its page was not looked at'; line 87 frp 'stops when started bare'; line 88 smolcoder 'start command only compiles and watches'; line 55 yt-dlp 'No command was typed to it'. Lines 58, 66 and 93 say 'Mac app only' for 3 + 12 + 10 repositories. Line 106: of the last ten 'one runs, two are turned away plainly, and seven fail or are unknown'. docs/plans/STATUS.md:14 still says 'five real repositories run'.

**How it goes wrong:** The headline number the owner will repeat is 'thirty-four tried, most run'. By the plan's own rows, the number whose page or answer a person actually looked at is much smaller, the web app has seen about nine of them, and the most recent batch ran one in ten.

**Fix:** Keep one table with one row per repository and four columns: web app seen, Mac app seen, how it was seen (picture, page text, state word only), date. Derive the totals from it and report 'seen showing its page' separately from 'state word read Running'.

### 7. Five changes of direction in seven days; earlier directions left live-looking code and documents behind

**Severity:** medium (read once) · **Where:** `docs/plans/STATUS.md:4`

**What the code says:** From git log (54 commits). 22 Nov 16:56-18:59: six 'reapp' commits generate a Coolify clone on Docker Desktop, about 7,200 lines in 20ff578; spec frozen, 34 requirements 'done'. 26 Nov 20:23-22:10: four commits (about 1,780 lines added) move the engine into an Apple Linux machine with a relay (steps A-E). 27 Nov 20:41 (d570982): audit says this 'did not move GitTube forward' and work is stopped; 21:07 (f8fd816): the verdict is rewritten 26 minutes later because 'the picture every earlier verdict used was wrong'. 27 Nov 22:33 (e3ffdb0), 86 minutes later: Linux machine switched off by default, repositories run directly on the Mac, Swift app added; seven commits to 23:33, about 4,350 lines. 28 Nov 00:06-13:48: 37 commits fold in two other projects' features (browser-tab lane, catalog, videos, Shorts, editor, write code); 'Put it online' meant a remote server at 00:57 (8c2ad19) and this Mac at 13:48 (446f42e); pnpm handling was changed three times in 39 minutes (ffb729a, cd33db3, c38cbca; fault 26 in the plan). Ten features were committed between 02:07 and 03:41.

**How it goes wrong:** Cost of each change, as the documents themselves state it: the 26 Nov work is now off unless a setting is given and the audit values step B at 'None'; the 22 Nov Coolify screens are off by default and nothing records their end-to-end checks being run again since 26 Nov (inferred from the absence of any such record); package.json is still named coolify-macos with the description 'behaving like Coolify', the branch is still called sealed-engine, and main has not moved since 22 Nov. A reader cannot tell which third of src/ is the product.

**Fix:** Write one short dated file, 'what this project is today', and have every other document point to it. Decide whether the Coolify and Linux-machine code stays; if it stays, list it in STATUS.md as 'off, not checked since 26 Nov'. Rename the branch or merge to main so the branch name stops describing an abandoned step.

### 8. specs/STATUS.md says all 34 requirements are done and awaits a port that was assigned on 22 November

**Severity:** medium (read once) · **Where:** `docs/specs/STATUS.md:5`

**What the code says:** docs/specs/STATUS.md:3 'Last updated: 2026-11-26'; :4 'All 34 requirements are built, and each was checked'; :5 'Awaiting owner: a port for coolify-macos in the port registry'; :16 'npm test (35 unit/HTTP tests)'. registry.tsv:685 has 8389 for coolify-macos dated 2026-11-22. The spec itself (:264) says the registry 'does not exist' and 'The build must not hard-code a port'; native/Sources/Coolimac/Trials.swift:212 has 'let webApp = 8389'. The spec (:3) says 'revise by a new dated copy; archive this one'; no new copy exists and docs/archive/ is empty, although the product described (:7, a platform over Docker and SSH) is off by default.

**How it goes wrong:** The specs folder tells the owner the product is fully built to its contract. The contract is for a product he has moved away from, and no spec exists for the product he now has (the seal, the tab lane, online on this Mac).

**Fix:** Mark the 22 Nov spec 'historical: describes the Coolify part, off by default' in specs/STATUS.md and remove the port line. Smallest useful replacement: a one-page spec of what Coolimac must refuse and must do, drawn from the no-machine plan's table. Read the port in the Swift app from the same registry or a shared setting.

### 9. The reversal on running strangers' repositories is not recorded

**Severity:** medium (read once) · **Where:** `docs/plans/STATUS.md:5`

**What the code says:** docs/plans/STATUS.md:5 (still present) 'the session is not allowed to run third-party repositories by itself'; no-machine plan :14 'the session was refused a fourth time' and :116 'refused by the session's own safety layer'. The 28 November plan, about two hours later (first real-repository commit c4fc0c9 at 00:06), records real repositories run by the session; its only explanation is line 39 'All five are in the owner's port registry as repositories GitTube already runs'. That reason is not given for the later twenty-nine ('from the owner's list', line 66).

**How it goes wrong:** Running unknown code on the owner's Mac is the single riskiest thing this project does. The record shows a firm 'not allowed' and then thirty-four runs, with no line saying who allowed it, on what terms, or which list. A later session has no rule to follow.

**Fix:** Add two lines to the plan and to CLAUDE.md: the owner's words permitting it, with the date, and the rule (which list, sealed only, removed afterwards).

### 10. Uncommitted work: 21 changed and 3 new files, with a finished feature among them and pictures left since the night before

**Severity:** medium (read once) · **Where:** `docs/plans/2026-11-28-three-projects-two-apps.md:25`

**What the code says:** git status at 14:41 on 28 Nov: 21 modified, 3 untracked; git diff --stat: 189 insertions, 19 deletions. Last commit 446f42e at 13:48. File times: code edits from 14:10 to 14:37 (another session is still working). Older leftovers: docs/proof/web-stopped-here.png untracked since 27 Nov 23:16; real-stefanprodan-podinfo.png changed 02:21, real-N3rson-Solar-System-3D.png 03:35, real-write-code.png 03:36, real-louislam-uptime-kuma.png (untracked) 03:44, real-videos-page.png 09:11. The working tree also carries a new PHP and Rails turn-away rule in src/detect.ts and Detect.swift that no document mentions. Commit 66089a7 is titled 'left out of the last commit by mistake'. Larger gaps: nothing committed between 22 Nov 18:59 and 26 Nov 20:23, nor between 26 Nov 22:10 and 27 Nov 20:41.

**How it goes wrong:** Proof pictures in the folder differ from the committed ones the plan cites, so 'picture looked at' may refer to an image that is not the one in history. The database feature and the Mac-app hand-over check exist on one disk only. I could not tell from history whether the four-day gap held uncommitted work.

**Fix:** Commit when a row in the plan changes state, proof pictures included, in the same commit as the code and the plan line. Answer the owner's question recorded at line 25 (should commits and pushes be happening) in CLAUDE.md as a rule.

### 11. The no-machine plan still states behaviour the next day's work changed

**Severity:** low (read once) · **Where:** `docs/plans/2026-11-27-no-machine-web-and-native.md:83`

**What the code says:** Line 83 'Everything stopped when the app closes | yes | yes, and its folders are deleted' against the 28 Nov plan line 13 'started when Coolimac starts, started again if it stops, never put to sleep'. Line 16 N8 'not started' against J1 (tab lane, a different method). Line 119 'a project that needs a database ... will fail' against J20. Line 22 '103 tests'. docs/plans/STATUS.md:13 marks it 'superseded in part' without saying which part. The native half is still true: Trials.swift:428-434 stops everything and removes folders.

**How it goes wrong:** The seal table in this file is the only plain statement of what a repository cannot do; a reader who finds the stale rows beside it has reason to doubt the table too.

**Fix:** Move the seal table and its one limit into the current plan or a spec, and mark the rest of this file closed.

### 12. Small mismatches in package.json, the build plan and the index files

**Severity:** low (read once) · **Where:** `package.json:2`

**What the code says:** package.json:2 name 'coolify-macos', :6 'A self-hosted PaaS for macOS ... behaving like Coolify', :12 script 'coolify'; :8 engines '>=24.15' while the build plan (:7) says 'Node.js 26'. Build plan :15 lists five dependencies; package.json has esbuild, es-module-lexer and monaco-editor as well. docs/STATUS.md:20 'designs/ | empty: the architecture choices live in the build plan' (the build plan describes the Docker product). The no-machine plan :104 says 'eight projects in examples/'; ls examples shows nine folders. Test count: a grep for top-level test( calls in test/*.test.ts gives 104, the documents say 103 (I did not run the tests, so this is a count of text, not a result). reapp-verify.json still starts 'node server.ts' at port 8389.

**How it goes wrong:** Each is minor alone; together they are why no single file can be trusted without checking the code.

**Fix:** Fix the name and description in package.json when CLAUDE.md is rewritten; stop writing test counts into STATUS files by hand (say 'all pass, run on <date>').

### 13. The document system: what works, and why the owner cannot find the true state

**Severity:** medium (read once) · **Where:** `docs/STATUS.md:1`

**What the code says:** What works: dated files are never silently rewritten in their conclusions (audits keep old verdicts and say which were replaced, docs/audits/STATUS.md:12-13); each folder has an index with a status word; plans carry a 'Not done, and unchecked' section. What fails, as seen: (1) four STATUS files with four different dates (27, 27, 27 and 26 Nov) and no rule that ties them to commits; docs/plans/STATUS.md was touched in commits through 09:24 on 28 Nov yet its header still says 'Last updated: 2026-11-27', 'Three plans' and 'No real GitHub repository has been run yet' (:3-4) while its own table lists four plans and 'five real repositories run' (:14). (2) The current plan is 187 lines and is used as a running log, so the truth is the last paragraph on any subject. (3) Status words 'current', 'complete', 'done' describe the document, not whether the thing works; 'current' sits on an audit that says the project is stopped. (4) 'Awaiting owner' lines are never cleared. (5) Nothing in docs/ says in one place what the product is today; the name itself differs by file (Coolify for macOS, coolify-macos, Coolimac).

**How it goes wrong:** The owner cannot read code. To learn the state he must read four index files that disagree, then a 187-line plan whose early lines are overturned by later ones.

**Fix:** Smallest changes: (a) one page, docs/STATUS.md, with five fixed headings in plain words: what it is today; what has been seen working, per app; what is built but not seen; what is off or abandoned; what is waiting on the owner. Folder STATUS files become indexes only, with no state paragraph to go stale. (b) The date at the top must equal the date of the newest commit that changed code; check it mechanically. (c) Plans stay dated and append-only for history, but a sentence overturned later is edited in place. (d) Reserve 'done' for 'seen working the owner's way'.

## What to do, in order

1. Rewrite docs/STATUS.md today as one plain page with fixed headings (what it is; seen working per app; built but not seen; off or abandoned; waiting on the owner), from the 28 November plan and a fresh run.
2. Rewrite CLAUDE.md to the product that exists: Coolimac, web app in TypeScript and Mac app in Swift, port 8389, run-time hook files allowed, the Coolify spec historical, and the rule for running real repositories with the owner's words and date.
3. Mark the 27 November audit stale and write the audit it asked for: can this approach isolate strangers' runs, and what Apple says about sandbox-exec, with sources read that day. Nothing about serving other people should be planned before it exists.
4. Replace 'done' with 'seen working', 'built, not seen', 'not built', per app, and go through J1 to J20 pressing the real buttons in the Mac app's window for every row that currently says a menu or switch was not pressed.
5. Keep one table of real repositories, one row each, with web app and Mac app columns and how each was seen; rerun the 25 Mac-only ones in the web app; derive the totals from the table.
6. Correct the nine contradictory sentences in the 28 November plan in place, and move the seal table into the current plan or a short spec.
7. Commit code, plan line and proof picture together each time a row changes state; clear the leftover pictures now; settle the owner's open question about commits and pushes as a written rule.
8. Decide the fate of the Coolify and Linux-machine code (keep as 'off, last checked 26 Nov', or remove with the owner's approval), rename package.json and the branch to match, and bring main up to date.
9. Reduce folder STATUS files to indexes and add a mechanical check that the top STATUS date is not older than the newest code commit.

## Not checked

- I ran nothing: no tests, builds, servers or the apps. Every 'passes', 'ran' or 'seen' in the documents is reported as the documents state it, not confirmed.
- The test total (103) was not confirmed; I only counted top-level test( lines by grep (104). The per-file counts in the no-machine plan (for example 17 of 17 for the seal tests) were not reconciled with the files.
- Whether the proof pictures show what the plan says they show; I did not open any image.
- The OpenAPI file was not read beyond its STATUS description (specs/STATUS.md says it describes github.com pages, not Coolify).
- The spec's 34 requirements were not checked one by one against the code; only the port, language and frozen lines were read.
- The research vault at ~/Vaults/coolify-macos and the memory files behind the MEMORY.md index were not opened.
- Whether origin is truly level with the local branch: I read the locally recorded remote position and did not fetch.
- What happened between 22 and 26 November, and between the commits of 26 and 27 November: history shows no commits; whether work sat uncommitted then cannot be told from git.
- Whether the REA session named in .mcp.json or the reapp address still answers; I did not contact either.
- Whether the owner approved running real repositories; no document records it and I have no other source.
- The claim that the 'Put it online' page no longer uses the remote-server route: grep shows one remaining mention of applications/public in ui/app.ts, which I did not trace.
