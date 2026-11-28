# Audit of 28 November 2026 — The web page (ui/app.ts, ui/lib.ts, ui/app.css)

Read by one background reader, from the code and files, with nothing run unless it says so. A finding marked "held" was read again by a second reader who tried to knock it down; "lowered" and "not upheld" are that reader's verdicts. Findings without a mark were read once.

**Grade as it stood:** C+ — outside text is escaped consistently and I found no injection path, but the menu vanishes below 1024px, redraws destroy what the person typed, updates stop silently, accessibility is thin, and the old Coolify screens crowd the menu.

## What this area is

How I checked: I read ui/app.ts (877 lines), ui/lib.ts (167) and ui/app.css (125) in full, plus the parts of src/web.ts, src/tryrepo.ts, src/catalog.ts and src/native.ts that feed the page. Nothing was run, so every statement about behaviour is from reading the code.

The page is one program that builds each screen as a long piece of text and swaps it into the window. There is no framework. Every action re-fetches everything and redraws the whole screen.

What a person sees:

- **Try a repo** (the home screen): a box to paste a GitHub address and a "Try it" button. Below it is a table of tried repositories, each with a state (Working, Running, Asleep, Failed, Cannot run here), a sentence saying what it is, and up to about twelve small buttons: Open, Output, Wake, Videos, Start with a command, Database, Run a command, Terminal, Run on the Mac instead, Files, Keep a copy, Put it online, Remove.
- **Catalog** (same screen, lower down): every repository ever tried, with Try again, Videos and Forget.
- **Write code** (same screen, lower still): a language list, a code editor, Run, and the printed result.
- **Files and Terminal**: these appear at the very bottom of that screen after pressing a row's button. Files is a list of file names beside an editor with Save.
- **Videos** (its own screen): two tick-boxes, "Today's picks", then every video grouped by repository. Pressing a thumbnail plays it at the top.
- **Put it online**: a small window asking for an address such as name.localhost, then an "Online: name" button on the row.

The old Coolify screens (Projects, Servers, Deployments, Terminal, Security, Notifications, Team, Settings) are all still in the side menu and all still work as addresses.

The main weaknesses: the menu disappears in a narrow window, typed code and pasted addresses are wiped by redraws, the screen stops updating itself in several situations, and a non-programmer faces a wall of buttons and server jargon. Escaping of outside text is the strong point: I found no place where a repository, video or program output can inject markup.

## Done well

- Escaping is consistent. One helper, esc() (ui/lib.ts:3-5), covers & < > " ' and is applied to every outside value I traced on the Try, Catalog and Videos screens: repo, directory, why, licence, note, hint, description, urls, address (app.ts:261-270), video id/title/author/repo (app.ts:202, 334), notes (app.ts:334), file names (app.ts:312), language names and sample code (app.ts:271).
- Program output never goes in as markup: code output and command output use textContent (app.ts:282, 304), toasts use textContent (lib.ts:30), log lines are escaped (app.ts:487, 595), the error screen is escaped (app.ts:873).
- Shared builders escape by default: card titles (app.ts:85), table headings and empty text (app.ts:88-89), modal title and button (lib.ts:140), form fields (lib.ts:116-121), badges (lib.ts:92).
- Video ids are checked on the server as exactly 11 safe characters before they reach the page (src/catalog.ts:80, 87, 122, 131, 185), so the thumbnail and player addresses cannot be bent.
- The player uses youtube-nocookie.com with a narrow allow list and a referrer policy (app.ts:213, 337).
- Outside links open in a new tab with rel=noreferrer (app.ts:261, 263, 267).
- Monaco and xterm are served from the app's own copy, not a CDN (src/web.ts:67-76), and the editor falls back to the plain text box if it cannot load (app.ts:181-195).
- Every changing request must carry a custom header (lib.ts:13; enforced at src/web.ts:429), which blocks other web pages from posting to the app.
- Terminal keystrokes are sent strictly in order (app.ts:514-515) and the terminal, log streams and timers are torn down through one cleanup list.
- Wording on the Try screen is plain and honest about limits (app.ts:227, 265, 325-326).
- The program's Output link is served as plain text, not as a page (src/web.ts:239 with send() at 32-35).

