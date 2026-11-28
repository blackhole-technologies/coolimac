# Audit of 28 November 2026 — Reliability, performance and data safety of the TypeScript app (src/tryrepo.ts, src/native.ts, src/store.ts, src/catalog.ts, src/web.ts, src/status.ts, src/egress.ts, server.ts)

Read by one background reader, from the code and files, with nothing run unless it says so. A finding marked "held" was read again by a second reader who tried to knock it down; "lowered" and "not upheld" are that reader's verdicts. Findings without a mark were read once.

**Grade as it stood:** D+ as an always-on server (C+ as a single-user local tool): the record store and the path checks are sound, but there are verified ways for one repository to crash the app, nothing restarts it, sealed programs are orphaned on any unclean exit, disk and logs are unbounded, and the catalog can be wiped by a partial write.

## What this area is

This is the part of Coolimac that runs all the time: one Node program (server.ts) that answers the browser, downloads a repository, starts it inside the macOS seal, watches it, and keeps "online" ones running.

How it works, as read in the code: everything happens on one thread in one process. Account and trial records are kept in a small SQLite database, held in memory and written through on each change. The catalog, the daily video picks and the video settings are three separate JSON files that are rewritten whole each time. Each trial has its own folder holding the downloaded files, everything its installer fetched, and one output.log that is only ever added to. What is running right now (the "live" list), who is logged in, open terminals and restart counts exist only in memory.

What that means in practice. For one person trying a handful of repositories on their own Mac it is a reasonable design, and the record store is solid. As an always-on server it is not dependable yet, for five reasons I verified by reading:
1. Nothing restarts the app if it dies, and several ordinary events can kill it (one is a repository that merely has a folder called "readme").
2. When the app dies any way other than a clean Ctrl-C or stop signal, the sealed programs it started keep running with nobody watching them, and the app has no record of them when it comes back.
3. Nothing limits disk: logs grow for ever, trial folders are never cleaned up automatically, and a repository can fill the disk.
4. The catalog file can be emptied by a crash or a full disk at the wrong moment, taking the owner's video notes with it.
5. The watching is done by starting two small system programs (lsof and ps) per running trial every five seconds, each of which freezes the whole app while it runs. That is fine for ten trials and not for fifty or two hundred.

The keep-alive for online trials also has a hole: a program that fails while starting again is marked failed and is not retried, and cannot be woken by hand.

There is almost no logging: three start-up lines and server errors go to the console; nothing is written to a file and there is no page showing the owner what is running, how much memory and disk is used, or what restarted.

How I checked: I read all eight files in full in the working tree (which has uncommitted changes from the other session, so line numbers are as of that reading), plus the parts of context.ts, bootstrap.ts, relay.ts, shell.ts, api.ts and types.ts they depend on. I ran nothing. Node's own documentation was read today for the three Node features mentioned. Timings for lsof and ps are estimates, not measurements.

## Done well

- src/store.ts (whole file, 169 lines): one small typed store on SQLite with WAL, every write synchronous and written through, and tx() that rolls back and reloads memory on error (136-151). Trial records survive a crash. Keep this and move the JSON files into it.
- Stale-handler guard in src/tryrepo.ts: stop() removes the trial from `live` before killing (504-510), and the timer and exit handler both check `live.get(trialId)?.run !== started` (214, 237), so an old program's exit cannot overwrite a newer run's state.
- wakeTrial sets state 'building' before its first await (tryrepo.ts:455-466), so a second wake of the same trial is refused with 409 instead of starting twice.
- Path containment is done with realpath and a prefix check everywhere a path comes from outside: projectOf (tryrepo.ts:95-100), trialFile (391-400), servePage (native.ts:52-59), projectFolder (native.ts:219-223), and removeNativeDir only removes a direct child of the app's own folder with a checked id (native.ts:21, 313-315).
- sealProfile (native.ts:109-130) and sealedEnv (137-156) are pure functions that return a string and a map: easy to test and to read, with the limits of the seal stated in the comment.
- Bounded in-memory buffers where they exist: egress log capped at 200 (egress.ts:11-16), terminal buffer capped at 500 chunks (web.ts:100), metrics capped at 24 h (status.ts:84-91), request bodies capped at 10 MB (api.ts:591).
- Outgoing fetches to GitHub and YouTube all carry a timeout (tryrepo.ts:41, native.ts:33, catalog.ts:175, 184, 227), and the Claude judge is killed after 180 s (catalog.ts:207).
- settleTrialsAtStart (tryrepo.ts:527-536) corrects every record left as running or building by a previous process, and starts online ones again.
- package-lock.json is present and playwright is pinned exactly and only used by scripts/ (dev dependency).

