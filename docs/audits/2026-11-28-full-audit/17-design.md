# Audit of 28 November 2026 — Visual and product design (web app and Mac app)

Read by one background reader, from the code and files, with nothing run unless it says so. A finding marked "held" was read again by a second reader who tried to knock it down; "lowered" and "not upheld" are that reader's verdicts. Findings without a mark were read once.

**Grade as it stood:** C- : the wording is honest and the Mac app shows a repository running inside its window, but the web app is an admin table where failure is the dominant visual, states have no colour, the video and the running app cannot be seen together, and the old Coolify menu is still in front of the user.

## What this area is

How I checked: I opened 32 of the 43 pictures in docs/proof/ (web-*, native-*, real-*, real-native-*), read all of ui/app.css, all of native/Sources/Coolimac/App.swift, and the navigation, sign-in, Try a repo and Videos parts of ui/app.ts. Nothing was run.

What this area is: the two faces of Coolimac. The web app is a page with a left menu and one long screen called "Try a repo": a box to paste a GitHub address, a table of repositories being tried (name, a sentence on what it is, its state, and up to ten small buttons), a second table called Catalog, and a code box at the bottom. Pressing Open shows the running repository in a new, bare browser tab. Videos open in a pop-up over the table. The Mac app is one dark window: address box on top, a list of repositories on the left, and the selected one on the right, shown live inside the window with a row of buttons above it. Videos, files and "write code" each open as separate windows.

How it reads today: it is an honest, tidy operator's console, not a place where a non-technical person tries a repository in one click. The wording is plain and truthful, which is its best quality. But the first thing the real list shows (real-00-list.png) is a wall of "Failed" rows with raw error text and file paths spilling across the buttons. States are plain black text in the web app, with no colour and no progress sign. A running repository and its video can never be seen together in the web app. The Mac app is closer to the target because the repository runs inside the window, but its video list has no pictures and its failures and "cannot run" share one orange colour. The web menu still carries the old Coolify product (Projects, Servers, Deployments, Team, "Root Team · owner", "Create the root user"), which has nothing to do with trying a repository. The two apps use different words for the same button and the same state.

## Done well

- Plain, truthful sentences everywhere: what a repository is ("A Python program that serves a page (server.py)"), why it cannot run ("It only says how to run in Docker, which needs a Linux machine. This app does not use one."), why it is asleep ("nobody used it for N minutes, so its program was stopped to free memory. Its files are kept. Wake it to use it again." src/tryrepo.ts:224, Trials.swift:348). Keep this voice.
- The safety line is on the first screen of both apps, next to the address box (ui/app.ts:265, App.swift:203), and is repeated where commands are typed ("Commands run inside the seal ... they cannot reach your files", App.swift:331; terminal header in web-05-rust-tool-terminal.png).
- The licence is shown on every repository in both apps, with an explicit line when none was found (App.swift:273, ui/app.ts:261).
- The Mac app shows the running repository inside its own window with the list beside it (real-native-excalidraw.png, real-native-five-repositories.png): the right skeleton for the flagship screen.
- "Cannot run here" is a separate state from "Failed" with its own reason, and offers only Videos and Remove (real-00-list.png, native-06-all-tried.png).
- Each video says where it came from ("named in its README", "found by search", "from its own channel") in both apps; Shorts play upright (real-short-player.png, real-native-short-player.png).
- The web stylesheet is small and token-based (ui/app.css:2-17) with a full dark set and a start-up script that follows the system setting (src/web.ts:86); the Mac app uses standard system colours and controls with accessibility labels on every button (App.swift:192-299).
- The web app asks before Remove ("Stop it and remove its files from this Mac?", ui/app.ts:348).

## Findings

### 1. Failure reasons are raw program output and overflow the table across the buttons

**Severity:** high (held, lowered to medium) · **Where:** `ui/app.ts:262`

**What the code says:** Note is built as `It stopped while installing or starting (exit code ${exited}). The last thing it printed: ${last}` (src/tryrepo.ts:206, Trials.swift:330) and shown in a 420px cell (ui/app.ts:262). In real-00-list.png and real-video-player.png the rows for krayin/laravel-crm, monicahq/monica, bagisto/bagisto and coollabsio/coolify show unbroken text like `(file:///private/var/folders/lw/5b15cv1j1pn8nxtx0hmqqj7m0000gn/T/cool...node_modules/vite/dist/node/chunks/dep-...:65)` running out of the State column, under and past the button column and off the card.