## Findings

### 1. The menu disappears in any window narrower than 1024px

**Severity:** high (held, lowered to medium) · **Where:** `ui/app.css:125`

**What the code says:** app.css:122 hides the sidebar below 1024px. app.css:123 shows the menu button with `.menubtn { display: inline-flex !important; }`, but app.css:125, later in the file and with the same weight, says `.menubtn { display: none !important; }`. The later rule wins, so the button (app.ts:73) is never shown.

**How it goes wrong:** Safari is put side by side with another window on a MacBook (about 720px wide). The side menu and the button that opens it are both gone. Videos, Servers and Settings cannot be reached except by Cmd+K or typing the address. Read from the CSS, not seen in a browser.

**Fix:** Move the line-125 rule above the @media block (or drop its !important). Then check in Safari at 700px.

**Second reader:** The mechanism holds as stated; the severity is overstated. Read from the code only, not seen in Safari.

What I read:
- /Users/alchemy/Projects/coolify-macos/ui/app.css:121-124: inside `@media (max-width: 1023px)` the sidebar gets `display: none` (line 122) and the button gets `.menubtn { display: inline-flex !important; }` (line 123).
- /Users/alchemy/Projects/coolify-macos/ui/app.css:125: `.menubtn { display: none !important; }` sits outside the media block and after it. Same selector, same specificity, both `!important`, so the later rule wins at every width. A media query adds no specificity.
- A grep of ui/app.css for `menubtn` finds only lines 123 and 125, so no other rule rescues it.
- /Users/alchemy/Projects/coolify-macos/ui/app.ts:73 renders the button as `<button class="btn small menubtn" data-drawer>` with no inline style. Line 76 wires the click to toggle `.drawer` on `.shell`, and that handler can never be reached by clicking because the button is never displayed.
- /Users/alchemy/Projects/coolify-macos/src/web.ts:85 loads this stylesheet for the web app.
- `git log -L125,125:ui/app.css` shows line 125 has been there since the first generated commit (20ff578), so the drawer has never worked.

Why medium, not high:
- Nothing is lost or exposed; it is a navigation defect only.
- Widening the window to 1024px or more brings the sidebar back.
- Cmd+K still opens the palette at any width (ui/app.ts:117), and typed addresses work, as the finding itself says.
- It does not block serving other people in the audit's sense.

It is still a real defect: below 1024px there is no visible way to navigate, which a non-developer owner using Safari in a half-screen split would hit.

Not checked: whether individual page bodies carry their own links to other sections, which would soften it further. The fix would be to move line 125 above the media block; I did not make it, as this task is read-only.

### 2. Redrawing the screen wipes what the person typed (code, pasted address)

**Severity:** medium (read once) · **Where:** `ui/app.ts:290`

**What the code says:** Every action ends in a full redraw: app.ts:290 `void act(...).then(() => render())` runs render() whether the action worked or failed; same at 292, 330, 344, 345, 347. tryPage rebuilds the code box from the starter sample every time (app.ts:271 `${esc(langs[0]?.sample ?? '')}`). The 4-second refresh at app.ts:349 only holds back while the cursor is in a field.

**How it goes wrong:** A person writes twenty lines in 'Write code', then clicks elsewhere or presses Wake on a row: the code is replaced by the starter sample. A person pastes a wrong address and presses 'Try it': the error shows for four seconds as a toast and the address box is emptied.

**Fix:** Smallest: redraw only when act() returned true, and keep the code text and chosen language in a variable that tryPage reads back. Better: update only the 'Tried repos' table on refresh instead of the whole screen.

### 3. Opening Terminal or Files destroys the 'Write code' editor and stops the refresh

**Severity:** medium (read once) · **Where:** `ui/app.ts:285`

**What the code says:** app.ts:285 and 311 run `for (const c of cleanup.splice(0)) c();`. That list also holds the Write-code editor's dispose (app.ts:193 `cleanup.push(() => editor.dispose())`) and the refresh timer (app.ts:349). The plain text box under the editor stays hidden (app.ts:188 `area.style.display = 'none'`).