## Findings

### 1. A repository with a folder named 'readme' (or a README that is a link to a device) crashes the whole app

**Severity:** critical (held, lowered to high) · **Where:** `src/tryrepo.ts:130`

**What the code says:** tryrepo.ts:130 `void findVideos(project, ...).then((videos) => { if (videos.length) setTrial(trial.id, { videos }); });` has no .catch. catalog.ts:91-95 videoIds(): names matching /^readme(\.[a-z-]+)?(\.md|\.rst|\.txt)?$/i are passed to `readFileSync(p, 'utf8')` after only `existsSync(p)`; that call is not inside a try. No 'unhandledRejection' or 'uncaughtException' handler exists in server.ts, src/ or bin/ (grep, no matches).

**How it goes wrong:** Verified by reading: a repository whose top folder contains a directory called `readme` or `README` makes readFileSync throw EISDIR inside the async findVideos, which becomes a rejected promise nobody catches. Node's default for that is to end the process (inferred from Node's documented default, not run here). Every trial of every user stops being watched, everything online goes down, and the sealed programs are orphaned (see the next finding). Inferred, not tested: a README that is a symbolic link to /dev/zero would make the same unsandboxed readFileSync read on the app's only thread until it runs out of memory. Git can store such links. The same line also crashes the app if setTrial throws inside the .then (for example catalog.json cannot be written).

**Fix:** Smallest: add `.catch(() => undefined)` at tryrepo.ts:130; in videoIds use lstatSync and skip anything that is not a regular file, and wrap the read in try. Long-term: install process.on('unhandledRejection') and ('uncaughtException') handlers in server.ts that log to a file and do a clean shutdown (kill all sealed programs) before exiting, and run the app under launchd so it is started again.

**Second reader:** The mechanism holds as stated, by reading only (nothing was run, per the read-only rule); I put the severity at high rather than critical.

What I read in /Users/alchemy/Projects/coolify-macos:

- **Uncaught promise:** src/tryrepo.ts:130 is `void findVideos(...).then((videos) => { if (videos.length) setTrial(trial.id, { videos }); });` with no `.catch` and no second argument to `.then`. The `.catch` at tryrepo.ts:88 on `run(trial, ref)` does not cover it, because this promise is detached with `void` and never awaited.
- **Unguarded read:** src/catalog.ts:89-98 `videoIds()` wraps only `readdirSync` in a try (line 91). Line 95 calls `readFileSync(p, 'utf8')` after only `existsSync(p)` (line 94), with no try and no check that the entry is a regular file. `existsSync` is true for a directory and follows symbolic links.
- **Throw becomes a rejection:** src/catalog.ts:223 calls `videoIds(dir)` as the first statement of the async `findVideos`, outside the try at 226-231, so a throw rejects the returned promise.
- **Trigger:** the name pattern at catalog.ts:91 matches a directory called `readme`, `README` or `README.md`. Line 130 runs for every trial straight after download, before `detect`, so every pasted repository reaches it.
- **No safety net:** grep for `unhandledRejection`, `uncaughtException` and `process.on(` across server.ts, src, bin and scripts finds only SIGINT/SIGTERM handlers (server.ts:44-45, bin/coolify.ts:56-57). The start command is plain `node server.ts` (package.json:11), engines node >=24.15 (package.json:8), and I found no `--unhandled-rejections` flag. Node's default there is to end the process on an unhandled rejection; this is from Node's documented behaviour, not run.
- **No restart:** bin/coolify.ts:58 exits when the child exits; it does not start it again.
- **Orphans plausible:** sealed programs are spawned `detached: true` (src/native.ts:240), and a crash skips `shutdown()` (server.ts:36-43), which is the only place I saw `stopAllTrials()` called on exit.
- **Symbolic links survive download:** src/native.ts:37 extracts with `/usr/bin/tar -xzf` and no link filtering, and I found no `lstat` or `isSymbolicLink` check in src/tryrepo.ts or src/native.ts. So the unsandboxed server process would follow a README link. The /dev/zero memory exhaustion remains inferred, as the reviewer said.
- **Second crash path:** `setTrial` (tryrepo.ts:65-75) calls `store.update` and `remember()` with no try, so a throw inside the `.then` at line 130 is equally unhandled.

Why high and not critical: what is shown is a denial of service that one hostile (or merely unusual) repository can cause for everyone using the app. Nothing in this path writes or leaks outside the trial folder. A README linked to a private file would be read, but only 11-character YouTube ids are taken from it (catalog.ts:87, 95). No data loss is shown. Under the task's own definition of critical that is not met; it is a real defect that blocks serving other people.