**How it goes wrong:** A non-technical person tries a popular repository, sees "Failed" followed by three lines of stack trace and temp-folder paths drawn over the buttons, and has no idea whether it is their fault, the app's, or the repository's, nor what to do next.

**Fix:** Smallest: add overflow-wrap:anywhere to the note cell and cut the printed text to one line with a "Show details" link to the existing Output page. Better: map known failures to a plain sentence and a next step ("It needs a database server this Mac does not have", "Its package tool refused to run"), keep the raw text only behind Details.

**Second reader:** The defect is real in the web app, but "high" is overstated: it is a display and wording fault, so medium.

What I read (nothing was run):

- **Note is raw program output.** `/Users/alchemy/Projects/coolify-macos/src/tryrepo.ts:206` builds `It stopped while installing or starting (exit code ${exited}). The last thing it printed: ${last}`; line 152 does the same for install failures. `lastLines` at `/Users/alchemy/Projects/coolify-macos/src/native.ts:303-305` is the last 3 log lines joined with " | " and cut to 300 characters, with no cleaning of paths or stack frames. The Swift side matches at `/Users/alchemy/Projects/coolify-macos/native/Sources/Coolimac/Trials.swift:330` and `:203`; its `lastLines` (187-189) has no length cap at all.
- **The cell does not break long words.** `/Users/alchemy/Projects/coolify-macos/ui/app.ts:262` renders the note in `<div class="dim" style="max-width:420px;white-space:normal">` with no `overflow-wrap` or `word-break`. `/Users/alchemy/Projects/coolify-macos/ui/app.css:76-78` has none for `table`/`td` either; the only `word-break` is on `.logview` (line 99). An unbroken `file:///private/var/folders/...` token therefore cannot wrap.
- **The screenshot shows it.** In `/Users/alchemy/Projects/coolify-macos/docs/proof/real-00-list.png` (working-tree copy) the rows for krayin/laravel-crm, monicahq/monica, bagisto/bagisto and coollabsio/coolify show the path text running out of the State column, through the button column and past the card's right edge, overlapping the buttons. I did not open `real-video-player.png`.

Where the finding is overstated or imprecise:

- **"Three lines of stack trace" is not every failure.** Other failed rows in the same screenshot (forem, mastodon, reactive-resume, openclaw) wrap normally because their output has spaces. The overflow needs a long unbroken token.
- **The person is not left with nothing.** The note opens with a plain sentence, and several failure paths have plain-language notes (tryrepo.ts:192 and 202 for a taken port; "Cannot run here" rows). The generic exit path does give no cause or next step.
- **Native app overflow is not shown.** The Swift note is displayed with SwiftUI `Text` (`/Users/alchemy/Projects/coolify-macos/native/Sources/Coolimac/App.swift:307`, `:368`), which wraps. The overflow is confirmed for the web table only; the raw-output content applies to both.
- **Severity.** Nothing here touches data or the seal, and the buttons remain visible in the screenshot. Whether the overlapping text blocks clicks was not tested.

### 2. The real list is dominated by failures; on a failed row seven equal buttons still invite action

**Severity:** high (not upheld as stated; second reader: medium) · **Where:** `docs/proof/real-00-list.png`

**What the code says:** real-00-list.png: of 22 tried repositories I count 11 Failed, 3 Cannot run here, 6 "Ready: type to it in its terminal", and none Running. Each failed row still shows Output, Videos, Start with a command, Database, Run a command, Terminal, Files, Keep a copy, Put it online, Remove (ui/app.ts:263), all the same size and weight.

**How it goes wrong:** The first impression of the product on real repositories is that most things do not work, and the screen gives no single obvious next step; "Put it online" is offered for something that just failed to start.

**Fix:** On a failed row show one primary action (Try again) plus Videos and Remove; move the rest under a "More" menu. On a running row the only primary is Open. Do not offer Put it online or Database on a failed run.

**Second reader:** The finding is true in substance but its numbers are wrong and "high" is overstated; medium is the right severity.

What I read: /Users/alchemy/Projects/coolify-macos/docs/proof/real-00-list.png (opened and counted row by row), /Users/alchemy/Projects/coolify-macos/ui/app.ts:263, /Users/alchemy/Projects/coolify-macos/ui/app.css:60-63, /Users/alchemy/Projects/coolify-macos/scripts/prove-real.ts:1-85. Nothing was run.