**How it goes wrong:** Press Terminal on any row: the code editor above goes blank (an empty framed box) until the screen is redrawn. Inferred from Monaco's dispose removing its content; not seen in a browser.

**Fix:** Give the Terminal/Files panel its own cleanup list instead of emptying the shared one.

### 4. The screen stops updating itself in several situations

**Severity:** medium (read once) · **Where:** `ui/app.ts:349`

**What the code says:** app.ts:349 sets one 4-second timer, only if a trial is 'building'. If any guard is true when it fires (a terminal or file list is open, or the cursor is in a field), nothing sets the timer again. There is no timer at all when nothing is building, and the live-event list (app.ts:26) has no trial events.

**How it goes wrong:** A repository is being set up; the person opens a terminal on another one. The first stays on 'Working' for ever. A running program that crashes, is put to sleep after idle time, or is stopped for memory still shows 'Running' with a dead Open button until the person reloads.

**Fix:** Use a repeating timer that re-arms itself whatever the guards say, run it whenever any trial is building or running, and refresh only the table. Longer term: send trial state changes over the existing /events stream.

### 5. A trial's program is sent the owner's sign-in cookie when 'Open' is pressed (inferred)

**Severity:** medium (read once) · **Where:** `ui/app.ts:263`

**What the code says:** Open links go to `http://127.0.0.1:<port>/` (src/tryrepo.ts:120, 173; src/native.ts:260-263). The app itself listens on 127.0.0.1 (server.ts:15) and sets `coolify_session=...; HttpOnly; SameSite=Strict; Path=/` with no port scoping (src/web.ts:52). Browsers do not separate cookies by port.

**How it goes wrong:** Inferred from how cookies work, not tested: if the owner uses the app at 127.0.0.1:8389, the browser includes the session cookie in requests to the repository's own server on another port. A hostile program can pass it out through the allowed proxy. Today an outsider cannot reach the app to use it; once the app listens beyond this Mac for other people, a stolen cookie is a full sign-in. The sealed program cannot call the app itself (src/native.ts:127-128).

**Fix:** Serve trials on a different host name from the app (for example the app on localhost and trials on 127.0.0.1, or each trial at name.localhost), or name the cookie with the __Host- prefix and bind sessions to something the trial cannot replay. Test in Safari which cookies reach a trial.

### 6. A terminal that fails to start fails silently

**Severity:** medium (read once) · **Where:** `ui/app.ts:510`

**What the code says:** app.ts:287 `void openTerminal('', null, b.dataset.terminal);` and app.ts:510 awaits the request with no try/catch. There is no page-wide handler for failed promises (grep for unhandledrejection in ui/: none). Keystroke failures are swallowed at app.ts:515 `.catch(() => undefined)`.

**How it goes wrong:** The server answers 'This trial has no terminal' (src/tryrepo.ts:493) or the sign-in has expired: the person sees an empty black box and no message. The created terminal is also never disposed because the cleanup is registered after the failed line (app.ts:519).

**Fix:** Wrap openTerminal in act() so the error shows as a toast, and write the error into the terminal box.

### 7. Two redraws can overlap and the older one can win

**Severity:** medium (read once) · **Where:** `ui/app.ts:833`

**What the code says:** render() is async and has no 'am I still the latest' check (app.ts:833-875). It is started from clicks, the back button, the 600ms debounce (146) and the 4s timer (349). Line 834 has two identical branches, so the `soft` argument does nothing.

**How it goes wrong:** The timer starts a redraw; the person clicks Videos; the Videos screen appears, then the slower Try-screen answer arrives and replaces it while the address bar says /videos. Timers and editors registered by the stale redraw are left behind.

**Fix:** Keep a counter; each render notes its number and returns without touching the page if a newer one has started. Remove the dead `soft` parameter.

### 8. The Mac app's hand-over to 'Put it online' ignores the address the person types, and any link can pre-fill it

**Severity:** medium (read once) · **Where:** `ui/app.ts:230`

**What the code says:** app.ts:294-298 opens the window from `?online=owner/name` in the address. With no uuid, app.ts:230 sends `{ url, online: true }` and not the address field; the server then picks its own (src/tryrepo.ts:86). app.ts:224 `String(t.repo).split('/')[1]!.toLowerCase()` throws if the value has no slash.