Not checked: the native Swift app's own code path (native/Sources/Coolimac), and whether any outside supervisor restarts the server.

### 2. catalog.json, picks.json and video-settings.json are rewritten in place; a partial write is read as empty and then saved over

**Severity:** critical (held, lowered to high) · **Where:** `src/catalog.ts:61`

**What the code says:** catalog.ts:61 `function load() { try { return JSON.parse(readFileSync(file(), 'utf8')) } catch { return []; } }`; :62 `writeFileSync(file(), JSON.stringify(all, null, 1))`; remember() at :66-74 does load-change-save on every setTrial that carries state, videos or why (tryrepo.ts:74). Same pattern for settings at :43-54 and picks at :254-272.

**How it goes wrong:** writeFileSync empties the file before writing. If the app is killed, the Mac loses power, or the disk is full at that moment, catalog.json is left empty or cut short. The next load() returns [] without any error, and the next remember() saves a catalog holding one entry. Every remembered repository and all the owner's video notes (setNote, :77-84) are gone with no warning. A full disk is something a repository can cause (see the disk finding). Writes happen many times per trial, so the window is hit often. Also, a failed write throws out of setTrial; when that happens inside the 5-second timer or an exit handler (tryrepo.ts:213-254) it is an uncaught exception and ends the process (inferred from Node defaults).

**Fix:** Smallest: one helper `writeJsonAtomic(path, value)` that writes to `path.tmp`, fsyncs, then renames; and make load() distinguish 'file missing' (empty) from 'file unreadable' (throw, keep the bad file as .corrupt, do not save over it). Better: move catalog, picks and settings into the existing SQLite store as three more kinds; it already gives atomic writes and is in memory, which also removes the repeated file reads.

**Second reader:** The mechanism holds as stated; the severity and the "hit often" claim are overstated. Checked by reading the code only; nothing was run.

**Confirmed in /Users/alchemy/Projects/coolify-macos/src/catalog.ts**
- Line 61: `load()` returns `[]` on any read or parse error, so a missing, empty or cut-short catalog.json looks the same as an empty catalog, with no log line and no backup.
- Line 62: `save()` is a plain `writeFileSync` onto the live file, with no temp-file-then-rename and no fsync. No `renameSync` appears in the file.
- Lines 66-74 (`remember`), 77-84 (`setNote`) and 85 (`forget`) all do load, change, save. After a bad read, the next `remember()` writes a catalog holding one entry, and every other entry and its `notes` are gone.
- Lines 43-54 (video-settings.json) and 254-272 (picks.json, written at 272) follow the same pattern.
- The notes exist only in catalog.json (`CatalogEntry.notes`, line 17). The trials themselves live in SQLite (/Users/alchemy/Projects/coolify-macos/src/store.ts:1-22), so the loss is the catalog list and the owner's video notes, not the trial rows.

**Confirmed in /Users/alchemy/Projects/coolify-macos/src/tryrepo.ts**
- Line 74: `setTrial` calls `remember()` on every patch carrying state, videos or why; line 87 calls it at start.
- `setTrial` runs with no try/catch inside the 5-second `setInterval` (lines 213-233) and the child `'exit'` handler (lines 235-254).
- A grep for `uncaughtException` and `unhandledRejection` over server.ts, src, ui and scripts found nothing. A throwing `writeFileSync` there would therefore end the process by Node's default; that last step is inferred, not run.

**Overstated**
- "The window is hit often" is not supported. The file is small and written synchronously, so a kill landing mid-write is unlikely; several writes per trial is not a wide window.
- The realistic triggers are a full disk (truncate succeeds, write fails) and power loss with no fsync. A grep for ENOSPC, statfs and disk-limit code in src and server.ts found none, but I did not verify the separate disk finding that a repository can fill the disk.
- The data lost is limited to the catalog list, video notes, daily picks and two settings. Nothing outside the app's data folder is touched, and a hostile repository cannot aim at it except through disk-full.

**Severity**
High, not critical: real silent loss of the owner's notes, but only on an uncommon trigger and limited in scope.

### 3. Sealed programs outlive the app on any unclean exit and are never found again

**Severity:** high (read once) · **Where:** `src/native.ts:240`

**What the code says:** native.ts:240 spawns with `detached: true` (own process group and session). The only record of what is running is the in-memory map `live` (tryrepo.ts:53). The Trial type (types.ts:353-375) has no pid field and no pid is written anywhere. server.ts:44-45 handles only SIGINT and SIGTERM. settleTrialsAtStart (tryrepo.ts:527-536) only rewrites records; it kills nothing.