**Counts are wrong, and the real picture is worse.** The "Tried repos" table has 21 rows, not 22:
- 13 Failed: BookStack, krayin/laravel-crm, monica, bagisto, forem, mastodon, huginn, coolify, reactive-resume, openclaw, deepseek-harness, hermes-agent, rea.
- 3 Cannot run here: clash-verge-rev, lightpanda browser, dolt.
- 5 "Ready: type to it in its terminal": firefly-iii, sure, RuView, colibri, graphify.
- 0 Running, and no row has an "Open" button.

The reviewer's own figures (11 + 3 + 6) add up to 20, not the 22 claimed.

**Button count is wrong.** The title says seven; a failed server-kind row (e.g. BookStack) shows ten: Output, Videos, Start with a command, Database, Run a command, Terminal, Files, Keep a copy, Put it online, Remove. Other failed rows (forem, huginn, deepseek-harness, hermes-agent) show nine, with no "Put it online".

**"All the same size and weight" is nearly right.** Every one is `btn small` (ui/app.ts:263), except Remove, which is `btn small danger` and only changes text colour to red (ui/app.css:63). No button on a failed row is `primary`. The only primary buttons in that cell are Open, Wake and "Online: address", none of which appear on a failed row. So a failed row has no single emphasised next step.

**"Put it online" on a failed row is confirmed.** The condition at ui/app.ts:263 is `(t.kind === 'server' || t.kind === 'tab') && t.state !== 'building' && t.state !== 'cannot'`. It does not exclude the failed state. The picture shows it on failed BookStack, krayin, monica, bagisto, mastodon, coolify, reactive-resume, openclaw and rea.

**Additional defect visible in the same picture.** Long error paths in the State column run underneath and past the button column on the krayin, monica, bagisto and coolify rows.

**Why medium, not high:**
- The picture is not what a new user sees. scripts/prove-real.ts:13 takes the repository list from the command line, starts a fresh data folder (line 33) and saves the picture at line 85. It is one proof run against a hand-picked, deliberately hard list (Laravel, Rails, large monorepos).
- "First impression of the product" is therefore an inference. The file is also uncommitted (modified today at 14:33), so it reflects one run only.
- The 13-of-21 failure rate is a fact about the engine and detection on that list, not a design defect. I did not check whether those failures are correct behaviour.
- The design defect proper is an undifferentiated wall of up to ten buttons with a nonsensical "Put it online" on failures. It is real and confusing for a non-programmer, but harms nothing and loses no data.

**Worth keeping:** failed rows state the reason in plain words with the last line printed, and "Cannot run here" rows are correctly reduced to Videos and Remove only.

### 3. A web app that could not be started is presented as a success: "Ready: type to it in its terminal ... try: ls"

**Severity:** high (not upheld as stated; second reader: medium) · **Where:** `docs/proof/real-00-list.png`

**What the code says:** real-00-list.png rows firefly-iii/firefly-iii and we-promise/sure: "A Node project with nothing to start. It is installed, and you can look around in its terminal." State "Ready: type to it in its terminal. Installed. Open its terminal and try: ls". Both are finance web applications (the Catalog below describes them so).

**How it goes wrong:** The person expected to see a personal-finance app; the screen says Ready and tells them to type `ls`. In the Mac app the same state is coloured green (App.swift:215). They conclude it worked and cannot find the app.

**Fix:** When the detector finds nothing to start, use a distinct, honest state ("Installed, but Coolimac could not find how to start it") in neutral colour, and offer the videos first. Reserve "Ready" and green for real command-line tools.

**Second reader:** Overstated against the current working tree: the screenshot is real, but the two named cases were fixed in uncommitted code three minutes after it was taken. A narrower version of the defect remains.

**What I confirmed by reading**
- `/Users/alchemy/Projects/coolify-macos/docs/proof/real-00-list.png` (viewed) does show firefly-iii/firefly-iii and we-promise/sure as "A Node project with nothing to start…", state "Ready: type to it in its terminal", note "Installed. Open its terminal and try: ls". Its Catalog section describes them as "a personal finances manager" and "The personal finance app for everyone".
- The wording comes from the Node fallback at `src/detect.ts:137` (kind 'tool', hint 'ls'), the ready state at `src/tryrepo.ts:154`, and the label at `ui/app.ts:260`.
- The native app has the same fallback at `native/Sources/Coolimac/Detect.swift:155`, sets ready at `Trials.swift:205`, and colours `.ready` green at `App.swift:215`.