**How it goes wrong:** The person changes 'Its address' to something of their own; it is discarded. Separately, any web page (including a tried repository's page) can link to /try?online=someone/repo and the trusted app opens a ready 'Put it online' window for a repository the person never chose; one click downloads and runs it (sealed).

**Fix:** Send the address in the hand-over case (and accept it in startTrial). Show plainly that the request came from outside, and validate the value as owner/name before using it.

### 9. Windows and controls lack what keyboard and screen-reader users need

**Severity:** medium (read once) · **Where:** `ui/lib.ts:137`

**What the code says:** modal() (lib.ts:137-148) has no dialog role, no Escape key, no focus trap, and closes on a backdrop click (line 144), losing typed text. The only aria attributes in the page are aria-hidden on icons (lib.ts:80) and aria-live on toasts (src/web.ts:87). The menu button has an icon and no name (app.ts:73). The address box, language list, file list and note boxes have no label, only placeholders (app.ts:265, 271, 312, 334). Clickable table rows are mouse-only (app.ts:144). Toasts vanish after 4 seconds with no close button (lib.ts:31-38), including errors. Screen titles are a span, not a heading (app.ts:73).

**How it goes wrong:** A slip of the mouse outside the 'Run a command' window discards the command and its output. A long error message is gone before it is read. Contrast was not measured.

**Fix:** Add role=dialog, aria-modal, Escape, focus trap and focus return to modal(); stop closing on backdrop click when a field has been changed; add labels; keep error toasts until dismissed.

### 10. Deleting actions with no question asked, and silent loss of unsaved file edits

**Severity:** medium (read once) · **Where:** `ui/app.ts:347`

**What the code says:** app.ts:347 'Run on the Mac instead' starts a new try and then `ui('DELETE', `/trials/${b.dataset.old}`)` with no confirmation. app.ts:345 'Forget' deletes the catalog entry and its notes at once. app.ts:315 choosing another file replaces the editor text with no check for unsaved changes; pressing Terminal replaces the Files panel (app.ts:286).

**How it goes wrong:** A person edits files in a browser-tab try, presses 'Run on the Mac instead', and the edited copy is removed. A person edits a file, clicks another name in the list, and the edit is gone.

**Fix:** Confirm before the two deletes; track a 'changed' flag in the file editor and ask before switching or closing.

### 11. The old Coolify screens are all still in the menu and reachable

**Severity:** medium (read once) · **Where:** `ui/app.ts:51`

**What the code says:** app.ts:51 `const MACHINE_ONLY = new Set(['/']);` hides only Dashboard when the old engine is off. Projects, Servers, Deployments, Terminal, Security, Notifications, Team and Settings stay (app.ts:34-47), with Projects listed above 'Try a repo'. The router serves every old address whatever the mode (app.ts:851-869), including new-resource tiles for Docker and nine database engines (app.ts:380-383). putOnServer (app.ts:237-256) is never called anywhere. Cmd+K search lists only old things (app.ts:94-101). The file header still says 'Coolify for macOS UI' (app.ts:1).

**How it goes wrong:** A non-programmer opens Projects or Servers and meets environments, build packs, SSH keys, proxies and 'Docker Engine 24+' (app.ts:685), none of which the present product uses. The /terminal screen with no usable server offers an empty list and a Connect button that fails silently.

**Fix:** Hide every old menu entry and refuse the old routes unless the old engine is on; delete putOnServer; make search cover tried repositories and videos.

### 12. One 877-line file of string-built screens with no types and no page tests

**Severity:** medium (read once) · **Where:** `ui/app.ts:263`

**What the code says:** Six lines are over 1,000 characters; line 263 (one table row with all its buttons) is 2,246. 60 uses of `any`. 75 inline style attributes. Handlers are attached afterwards by matching data- attributes (app.ts:284-348), and some by setTimeout after the text is returned (app.ts:442, 470, 501, 529). Safety depends on remembering esc() at each of several hundred insertion points. No file in test/ refers to the page; scripts/prove-*.ts drive it in WebKit (scripts/prove-real.ts:11) but were not run by me.

**How it goes wrong:** A future edit adds one `${t.something}` without esc() inside line 263 and nobody sees it in review; that is a script-injection hole fed by a stranger's repository. The old and new products are interleaved, so removing the old part is risky.

**Fix:** Split into files per screen (try, videos, old). Type the server's answers. Replace raw strings with a small tagged template that escapes by default, so forgetting is safe. Add a test that feeds `<img onerror>` in every outside field and checks the page.

### 13. A non-programmer gets lost in several places on the Try screen

**Severity:** medium (read once) · **Where:** `ui/app.ts:263`

**What the code says:** Up to about thirteen same-sized buttons per row (app.ts:263). Files and Terminal open at the bottom of a long screen below Catalog and Write code (app.ts:272, 286, 312). 'Start with a command' mentions $PORT and $HOST (app.ts:320). The Database window names DATABASE_URL, SQLITE_PATH and a sqlite3 command (app.ts:325-326). Put-it-online says the app 'has to be started listening beyond this Mac, and the address has to point at this Mac; neither is done for you' (app.ts:227). First run says 'Create the root user ... owns this instance and its root team' (app.ts:122-123). The sidebar shows team name and role (app.ts:68). 'Try it' shows no sign of work in progress (app.ts:290). Try a repo, Videos and Deployments share one icon (app.ts:38-41).

**How it goes wrong:** The person presses 'Try it' and nothing visibly happens for the seconds the server spends asking GitHub; presses again. Later they press Terminal and see nothing change because the terminal appeared off-screen at the bottom (only Files scrolls into view, app.ts:317).

**Fix:** Show one main button per row (Open, or Wake) and put the rest under 'More'. Open Files/Terminal directly under the row or scroll to them. Disable 'Try it' and show 'Working' while the request runs. Move the technical windows behind an 'Advanced' choice. Give Catalog and Write code their own menu entries.

### 14. Videos screen: saved notes are not shown, the player cannot be closed, thumbnails contact Google on view

**Severity:** low (read once) · **Where:** `ui/app.ts:200`

**What the code says:** The server sends `notes` (src/web.ts:259) but videosPage never uses them (app.ts:199-216); notes are only visible in the per-repository window (app.ts:334). The player is written into the top of the screen with no close control (app.ts:213). Thumbnails load from i.ytimg.com as soon as the screen is drawn (app.ts:202), before anything is pressed. Tiles show the repository, not the channel name. The frame's title is the fixed word 'Video'.

**How it goes wrong:** A person writes notes under videos and cannot find them on the Videos screen. The no-cookie player is used, yet Google still sees each visit through the thumbnails.

**Fix:** Show notes and channel under each tile; add a close button; use the video's title as the frame title; consider fetching thumbnails through the app.

### 15. The editor's colours can disagree with the chosen theme

**Severity:** low (read once) · **Where:** `ui/app.ts:190`

**What the code says:** app.ts:190 `theme: matchMedia('(prefers-color-scheme: dark)').matches || document.documentElement.dataset.theme === 'dark' ? 'vs-dark' : 'vs'` and the Theme switch (app.ts:75) does not tell the editor.

**How it goes wrong:** The Mac is in dark mode and the person picks the light theme: the page is light and the editor stays dark.

**Fix:** Use only the page's data-theme value, and call monaco.editor.setTheme when Theme is pressed.

### 16. A few values go into the page without escaping (server-made today, so not exploitable as read)

**Severity:** low (read once) · **Where:** `ui/app.ts:366`

**What the code says:** Ids and address parts used raw inside attributes: app.ts:364-370 (`data-href="${base}/application/${a.uuid}"`, `href="${base}/new"` where base comes from the address bar), 734 (`r.type`), 799-800 (`t.id`, `m.id`). Numbers used raw: 269 (`c.times`), 702 (`d.local`, `d.port`), 708 (`e.port`). Link targets are escaped but their scheme is not checked: 263 (`href="${esc(u)}"`), 584 and 651 (`a.fqdn`).

**How it goes wrong:** None found today: the browser percent-encodes quotes in the path, the ids are made by the server, and trial urls are always built as http://127.0.0.1:port/ (src/tryrepo.ts:120, 173). It becomes a hole if any of these ever carries outside text, or a javascript: address is saved as a domain in the old screens.

**Fix:** Escape them anyway and allow only http/https in link targets.

### 17. No content-security policy on the page

**Severity:** low (read once) · **Where:** `src/web.ts:84`

**What the code says:** The page shell (src/web.ts:84-87) and send() (src/web.ts:32-35) set no Content-Security-Policy, no X-Frame-Options and no nosniff header; grep for these in server.ts and src/ found nothing. The shell includes an inline script (line 86).

**How it goes wrong:** If one escape is ever missed, nothing else stops injected script from using the signed-in session (terminal, file writes, run code). Another page could also frame the app.

**Fix:** Send a policy allowing scripts only from the app itself, frames only from youtube-nocookie.com, images from self and i.ytimg.com, plus frame-ancestors 'none' and nosniff. Move the inline theme script to a file.

### 18. Small leftovers

**Severity:** low (read once) · **Where:** `ui/app.ts:435`

**What the code says:** app.ts:435 adds a one-time document click listener on every redraw, so the split-button menu stops closing on an outside click after the first click. app.ts:95, 102 unused `envs`. lib.ts:125, 133 unused `spec`. app.css:29, 42 `.collapsed` is never set by any code. app.ts:187 has a confused condition that always yields the same result. The live-event connection (app.ts:25) is never closed on sign-out. A failed Monaco creation after app.ts:188 would leave the text box hidden (inferred).

**How it goes wrong:** Mostly dead weight that makes the file harder to read; the menu one is a visible glitch on the old screens.

**Fix:** Remove the dead code; bind the outside-click listener once.

## What to do, in order

1. Fix the menu button rule in app.css (line 125) and check the page in Safari at 700px wide.
2. Stop redraws from destroying typed text: redraw only on success, keep the code and address across redraws, and refresh only the Tried-repos table.
3. Give the Terminal/Files panel its own cleanup so it no longer kills the Write-code editor and the refresh timer.
4. Make the refresh a self-re-arming timer that runs while anything is building or running, then move trial state onto the existing /events stream.
5. Add a 'latest render wins' counter to render() and remove the dead soft parameter.
6. Show errors where they happen: wrap openTerminal in act(), keep error toasts until dismissed, show 'Working' on Try it.
7. Separate the cookie from trial pages (different host name for trials, or a __Host- cookie) and test in Safari what a trial receives.
8. Send the typed address in the Mac-app hand-over and validate the ?online= value.
9. Hide and refuse all old Coolify screens unless the old engine is on; delete putOnServer; make Cmd+K search repositories and videos.
10. Cut each row to one main button plus 'More'; give Catalog, Write code and Files their own places; move $PORT, DATABASE_URL and similar behind 'Advanced'.
11. Make modal() a proper dialog (role, Escape, focus trap, no accidental backdrop close) and label every field.
12. Confirm 'Run on the Mac instead' and 'Forget'; warn on unsaved file edits.
13. Add a content-security policy, frame-ancestors 'none' and nosniff.
14. Split app.ts per screen, type the server answers, and switch to a template helper that escapes by default; add a WebKit test that plants markup in every outside field.

## Not checked

- Nothing was run: no browser, no Safari/WebKit, no tests, no server. The narrow-window, editor-blanking and cookie findings are from reading code and are marked where inferred.
- Colour contrast was not measured.
- The native Swift app's screens (native/Sources/Coolimac) were not part of this area.
- Whether the proxy really refuses local addresses (src/egress.ts) was only skimmed, not verified.
- How xterm 5.5.0 treats hostile escape sequences in program output (for example clipboard or title sequences) was not tested; only that no link or clipboard add-on is loaded by the page (app.ts:507-509).
- Monaco 0.52.2 internals (what dispose leaves behind, which element takes focus) were not read.
- The scripts/prove-*.ts and scripts/ui-check.ts page checks were not read in full or run, so I cannot say what they cover.
- The server routes behind the old Coolify screens (src/api.ts) were not audited here.
- Whether the 'why', 'hint' and 'note' texts are length-limited on the server was not checked; on the page they are escaped.
- ui/favicon.svg was not opened.