**How it goes wrong:** The app is killed with SIGKILL, crashes (see the first finding), gets SIGHUP when a Terminal window is closed, or the Mac's memory pressure kills it. Every sealed program keeps running in its own session with no memory guard, no sleep rule and no owner. On restart each online trial is started a second time on a new port; the old copy still holds its port, its SQLite file and its memory. A program that insists on its own port then fails with 'address already in use' against its own orphan. Nothing ever stops the orphans except a reboot. (Inferred: orphans that print may die on the broken pipe; quiet ones do not.)

**Fix:** Smallest: write the process-group id into the trial record (store.update) when a program starts, clear it when it stops, and in settleTrialsAtStart kill every recorded group before doing anything else. Add SIGHUP to the handled signals. Long-term: also sweep at start for any process whose command line is `sandbox-exec -f <dataDir>/native/...` and kill it.

### 4. stopRun, the memory limit and the port check only see one process group, which a program can leave

**Severity:** high (read once) · **Where:** `src/native.ts:309`

**What the code says:** native.ts:309 `process.kill(-run.child.pid, 'SIGKILL')`; :273 lsof `-g <pid>`; :288 `ps -o rss= -g <pid>`. The seal profile starts with `(allow default)` (native.ts:116) and has no rule about new sessions or groups.

**How it goes wrong:** A program (hostile, or any ordinary tool that starts a detached helper) calls setsid or spawns a child with a new process group. That child is not killed by Stop, Remove, sleeping, the memory limit or app shutdown, and its memory is not counted. It stays inside the seal but runs for ever, with network through the proxy while the app is up. Removing the trial deletes the folder under it and leaves the process. Verified by reading; not run.