**Why it does not hold as stated**
- The working tree now turns away PHP and Rails apps before Node detection runs: `src/detect.ts:310-311` and `Detect.swift:359-360` return "Cannot run here" for a folder with `artisan` (or `composer.json` plus `public/index.php`), or a `Gemfile` plus `config.ru`, `bin/rails` or `config/application.rb`.
- `git diff` shows these as added, uncommitted lines. Both detect files were modified at 14:37:05; the screenshot is from 14:33:56, so it predates the fix.
- `test/native-app.test.ts:43-44` has fixtures for exactly these two cases (a Laravel app and a Rails app that each carry a `package.json` for assets).
- Inferred, not verified: that firefly-iii has `artisan` and sure has a `Gemfile` with `config.ru`. Those repositories are not on disk to read and I ran nothing. If so, both would now show orange "Cannot run here" with a plain reason.
- The stale screenshot is still in `docs/proof` as evidence, which is a documentation defect in itself.

**What remains (medium)**
- The fallback at `src/detect.ts:137` / `Detect.swift:155` is unchanged. In `detectBy`, Node detection runs first (`src/detect.ts:317`), so any repository that is not PHP or Rails and whose top-level `package.json` has no start/dev/serve/preview/build script, no `bin`, no entry file and no `index.html` is still installed and shown as green "Ready… try: ls". Inferred examples: a Java, Elixir or .NET web app with a `package.json` for assets, or a monorepo root with only lint scripts.
- The NousResearch/hermes-agent row in the same screenshot shows that fallback firing on another non-Node project (it failed at install there).
- The text does say "nothing to start", so it is not a false statement, but the green "Ready" state misleads a non-programmer.
- Nothing outside the trial folder is affected and no data is lost. It is a misleading-state problem, not a blocker.

### 4. The running repository and its video cannot be seen together in the web app

**Severity:** high (not upheld as stated; second reader: medium) · **Where:** `ui/app.ts:263`