**Fix:** Smallest: before killing, collect every pid whose parent chain or whose sandbox profile path leads to this trial (ps -axo pid,ppid,pgid,command once, matched on the trial's seal.sb path) and kill them all; use the same list for memory and ports. That one shared `ps` call per tick also replaces the per-trial calls in the blocking finding.

### 5. runOnce, runCode and database seeding leave background children running and are not stopped at shutdown

**Severity:** high (read once) · **Where:** `src/tryrepo.ts:330`

**What the code says:** tryrepo.ts:323-339 limited(): stopRun is called only when `stopped` is set (:334). On a normal exit of the shell nothing kills the group. These runs are never put in `live`, so stopAllTrials (:521-524) does not see them. runCode removes the folder in `finally` (:450).

**How it goes wrong:** 'Write code and run it' with code that starts something in the background and returns (one line in any language). The shell exits with 0, the folder is removed, and the background process keeps running sealed with no time or memory limit, every time it is done. If the app is stopped during a run, the run is orphaned and its scratch folder is left behind, because nothing sweeps `native/scratch*` at start.

**Fix:** Call stopRun(started) unconditionally after the loop in limited(); register the run in a set that stopAllTrials also kills; at start, remove `scratch*` folders.

### 6. The keep-alive for online trials gives up permanently in two ordinary cases, and a failed trial cannot be woken

**Severity:** high (read once) · **Where:** `src/tryrepo.ts:206`

**What the code says:** The restart rule lives only in the exit handler registered by watch() (tryrepo.ts:235-254), and watch() is called only once a port answers (:174). A program that exits during start-up goes through bringUp's end (:200-207) and is set to 'failed' with no retry. wakeTrial without a command refuses any state other than asleep or exited (:459). After five restarts in ten minutes the trial is set to 'exited' and nothing retries later (:244-251). At :247 the retry is `wakeTrial(...).catch(() => undefined)`: a failure there is discarded. wakeTrial sets 'building' (:466) before `await startProgram` (:467) with no try around it.

**How it goes wrong:** An online site crashes; on the automatic restart it exits early once (its port is still held, a lock file, the network is down for a minute). It is marked failed, the front door answers 503 'started again by itself; try again shortly' (web.ts:408) for ever, and pressing Wake gives 'It is not asleep.' Only restarting the whole app or starting it with a typed command brings it back. Separately, if startProgram throws during an automatic restart the trial stays 'building' for ever with the error thrown away. putOnline on a failed trial marks it online (:278) and then throws 409 from wakeTrial (:279), leaving it online and down.

**Fix:** One supervisor function per online trial that owns the whole cycle: start, wait for the port, watch, and on any ending (exit during start, exit while running, start error) schedule the next attempt with growing delay (2 s, 10 s, 1 min, 5 min, then every 5 min) without ever giving up, recording each attempt. Allow wake from 'failed'. Wrap wakeTrial's startProgram in try/catch that sets 'failed' with the reason.

### 7. No limit on disk: output.log is never trimmed, trial folders are never cleaned, shared stores never shrink

**Severity:** high (read once) · **Where:** `src/native.ts:241`

**What the code says:** native.ts:235 creates output.log only if missing and :241 `appendFileSync(log, b)` adds to it for the life of the trial, across every restart. The seal allows writing anywhere under the trial folder with no size rule (native.ts:121). Each trial folder holds src, home, tmp and cache with its own npm, pnpm, pip, uv, Go and Cargo caches (native.ts:144-150). Folders of failed, exited and asleep trials are kept until the owner removes them. removeNativeDir swallows a failed delete with the comment 'it is removed at the next start' (native.ts:318) but no code in src/ lists the native folder at start (grep for readdirSync and for 'native': none). packages/ and pythons/ (native.ts:200-202) have no pruning code (src/tab/server.ts removes only its temporary folder, :230-232).

**How it goes wrong:** An online program that logs each request runs for weeks: output.log reaches gigabytes. A repository whose program prints or writes in a loop fills the disk in minutes; nothing measures folder size. A full disk then breaks SQLite writes and empties catalog.json (see that finding), and affects the rest of the Mac. Fifty tried Node repositories at a few hundred MB each (typical for node_modules; not measured here) is tens of GB that only manual removal frees. A removal that fails half-way leaves a folder with no record that nothing will ever delete.

**Fix:** Smallest set: (1) cap output.log, for example keep the last 5 MB by rotating to output.log.1 when it passes the cap, and write through one open append stream instead of appendFileSync; (2) a ten-minute job that measures each trial folder with `du` run asynchronously and stops any trial over a set size, and shows total use and free space; (3) at start, delete folders under native/ that have no trial record; (4) an age rule for trials that are not online (remove install caches after N days asleep).

### 8. Blocking system calls and whole-log reads on the one thread, per trial, on timers

**Severity:** high (read once) · **Where:** `src/tryrepo.ts:213`

**What the code says:** watch() runs every 5 s per running trial (tryrepo.ts:213-233) and calls inUse() = spawnSync lsof (:297-299) and memoryMb() = spawnSync ps (native.ts:286-290). The lsof call is made even for online trials, whose answer is not needed, because of the order in `(port && inUse(port)) || ...online` (:219). bringUp runs every second per starting trial for up to 30 minutes and calls listeningPorts = spawnSync lsof every third second (:170), reads the whole log every tenth second (:181) and the whole log again every fifth (:190, then keeps 6000 characters). lastLines reads the whole log (native.ts:304). trialOutput reads the whole log to return the last 200000 characters (:487). limited() reads the whole log just to learn its length (:325) and again afterwards (:337). appendFileSync is called for every chunk of program output (native.ts:241). settleTrialsAtStart starts every online trial at the same 800 ms mark (:532).

**How it goes wrong:** Each spawnSync freezes the web server, the front door, the proxy and every other trial until the child returns. Estimate, not measured: lsof and ps cost roughly 20-100 ms each on macOS. 10 running trials: about 20 calls per 5 s, unnoticeable. 50: about 100 calls per 5 s, the app is frozen for a large share of every 5 seconds and pages served through the front door stutter. 200: the thread cannot keep up; timers pile up and health checks time out. Whole-log reads make this worse as logs grow: a 1 GB log is read in full each time someone opens Output, and past roughly 512 MB the utf8 read throws (caught at :487 as '(no output)', not caught at :325, so Run fails with a 500).

**Fix:** One shared sampler instead of per-trial timers: every 5 s run `ps -axo pid,ppid,pgid,rss,command` once and `lsof -nP -iTCP -F` once, both with async execFile, and hand each trial its slice. Read log tails with open + read at (size - N) instead of readFileSync; use statSync(log).size for the length. Stagger start-up wakes (one every few seconds).

### 9. No memory limit while installing or starting, no CPU limit, no cap on how many trials run

**Severity:** high (read once) · **Where:** `src/tryrepo.ts:227`

**What the code says:** The memory check exists only in watch() (tryrepo.ts:227-232), reached after a port answers, and in limited() (:333). finished() (:103-113, used for installs up to 1800 s) and bringUp (:162-208, up to 1800 s) never call memoryMb. The limit is 4096 MB per trial by default (native.ts:293-296). startTrial (:79-90) has no count or queue. Nothing in these files limits CPU.

**How it goes wrong:** An install script or a start command that never opens a port can take all memory for up to 30 minutes. Four well-behaved trials at the limit use 16 GB. Several people pasting addresses at once start that many installs at once. On a Mac mini the app itself is then the likely victim of memory pressure, which leads to the orphan finding.

**Fix:** Apply the memory check from the first moment a program is started (the shared sampler above makes this free). Add a small queue: at most N installs at once and a total memory budget across trials, with the rest waiting in 'building: queued'.

### 10. Nothing restarts the app, and there is no log file, health view or record of restarts

**Severity:** high (read once) · **Where:** `server.ts:35`

**What the code says:** No launchd, LaunchAgent or KeepAlive text in src, server.ts, bin, native/Sources or scripts (grep, no matches). package.json start is `node server.ts`. Console output in the files reviewed is three start-up lines (server.ts:29-32) and `console.error(e)` for 500s (web.ts:447). /api/health returns OK whenever migrations are done (web.ts:412-415), regardless of trials. The egress log is 200 entries in memory (egress.ts:11-17). Counts of empty or comment-only catch blocks: tryrepo.ts 8, native.ts 7, catalog.ts 11, status.ts 3 (grep for `catch {`).

**How it goes wrong:** The app dies at 3 a.m.; everything online is down until the owner notices and starts it by hand. Afterwards there is nothing to read: no file says why it died, which trial restarted how often, or what failed in a swallowed catch. The owner, who cannot read code, has no page that says 'these are running, this much memory and disk, these restarted'.

**Fix:** A launchd agent (KeepAlive, RunAtLoad, stdout and stderr to a file in the data folder) is the single most valuable change. Add one `log(event, fields)` function that appends a JSON line to a size-capped file, call it from every state change in setTrial, every restart, every swallowed catch that matters, and the crash handlers. Add a /ui/health page fed by the shared sampler: per trial state, memory, disk, restarts, last error; totals; free disk.

### 11. Front door and proxy connections have no timeouts or cleanup on abort

**Severity:** medium (read once) · **Where:** `src/web.ts:400`

**What the code says:** web.ts:400-405: httpRequest to the program with no timeout; the client going away does not destroy the upstream request. web.ts:455-460 (upgrade): no 'close' handlers, only 'error'. egress.ts:43 and :59 `connect(...)` with no connect timeout or idle timeout.

**How it goes wrong:** An online program that accepts a connection and never answers holds the visitor's request and a socket for ever. Many such requests accumulate sockets in the app. A sealed program can open many tunnels through the proxy that never close.

**Fix:** Set a timeout on the upstream request (for example 60 s to first byte) answering 504; destroy upstream on `res` close and the reverse; add `socket.on('close')` both ways in the upgrade path; setTimeout on proxy sockets and a cap on tunnels per trial.

### 12. Logins are held only in memory and never expire

**Severity:** medium (read once) · **Where:** `src/web.ts:29`

**What the code says:** web.ts:29 `const sessions = new Map<string, { userId: number; created: number }>()`; `created` is stored (:51) and never read; entries are removed only on logout (:159). The cookie lasts 30 days (:52).

**How it goes wrong:** Every restart of the app logs everyone out, which on a supervised always-on server means after every crash or update. In the other direction, a session id that was ever issued stays valid for as long as the process runs, beyond the cookie's 30 days, and the map only grows.

**Fix:** Keep sessions as a kind in the store with an expiry, checked in sessionUser and pruned hourly.

### 13. A terminal that is opened and never streamed, or belongs to a removed trial, is never closed

**Severity:** medium (read once) · **Where:** `src/web.ts:316`

**What the code says:** The only code that kills an idle terminal is in the stream's close handler (web.ts:316). startTrialTerminal (:107-115) sets no timer. removeTrial (tryrepo.ts:513-518) and stopAllTrials (:521-524) do not touch `terms`.

**How it goes wrong:** A POST to /ui/terminal that is not followed by opening the stream leaves a sealed shell running until the app exits. Removing a trial while its terminal tab is open leaves the shell, and anything started from it, running in a deleted folder.

**Fix:** Start the 30 s no-listener timer when the terminal is created; record the trial id on Term and kill its terminals in removeTrial; kill all terminals in shutdown.

### 14. Small races between remove and run

**Severity:** medium (read once) · **Where:** `src/tryrepo.ts:168`

**What the code says:** bringUp, when the trial was removed: `stopRun(started); return;` (tryrepo.ts:168) leaves the entry in `live`. run() sets `live` after `await startProgram` without re-checking alive (:145-146). removeTrial kills with SIGKILL and deletes the folder in the same tick (:515-516); a failed delete is swallowed (native.ts:318). limited() appends to the same output.log as a running server and returns everything written after its start offset (:325, :337). `restarts` (:259) is never cleared for removed trials.

**How it goes wrong:** Removing a trial during install can leave a half-deleted folder with no record (processes are still exiting while files are being removed), and nothing cleans it later. A Run command on a running server returns the server's own log lines mixed into the command's output. The stale `live` entries and `restarts` entries are small leaks.

**Fix:** In removeTrial: kill, wait for the child's exit event (with a short timeout), then delete, then delete the record; if the delete fails, keep a 'to delete' mark for the start-up sweep. Give one-off runs their own log file. Delete from `live` and `restarts` on every exit path.

### 15. Settings and catalog files are read and parsed again for every item on every request

**Severity:** medium (read once) · **Where:** `src/catalog.ts:75`

**What the code says:** catalogOf (catalog.ts:75) calls forThisMac per entry, which calls showsOtherSystems, which reads and parses video-settings.json each time (:35-37, :56-58). trialsOf does the same per trial plus an existsSync for the database (tryrepo.ts:473-476). The /ui/videos handler (web.ts:259) calls picksOf, feedOf and catalogOf, each of which loads catalog.json again (:246-257).

**How it goes wrong:** With 200 catalog entries one visit to the videos page does about 600 synchronous file reads and three parses of the whole catalog on the one thread; the trials list, which the page reloads every 4 s while anything is building (ui/app.ts:349), does one read per trial.

**Fix:** Disappears if these three files move into the store. Otherwise read the setting once per request and pass it down.

### 16. Name-lookup cache in the proxy grows without limit

**Severity:** low (read once) · **Where:** `src/relay.ts:62`

**What the code says:** relay.ts:62-72: `looked` gets an entry per resolved host; entries are replaced after 60 s only if asked again and are never deleted (grep for looked.delete or looked.clear: none).

**How it goes wrong:** A sealed program that asks for many distinct resolvable names (a wildcard domain it controls) grows the app's memory for as long as the app runs.

**Fix:** Cap the map (for example 2000 entries, drop the oldest) or sweep entries older than a minute on a timer.

### 17. Dependency and platform risk

**Severity:** medium (read once) · **Where:** `package.json:7`

**What the code says:** package.json:7-9 requires node >=24.15 and runs .ts source directly (`node server.ts`). src/store.ts:4 uses node:sqlite. web.ts:5 and :63 use `stripTypeScriptTypes` from node:module to serve ui/*.ts. node-pty ^1.1.0 (installed 1.1.0) is a native module; shell.ts:85-89 has to chmod its spawn-helper at run time. esbuild ^0.25.12, monaco-editor ^0.52.2 and xterm are caret ranges; a lock file exists. Checked today on nodejs.org (v24 docs): type stripping is 'stable' since v24.12.0; node:sqlite is 'Stability 1.2 - Release candidate' since v24.15.0; module.stripTypeScriptTypes is 'Stability 1.2 - Release candidate'.

**How it goes wrong:** The database the whole app depends on and the function that serves the UI are both release-candidate APIs that Node may still change; an automatic Node upgrade (Homebrew) could break start-up. node-pty is compiled per Node version and architecture, so a Node major upgrade can break terminals until it is rebuilt. No file pins the Node version (.nvmrc, .node-version and .tool-versions are absent).

**Fix:** Pin the exact Node version the app is run with (a .node-version file and the same path in the launchd agent) and upgrade it deliberately with the tests. Install with `npm ci`. Build the UI scripts once at start-up or at release instead of on request, so the UI does not depend on stripTypeScriptTypes at run time.

### 18. The port is random unless PORT is set

**Severity:** low (read once) · **Where:** `server.ts:16`

**What the code says:** server.ts:16 `const port = process.env.PORT ? Number(process.env.PORT) : 0;` and package.json start is `node server.ts` with no PORT.

**How it goes wrong:** Started with `npm start` and no PORT, the app listens on a port the system picks, so name.localhost:8389 addresses for online trials do not work and the address changes at each start.

**Fix:** Default to 8389 (the project's assigned port) when PORT is unset, and fail clearly if it is taken.

### 19. Code structure: the five worst places

**Severity:** medium (read once) · **Where:** `src/tryrepo.ts:162`

**What the code says:** (1) tryrepo.ts:205 is one 587-character else-if that reads the store, reads the whole log through an inline function and builds a five-field update. (2) bringUp, tryrepo.ts:162-208: the inline `(() => { try { return readFileSync(started.log, 'utf8')... } catch { return ''; } })()` appears four times (:181, :190, :202, :205) and a fifth at :69; the 'address already in use' message is written twice (:192, :202); lines :173 (458 chars) and :202 (416). (3) web.ts:129-387 handleUi is one 258-line function of about sixty `if` routes mixing teams, tokens, trials, terminals, Docker logs and metrics; startTerminal and startTrialTerminal repeat the same five lines (:99-103, :110-114); `size` and `dim` are the same helper twice (:283, :298). (4) The same RunPlan object literal is built inline four times (tryrepo.ts:319, :361, :449, :464) and trialsOf is a 413-character map (:475). (5) catalog.ts:35-54: four functions each read and parse video-settings.json, and the two setters are copies. Counts: tryrepo.ts has 24 lines over 200 characters, web.ts 13, catalog.ts 12, native.ts 11.

**How it goes wrong:** The start-wait-watch-restart cycle is spread over run, bringUp, watch, wakeTrial and settleTrialsAtStart with the state rules repeated in each. That is why the restart rule covers one exit path and not the others (see the keep-alive finding). Long lines make each such rule hard to see and to review.

**Fix:** Extract `logTail(path, bytes)` and `toolPlan(trial, command)`; split bringUp's ending into a function that returns the patch; move trial routes out of handleUi into their own table. Most important: one supervisor per trial that owns the state machine (see recommendations).

## What to do, in order

1. 1. Stop the crash paths first (an hour of work): add .catch at tryrepo.ts:130, guard videoIds against non-files, add unhandledRejection/uncaughtException handlers in server.ts that log and shut down cleanly, and handle SIGHUP.
2. 2. Run under launchd with KeepAlive and RunAtLoad, a pinned Node path, PORT=8389, and stdout/stderr to a file in the data folder. This is what makes it a server.
3. 3. Record each started program's process-group id in the trial record; at start, kill every recorded group and any process running under a seal.sb in the data folder, then delete folders in native/ that have no record (including scratch*).
4. 4. Make the three JSON files safe: either move catalog, picks and video settings into the SQLite store as new kinds (preferred; also moves sessions there with an expiry), or write through one atomic write-to-temp-then-rename helper and never save over a file that failed to parse.
5. 5. Replace the per-trial timers with one supervisor: a single async sampler every 5 s (one `ps`, one `lsof`, both via async execFile) that feeds every trial its memory, ports and process list from start-up onward, and one state machine per trial that owns start, wait, watch and restart. Online trials retry with growing delay and never give up; 'failed' can be woken; every exit path goes through the same function. Always kill the whole process set, not only the group.
6. 6. Bound everything that grows: rotate output.log at a few MB and read tails by offset; a per-trial folder size limit checked periodically; a total memory budget and a queue for installs; an age rule for trials that are not online; caps on the lookup cache and on proxy tunnels; timeouts on the front door and proxy.
7. 7. Give the owner eyes: one log(event, fields) function writing capped JSON lines, and a health page showing per trial state, memory, disk, restart count and last error, plus free disk and app uptime. Make /api/health reflect it.
8. 8. Then tidy the code the supervisor replaces: logTail and toolPlan helpers, split handleUi's trial routes into their own module, break the 400+ character lines, and add tests for the supervisor's state machine with a fake clock and fake process list.

## Not checked

- Nothing was run: no tests, no server, no lsof or ps timings. The 20-100 ms per call figure and the 10/50/200 trial projections are estimates from reading the loop structure.
- That Node ends the process on an unhandled rejection or an exception in a timer is Node's documented default; I did not reproduce the crash with a `readme` folder.
- The /dev/zero link variant of the README crash is inferred and untested.
- Real disk use per trial: the default data folder (~/Library/Application Support/coolify-macos) holds only a 40 KB database and no native/ folder, so the owner's real runs use another data folder that I did not locate. Sizes for node_modules and caches are general knowledge, not measured.
- src/detect.ts, src/tab/server.ts and src/relay.ts were only read in the parts the eight files call; detect.ts also reads repository files outside the seal and should be checked for the same link-following problem.
- The older Coolify part (api.ts, job.ts, queue.ts, databases.ts, machine.ts, doors.ts, docker.ts) was not reviewed beyond what status.ts and web.ts call; status.ts loops only matter when COOLIFY_ENGINE=machine.
- The native Swift app and whether it supervises or embeds this server were not reviewed.
- ui/app.ts was only searched for its polling timers.
- The test files were counted (14) but not read, so I cannot say which of these paths have tests.
- package-lock.json was confirmed present but its contents were not audited for known vulnerabilities; no advisory database was searched.
- Line numbers are from the working tree, which has uncommitted changes by the other session in tryrepo.ts, native.ts and web.ts; they may shift.