**What the code says:** Open is `<a ... target="_blank">Open</a>` (ui/app.ts:263): the repository opens in a separate bare tab with no Coolimac frame (real-stefanprodan-podinfo.png, real-louislam-uptime-kuma.png, real-QuantumNous-new-api.png show only the repository's page). Videos play in a 560px pop-up that covers the list (ui/lib.ts:137 modal, ui/app.css:114; real-video-player.png). In the Mac app the player is a separate floating window (App.swift:383-401).

**How it goes wrong:** The owner's plan is a YouTube-like front end where a person watches a video about a repository and tries it. Today the person must choose: watch the pop-up, or leave to another tab that carries no name, no seal status, no licence and no way back.

**Fix:** Build one repository screen: the running app in a framed pane with a Coolimac strip above it (name, state, sealed, licence, Stop), and the video player with its list in a side column. In the Mac app put the player in the Detail view as a side pane instead of a new window.

**Second reader:** The facts are right, but the severity is overstated: this is a missing layout, not a defect. Checked by reading the code and one screenshot; nothing was run.

**Confirmed as stated**
- `/Users/alchemy/Projects/coolify-macos/ui/app.ts:263`: Open is `<a class="btn small primary" href="${esc(u)}" target="_blank" rel="noreferrer">Open</a>`. The repository opens at its own address in a new tab.
- No Coolimac page frames a running repository. A grep for `iframe` and `window.open` across `ui/*.ts`, `server.ts`, `src/web.ts` and `src/tryrepo.ts` found only the two YouTube embeds at `ui/app.ts:213` and `ui/app.ts:337`.
- `ui/app.ts:334-337`: the per-repository Videos button opens `modal(...)` and plays inside it.
- `/Users/alchemy/Projects/coolify-macos/ui/lib.ts:137-148`: the modal is a full-screen `.overlay`.
- `/Users/alchemy/Projects/coolify-macos/ui/app.css:113-114`: the overlay is `position: fixed; inset: 0` and the modal is `width: min(560px, 92vw)`.
- `/Users/alchemy/Projects/coolify-macos/docs/proof/real-video-player.png` shows the pop-up covering the tried-repos list and its Open buttons.
- `/Users/alchemy/Projects/coolify-macos/native/Sources/Coolimac/App.swift:382-401`: `VideoPlayer.play` creates a separate `NSWindow` for each video.

**One more gap the finding did not name**
- The Videos page (`ui/app.ts:199-216`) plays inline at the top of the page, not in a pop-up. Its tiles (`ui/app.ts:202`) carry only `data-play`, with no link to open or try the repository, so that page does not join video and repository either.

**Why high is too strong**
- Nothing fails, and nothing is lost or exposed. Both functions work.
- "No way back" is overstated. `target="_blank"` leaves the Coolimac tab open, so the list and the video modal are still there, and the two tabs can sit side by side.
- The scenario leans on the owner's plan for a YouTube-like front end. The project memory index describes that as a separate online product ("coolify-macos is a local tool, not part of it"), and the comment at `App.swift:381` refers to "GitTube's player" as a different thing. I read only the index line and that comment, not the plan itself, so this part is inferred.
- It does not block serving other people in any technical sense.

**Not checked**
- I did not open the three repository screenshots (`real-stefanprodan-podinfo.png`, `real-louislam-uptime-kuma.png`, `real-QuantumNous-new-api.png`). That the opened tab carries no Coolimac name, seal status or licence is inferred from the code: the link goes straight to the repository's own URL.
- I did not check whether the native app shows a running repository inside its own window. A comment at `App.swift:380` suggests it does, and the finding is scoped to the web app.

### 5. The old Coolify product is still the web app's menu, sign-in and footer

**Severity:** high (read once) · **Where:** `ui/app.ts:37`

**What the code says:** Menu entries Projects, Servers, Deployments, Terminal, Security, Notifications, Team, Settings under headings "Resources" and "Configuration" (ui/app.ts:37-46); footer `${me.team.name} · ${me.role}` renders "Root Team · owner" (ui/app.ts:68, src/bootstrap.ts:37); first-run screen titled "Create the root user" with "The first user owns this instance and its root team." (ui/app.ts:122-123). Visible in real-videos-page.png, real-files-editor.png, real-video-player.png. The comment at ui/app.ts:50 says servers, projects and deployments are kept on purpose.

**How it goes wrong:** A person who came to try a repository sees nine menu items, seven of which are about servers, SSH keys, teams and deployments. The very first screen asks them to create a "root user". Nothing tells them which two items matter.

**Fix:** Smallest: when the Linux-machine engine is off, show only Try a repo and Videos, and move everything else behind one "Advanced" entry; rename the footer to the person's name; retitle first run "Set a password for this Mac's Coolimac". Long term: the tryer and the Coolify console are two products and should not share a menu.

### 6. States have no colour, icon or motion in the web app; Working has no progress sign

**Severity:** high (read once) · **Where:** `ui/app.ts:262`

**What the code says:** State is rendered as `<div>${esc(STATE[t.state] ?? t.state)}</div>` (ui/app.ts:262). The stylesheet has a status dot with ok/err/warn/busy colours and a pulse (ui/app.css:82-86) but the Try page does not use it. In web-06-all-tried.png and real-00-list.png "Running", "Failed", "Cannot run here" and "Ready" are identical black text. While something is Working the page only redraws itself after 4 seconds (ui/app.ts:349); there is no spinner, step name or elapsed time.

**How it goes wrong:** Installing can take minutes (the code allows thirty, src/tryrepo.ts:152). The person presses Try it and sees the word "Working" in a table row with nothing moving; they cannot tell working from stuck, and cannot pick the one running row out of twenty.

**Fix:** Use the existing .badge classes: green dot Running, pulsing accent dot Working with the current step ("Getting the files", "Installing", "Starting") and elapsed time, red Failed, amber Cannot run here, grey Asleep. I saw no picture of the Working state in the 32 I opened, so its look is taken from the code.

### 7. The Mac app's Remove deletes a repository's files with one click and no question

**Severity:** high (read once) · **Where:** `native/Sources/Coolimac/App.swift:299`

**What the code says:** `Button("Remove", role: .destructive) { store.remove(trial.id) }` (App.swift:299); `remove` stops the program and calls `Engine.removeFolder(of: id)` (Trials.swift:420-425). The Remove button sits directly beside "Keep a copy..." and "Put it online..." (real-native-excalidraw.png). The Database menu item "Take it away (deletes what is in it)" also acts at once (App.swift:291).

**How it goes wrong:** The person edited files in the Files window or filled a SQLite database, reaches for Keep a copy, clicks Remove beside it: the folder, the edits and the database are gone. The web app asks first (ui/app.ts:348); the Mac app does not.

**Fix:** Add a confirmation dialog to Remove and to taking the database away, worded as in the web app, and separate Remove from the other buttons (far right after a gap, or in a menu).

### 8. The safety promise is stated but never shown, and one proof picture contradicts its wording

**Severity:** high (read once) · **Where:** `docs/proof/web-03-node-site-opened.png`

**What the code says:** Both apps say "sealed by macOS so it cannot reach your files" (ui/app.ts:265, App.swift:203). web-03-node-site-opened.png and native-03-node-site.png show the example's own table: "list the home folder: ALLOWED", "list /Users: refused". There is no per-repository indicator of the seal anywhere on a running row or above the running page; the web Open tab has no Coolimac frame at all.

**How it goes wrong:** A careful person reads "cannot reach your files", then sees the example itself report that listing the home folder is allowed. What that listing actually returned I did not check (real-write-code.png prints an empty list for the same call, so it may be a private home folder; inferred). Either way the screen never says what is protected, what is not, and that outgoing network is limited.

**Fix:** Replace the one sentence with a small "Sealed" badge on each running repository that opens a three-line explanation: it can read and write only its own folder; it can reach the public internet on web ports only; it cannot see your documents, photos, keys. Fix the example so its table does not print ALLOWED for the home folder without saying it is a private empty one.

### 9. The network warning is grey small print in the web app

**Severity:** medium (read once) · **Where:** `ui/app.ts:262`

**What the code says:** The note "While it runs, other devices on your network can reach it: it listens on every network address, and macOS has no way to stop a program doing that." is rendered with class `dim` (ui/app.ts:262); in web-06-all-tried.png (examples/go-site) it looks the same as any description. The Mac app colours it orange (App.swift:307).

**How it goes wrong:** On a shared or public network a person runs an unknown repository that other devices can reach, and the only notice looks like ordinary descriptive text.

**Fix:** Render this note in the existing .notice style (ui/app.css:120) with a warning mark and a Stop button beside it; use the same treatment in both apps.

### 10. The same thing has different names and controls in the two apps

**Severity:** medium (read once) · **Where:** `native/Sources/Coolimac/App.swift:194`

**What the code says:** Main button: "Try it" (ui/app.ts:265) vs "Run" (App.swift:194). State: "Ready: type to it in its terminal" (ui/app.ts:260) vs "Ready: type to it" (Trials.swift:8). The Mac app has Stop (App.swift:282); the web row has no Stop, only Remove (ui/app.ts:263). Web has "Run a command", "Start with a command", "Terminal"; the Mac app has one command field with "Run" and "Start as a page" (App.swift:319-328). Web videos have thumbnails; the Mac list is text with Play buttons (real-videos-page.png vs real-native-videos-page.png). Web asks before Remove; the Mac app does not.

**How it goes wrong:** The owner moves between the two apps while testing and has to relearn each; a future user of both would see two products.

**Fix:** Write one vocabulary sheet (button names, state names, colours, which actions exist per state) and make both apps follow it. Add Stop to the web row; add thumbnails to the Mac video lists.

### 11. Putting it online from the Mac app tells a non-technical person to run a developer command

**Severity:** medium (read once) · **Where:** `native/Sources/Coolimac/Trials.swift:214`

**What the code says:** "Putting it online is done by the Coolimac web app, which is not running. Start it (node bin/coolify.ts in the project folder), then press this again." (Trials.swift:214). The web dialog ends "For other devices or the internet to reach it, Coolimac has to be started listening beyond this Mac, and the address has to point at this Mac; neither is done for you." (ui/app.ts:226).

**How it goes wrong:** The person presses "Put it online..." and is told to type a node command in a folder they do not know; in the web app "online" turns out to mean an address only this Mac can open.

**Fix:** Name the button for what it does today ("Keep it running on this Mac") and say "online" only when other devices can reach it. In the Mac app start the web part itself or hide the button when it is not available.

### 12. Mac app: Failed and Cannot run here share orange; Working and Asleep share grey; no progress sign

**Severity:** medium (read once) · **Where:** `native/Sources/Coolimac/App.swift:215`

**What the code says:** `trial.state == .running || trial.state == .ready ? Color.green : trial.state == .working || trial.state == .asleep ? Color.secondary : Color.orange` (App.swift:215). native-06-all-tried.png shows "Cannot run here" in orange; a failed one would be the same orange. No ProgressView anywhere in App.swift.

**How it goes wrong:** A failure (try again may help) and a cannot-run (nothing will help) look alike; a repository that is installing looks the same as one that is asleep.

**Fix:** Red for Failed, amber for Cannot run here, grey for Asleep, and a small spinner with the step name for Working.

### 13. Empty first screens give nothing to click

**Severity:** medium (read once) · **Where:** `docs/proof/native-01-empty.png`

**What the code says:** native-01-empty.png: the left pane is completely blank and the right says "Paste a GitHub address above and press Run." (App.swift:337). web-01-try-a-repo-empty.png: an empty box saying "Nothing is being tried." (ui/app.ts:266). The repository has six working examples (examples/plain-page, node-site, python-site, go-site, built-page, tools) seen in web-06-all-tried.png, none offered.

**How it goes wrong:** A new person does not have a GitHub address in hand. Both apps show a large empty area and wait.

**Fix:** Show three or four known-good repositories as cards with a picture and a one-click Try button, and one line on what happens next.

### 14. Video picks include irrelevant and off-target videos, and the Mac list has no pictures

**Severity:** medium (read once) · **Where:** `docs/proof/real-native-videos-page.png`

**What the code says:** real-native-videos-page.png lists "Explosion by Kid Pix" (jesseduffield/lazygit), "Big Buck Bunny" (yt-dlp/yt-dlp) and "How to Install and Set Up yt-dlp on Windows (2026)" among Today's picks; rows are title, repository and a Play button only (App.swift:486-496). real-videos-page.png shows Big Buck Bunny as the first web pick. Catalog.swift:34-50 now drops titles naming other systems; I did not run it, so whether the Windows title would still appear today is not checked (the picture is from 08:59 on 28 Nov).

**How it goes wrong:** The discovery page, which is the heart of the owner's plan, opens on a cartoon rabbit and a test clip because a README mentioned them as download examples.

**Fix:** Rank videos whose title names the repository first, drop README links that are plainly test media, and show thumbnails and length in the Mac app as the web app does.

### 15. Explanations of rules sit above the content the person came for

**Severity:** medium (read once) · **Where:** `ui/app.ts:334`

**What the code says:** The videos pop-up opens with a four-line paragraph ("Videos this repository's README points to, videos YouTube's search finds ... A note you write under a video is kept with the repository in the Catalog.") above the player (ui/app.ts:334; real-video-player.png, real-short-player.png). Today's picks opens with the selection rules ("up to ten videos and eight Shorts, at most three from one repository ...", ui/app.ts:209, App.swift:506). The Mac detail header carries up to three lines of description before the page (real-native-five-repositories.png).

**How it goes wrong:** On a 900px-high window the player in real-short-player.png pushes the list off screen; the person reads policy text before seeing a video.

**Fix:** Put the player first; move the rule text behind a small "How these are chosen" link.

### 16. Three menu items share one icon, Theme uses the Settings gear, and the page title is printed twice

**Severity:** low (read once) · **Where:** `ui/app.ts:38`

**What the code says:** Try a repo, Videos and Deployments all use `icon: 'deploy'` (ui/app.ts:38,39,41); Theme uses `icon('settings')` (ui/app.ts:67). Visible in real-videos-page.png (three identical download arrows). Top bar says "Try a repo" and the first card is titled "Try a repo" directly under it (web-01-try-a-repo-empty.png).

**How it goes wrong:** The menu cannot be scanned by icon; the same words appear twice within 70 pixels.

**Fix:** Give Videos a play icon and Theme a sun/moon; drop the card title or the top-bar title.

### 17. Text is small throughout the web app

**Severity:** low (read once) · **Where:** `ui/app.css:19`

**What the code says:** Body 13.5px (ui/app.css:19), small buttons 12px at 26px high (ui/app.css:63), hints 12px, table headings 12px, menu headings 11px, version label 10.5px (ui/app.css:33-34,73,77). The fonts named are Geist and Geist Mono (ui/app.css:9); I did not find where they are loaded, so the system font may be what is shown (not checked).

**How it goes wrong:** A row of ten 12px buttons at 26px height (real-00-list.png) is hard to hit and hard to read for a general audience.

**Fix:** Raise body text to 15px and the main action to a normal 36px button; keep the compact size for the Advanced screens only.

### 18. Forget removes a catalog entry and its notes at once in both apps

**Severity:** low (read once) · **Where:** `ui/app.ts:345`

**What the code says:** Web: the Forget button sends DELETE straight away (ui/app.ts:345), next to "Try again" and "Videos" (real-00-list.png). Mac: `store.forget(entry)` from a right-click menu (App.swift:235, Trials.swift:122). The notes a person wrote under videos are kept in that entry (ui/app.ts:334 text).

**How it goes wrong:** A slip of the mouse beside Try again deletes the person's notes on a repository's videos.

**Fix:** Ask first when the entry has notes, or offer Undo in the confirmation message.

### 19. Three proof pictures are not clean evidence

**Severity:** low (read once) · **Where:** `docs/proof/real-write-code.png`

**What the code says:** real-write-code.png: the menu and top bar are drawn a second time across the middle of the page, over the Tried repos table. real-native-solar-system-3d.png: a Terminal window titled "Project audit for GitTube compatibility" covers the left half of the app, and the address box holds a stray "m". real-00-list.png was captured at a width where the content column is about 600px and long text overflows.

**How it goes wrong:** The owner cannot check code and relies on these pictures to know what the screen looks like; these three do not show it truthfully.

**Fix:** Retake them with the window alone on screen; for full-page web captures turn off the sticky menu and top bar or capture the viewport only.

## What to do, in order

1. THE ONE SCREEN THAT MATTERS: a repository page, the same in both apps. Top strip: repository name, its one-line description from GitHub, a state badge (colour + word), a Sealed badge, a licence chip. Centre: the repository running live in a framed pane (as the Mac app already does). Right column: the video player with the repository's videos under it as thumbnails, so watching and trying happen side by side. One primary button that changes with state: Try it, then Stop, or Try again. Everything else (Files, Database, Terminal, Keep a copy, Keep it running) under one More menu. When it fails or cannot run: one plain sentence, one suggested next step, the videos still playable, raw output behind Details.
2. 1. Build that repository screen in the web app: embed the running app in a frame with a Coolimac strip instead of opening a bare new tab, with the video column beside it.
3. 2. Rewrite failure display: one plain sentence and a next step, raw output behind Details; stop long text overflowing the table (ui/app.ts:262).
4. 3. Give every state a colour, a mark and, for Working, a moving sign with the current step and elapsed time, identical in both apps (web: use the existing .badge styles; Mac: App.swift:215).
5. 4. Cut the row to one primary action per state plus a More menu; never offer Put it online or Database on something that did not start.
6. 5. Remove the Coolify vocabulary from the tryer: menu reduced to Try and Videos with one Advanced entry; no "Root Team", "root user", "instance".
7. 6. Make safety visible: a Sealed badge on each running repository that opens three plain lines on what it can and cannot touch; show the network warning as a real warning with Stop beside it; fix the example that prints "home folder: ALLOWED".
8. 7. Stop calling a web app with nothing to start "Ready" and green; give it its own honest state.
9. 8. Add confirmation to Remove and to deleting the database in the Mac app, and to Forget when notes exist.
10. 9. Replace the empty first screens with a few known-good repositories as picture cards with one-click Try.
11. 10. One vocabulary and one look for both apps: same button names (pick Try it), same state names, thumbnails in the Mac video lists, Stop in the web app, larger text; and rename "Put it online" to what it does today ("Keep it running on this Mac").

## Not checked

- Nothing was run: no app, server, test or build. Every statement about appearance comes from the 32 pictures I opened or from reading the code.
- Pictures not opened (11): native-03-built-page, native-03-go-site, native-03-python-site, native-08-all-removed, real-rodrigozr-ProjectForecaster, real-satnaing-shadcn-admin, real-streamlit-demo-uber-nyc-pickups, web-03-built-page-opened, web-03-python-site-opened, web-08-all-removed (same size as web-01), and no others.
- No picture among those opened shows: the Working state, the Asleep state, a Failed repository in the Mac app, the web app in dark mode, the Mac app in light mode, the sign-in / "Create the root user" screen, the Put it online dialog, or a narrow (phone-width) layout. Statements about those come from code only.
- Whether the fonts Geist and Geist Mono are actually loaded by the page.
- What "list the home folder: ALLOWED" in the node-site example actually returned (real or private empty folder); this belongs to the seal audit.
- Whether the Mac app today still shows a video titled for Windows; the filter exists at Catalog.swift:37-50 but was not run.
- The other SwiftUI views outside App.swift (Code.swift, Files.swift, Editor.swift) were seen only through their pictures (real-native-code-editor.png, real-native-files-editor.png), not read.
- The older Coolify screens (project, server, deployment, database pages in ui/app.ts lines 350-860) were not reviewed for design beyond their presence in the menu.
- Colour contrast was judged by eye from the pictures and token values, not measured.
- The MCP_DOCKER server failed to connect in this session; it was not needed for this area.
