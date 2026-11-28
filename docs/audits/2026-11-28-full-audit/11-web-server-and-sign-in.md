# Audit of 28 November 2026 — Web server, sign-in and the "online" front door (src/web.ts, src/api.ts, src/teams.ts, src/crypto.ts, src/terminals.ts, src/ids.ts, src/events.ts, server.ts, bin/coolify.ts, ui/lib.ts)

Read by one background reader, from the code and files, with nothing run unless it says so. A finding marked "held" was read again by a second reader who tried to knock it down; "lowered" and "not upheld" are that reader's verdicts. Findings without a mark were read once.

**Grade as it stood:** C- : adequate for one owner on one Mac with trusted repositories, but the sign-in cookie is handed to every tried repository's server, there is no Host check, and the multi-user parts leak password hashes and keep removed members in.

## What this area is

This area is the part of the web app that a browser talks to. One program (server.ts) listens on one port, by default only on the Mac itself (127.0.0.1). Every request first goes through a "front door": if the name the browser asked for (for example myapp.localhost) belongs to a repository that was put online, the request is passed straight to that repository's program. Otherwise the request is handled by the app itself: the page and its scripts, the sign-in, the buttons of the page (addresses starting /ui/), the older Coolify-style API (addresses starting /api/v1/), and a live event stream.

Sign-in works with an email and password. The password is stored scrambled (scrypt). After sign-in the browser is given a cookie holding a random session number, and the server keeps the list of valid session numbers in memory only. The first account can only be made from a browser on the Mac itself. Requests that change something must carry a special header that only the app's own page adds; other web sites cannot add it, which is the protection against a foreign page pressing the app's buttons.

What I found by reading the code (nothing was run): the protection against other web sites pressing buttons holds. The weak points are elsewhere. The app and every tried repository share the same host name (127.0.0.1), so the browser hands the app's sign-in cookie to every tried repository's server. The app never checks which name it was addressed by, so a stolen cookie can be used from a web page through a known browser trick (DNS rebinding). Sessions never run out on the server. There is no limit on password guesses. The front door has no error handling in several places, so a misbehaving online repository can probably stop the whole app. And the team features inherited from the Coolify clone are not safe for other people yet: the member list sends out everyone's scrambled password, a person removed from a team keeps reading that team's trials, and any account can create further accounts. Everything is plain HTTP, which is fine on the Mac alone and not fine beyond it.

## Done well

- Cross-site request protection is real: every non-GET /ui/ request needs the x-coolify-ui header (src/web.ts:429) and a session is only accepted on /api/v1 with that header (src/web.ts:419); no Access-Control header is sent anywhere in web.ts, so a browser's preflight for that header fails. A tried page on another port therefore cannot make state-changing requests or read answers.
- Session ids are 32 random bytes (src/web.ts:50), cookie is HttpOnly and SameSite=Strict (src/web.ts:52).
- First-account rule is checked on the socket's address and refuses any forwarding header (src/terminals.ts:33-36, src/web.ts:135); registerRootUser refuses once any user exists (src/teams.ts:47).
- Passwords: scrypt with a 16-byte random salt and constant-time compare (src/teams.ts:31-42). API tokens: 30 random bytes, only the SHA-256 kept, plain value shown once (src/teams.ts:108-117, src/web.ts:197 strips token_hash).
- Team scoping of resources is consistent: every finder answers 404 for another team's item (src/api.ts:44-75; owned(teamId, uuid) in tryrepo.ts).
- api.ts is a declarative route table with one ability per route and a single dispatcher (src/api.ts:27-31, 600-616); this is the pattern web.ts should copy.
- A sealed trial process cannot call the app back: the seal denies all outgoing connections except the proxy (src/native.ts:127-128) and the proxy refuses non-public addresses and ports other than 80/443 (src/egress.ts:19-27, src/relay.ts:47-56).
- Default listen address is 127.0.0.1 (server.ts:15); container names for terminals are looked up, never trusted as typed (src/web.ts:293-297).
- UI escapes values before putting them into HTML (ui/lib.ts:3-5) and trial links use rel=noreferrer.

## Findings

### 1. The sign-in cookie is sent to every tried repository's server, and the app accepts it from any Host name (session theft chain)

**Severity:** critical (held, lowered to high) · **Where:** `src/web.ts:52`

**What the code says:** src/web.ts:52 sets `coolify_session=...; HttpOnly; SameSite=Strict; Path=/` with no Domain, so it belongs to host 127.0.0.1 on every port (cookies are not separated by port; browser standard, not tested here). Trial pages are opened at `http://127.0.0.1:<port>/` (src/tryrepo.ts:120, 173; link at ui/app.ts:263) and the launcher opens the app at http://127.0.0.1:<port>/ (server.ts:15,32; bin/coolify.ts:50). The request handler never checks the Host header for the app's own routes (src/web.ts:397-409: any Host that is not an online trial falls through to the app). Sessions are looked up by cookie value only (src/web.ts:43-47).

**How it goes wrong:** Owner tries a hostile repository of kind 'server' and clicks Open. The browser sends the app's session cookie to the repository's server in the request headers (HttpOnly does not stop that; SameSite=Strict does not either, because same host means same site). The server puts the value into its page; the page (the browser is not sealed) loads an attacker page on a name such as evil.example:8389 that is re-pointed to 127.0.0.1 (DNS rebinding). That page is now same-origin with the app, sets document.cookie to the stolen value, and sends requests with the x-coolify-ui header. It then acts as the owner: remove every trial (data loss), read and rewrite any trial's files, create API tokens, start new trials, set a webhook and fire it at any address from the unsealed app process (src/notifications.ts:37,58), and with COOLIFY_ENGINE=machine open a server terminal. Verified by reading: each code step. Not verified: that Safari on this macOS allows the rebinding step (inferred from general browser behaviour). If HOST is set wider, the rebinding step is not needed at all.

**Fix:** Smallest: reject any request whose Host is not exactly 127.0.0.1:<port>, localhost:<port> or a registered online address (kills rebinding), and check the Origin header on /ui, /api and /events. Proper: never serve the app and tried pages on the same host name. Serve the app on one name (for example coolimac.localhost) and every trial on its own name (<id>.localhost through the front door, or a different loopback name), so the browser never sends the app cookie to a trial; strip the Cookie header for the app's cookie name in the front door.

**Second reader:** Every code step in the finding is confirmed by reading; the chain still depends on one browser step (DNS rebinding in Safari) that nobody tested, so I rate it high, not critical.

Confirmed by reading (nothing was run):
- **Cookie scope:** /Users/alchemy/Projects/coolify-macos/src/web.ts:49-53 sets `coolify_session=<sid>; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000` with no Domain. Sessions are looked up by cookie value alone (web.ts:43-47), with no binding to Host, Origin or client.
- **Same host for app and trials:** the app listens on and prints `http://127.0.0.1:<port>/` (/Users/alchemy/Projects/coolify-macos/server.ts:15, 20, 32). Trial pages get `http://127.0.0.1:<port>/` (/Users/alchemy/Projects/coolify-macos/src/tryrepo.ts:120 and 173). The Open link is a plain link to that address (/Users/alchemy/Projects/coolify-macos/ui/app.ts:263); `rel="noreferrer"` there hides the referrer, not cookies.
- **No Host check:** `askedFor` (web.ts:392) is used only to look up online trials (web.ts:397-409; tryrepo.ts:288-294). Any other Host falls through to the app's own routes. There is no Origin or Sec-Fetch check anywhere in web.ts.
- **The only CSRF guard is a header:** `x-coolify-ui: 1` (web.ts:419, 429). A page that is same-origin after rebinding can send it.
- **What a session reaches:** start a trial (web.ts:230), read and write trial files (web.ts:242-244), run a command in a trial (web.ts:253), remove a trial (web.ts:264), create API tokens (web.ts:198), and set and fire a webhook (web.ts:224-228). The webhook is sent by plain `fetch` from the unsealed app process to any address (/Users/alchemy/Projects/coolify-macos/src/notifications.ts:36-41, 58).

Why the rebinding step is required:
- The seal denies all outgoing network except the local proxy (/Users/alchemy/Projects/coolify-macos/src/native.ts:127-128), so the hostile server cannot call the app with the stolen cookie itself.
- A page on `127.0.0.1:<trial port>` is cross-origin to the app, and the app sends no CORS headers, so it cannot send the `x-coolify-ui` header.
- The finding's remark that a wider HOST removes the need for rebinding is not shown by the code; an attacker elsewhere would still need the cookie value and a route to the port.

Not verified:
- That Safari sends a 127.0.0.1 cookie across ports. This is standard cookie behaviour, but it was not tested here.
- That Safari on this macOS allows rebinding a public name to 127.0.0.1. This is inferred.

Why high rather than critical:
- The damage is bounded to what the app manages: all trials and their files (data loss), API tokens, new sealed runs, and requests from the unsealed process to any address. It does not reach arbitrary files on the Mac.
- The server terminal applies only with COOLIFY_ENGINE=machine, which is off by default.
- The cookie reaching every tried repository's server and the missing Host check are real defects on their own. If the rebinding step is shown to work in Safari, critical is justified.

### 2. The member list sends every member's password hash

**Severity:** high (held) · **Where:** `src/teams.ts:95`

**What the code says:** src/teams.ts:95-100 membersOf returns `{ ...u, role }` where u is the full User row; User contains password_hash (src/types.ts:19-24). Sent unfiltered at src/web.ts:174 (`/ui/team/members`, no role required) and src/api.ts:200-201, 207-210 (`/team/members`, ability 'read'). No other code strips it (grep for password_hash in src/ and ui/ finds only teams.ts, types.ts and the login line).

**How it goes wrong:** Any team member, or any API token with only 'read', receives the scrypt hash and salt of every member of the team, including the owner, and can guess passwords offline.

**Fix:** Return only id, name, email, role from membersOf. Longer term: one serializer per stored type, and never spread stored rows into answers.

**Second reader:** Confirmed by reading the code; nothing was run.

What I read:
- /Users/alchemy/Projects/coolify-macos/src/teams.ts:95-101: membersOf returns `{ ...u, role: m.role }` where u is the whole stored user row from store.get('users', ...).
- /Users/alchemy/Projects/coolify-macos/src/types.ts:19-24: User includes password_hash.
- /Users/alchemy/Projects/coolify-macos/src/teams.ts:31-34: the stored value is `scrypt:<salt hex>:<hash hex>`, so salt and hash travel together.
- /Users/alchemy/Projects/coolify-macos/src/web.ts:174: `/ui/team/members` GET sends membersOf(teamId) directly. It sits after the login check (web.ts:150-152) but has no requireRole call, so the lowest role 'member' gets it. It is not behind the COOLIFY_ENGINE=machine switch.
- /Users/alchemy/Projects/coolify-macos/src/web.ts:32-36: send() is a plain JSON.stringify of the body, no field filtering.
- /Users/alchemy/Projects/coolify-macos/src/api.ts:200, 201, 207-211: three API routes (/team/members, /teams/current/members, /teams/{id}/members) return membersOf under ability 'read'. The reviewer listed two of the three line groups; the third is the same fault.
- /Users/alchemy/Projects/coolify-macos/src/api.ts:600-612 and web.ts:416-425: the API dispatcher passes the handler result through to send() unchanged. The 'read:sensitive' check (api.ts:37) is not applied to these routes.
- grep for password_hash across src/, ui/, server.ts and native/Sources: only types.ts:23, teams.ts:51 and :70 (writes) and web.ts:142 (login check). No code removes the field. By contrast /ui/state (web.ts:148) and /ui/me (web.ts:161) hand-pick id, name, email, which shows the omission here is an oversight.
- /Users/alchemy/Projects/coolify-macos/ui/app.ts:798-800: the team page uses only name, email, role and id from the response, so the hash is sent for no purpose.

Limits on the scenario, not refutations:
- With only the owner's single account on this Mac, the only person who receives a hash is the owner receiving his own. The leak becomes real the moment a second member is added (web.ts:175-180 lets an admin do that) or the app serves other people, which is the stated plan. That fits the rubric's 'blocks serving other people', so high stands; it is not critical because it needs a logged-in member or a valid token.
- The API routes also need API access switched on for token callers (api.ts:604); the /ui route has no such condition.
- scrypt with a 16-byte random salt slows offline guessing but does not stop it for weak passwords. I did not check what minimum password length validateCredentials enforces beyond seeing it exists at teams.ts:57.

### 3. A person removed from a team keeps reading that team's trials, files and events

**Severity:** high (held) · **Where:** `src/web.ts:154`

**What the code says:** src/web.ts:154-155: `role = roleIn(user.current_team_id, user.id)` may be null, and `teamId = user.current_team_id` is used regardless. Only some routes call requireRole. Removing a member (src/web.ts:191-193) deletes the membership but leaves the user's current_team_id. Routes with no role check: GET /trials (229), /trials/:id/download (231-237), /trials/:id/output (239), /trials/:id/files (243), /catalog (257), /videos (259), /team/members (174), /doors, /seal, /terminal/:id/input (306), and /events (src/web.ts:432-438).

**How it goes wrong:** An owner removes someone from the team. That person's session still lists the team's trials, downloads their files as an archive, reads their output and receives live events, until they switch teams themselves.

**Fix:** At the top of handleUi and in /events: if roleIn(...) is null, switch the user to a team they belong to or answer 403. On member removal, reset current_team_id. Longer term: a route table where every route names its minimum role, with 'member' as the lowest, never 'none'.

**Second reader:** Confirmed by reading the code (working tree, branch sealed-engine); nothing was run.

What I read:
- /Users/alchemy/Projects/coolify-macos/src/web.ts:154-156: `role = roleIn(user.current_team_id, user.id)` and `teamId = user.current_team_id`. There is no check that role is non-null; the only gate is `requireRole`, called per route.
- /Users/alchemy/Projects/coolify-macos/src/teams.ts:85-87: `roleIn` returns null when there is no membership row.
- src/web.ts:185-195: removing a member only does `store.delete('memberships', m.id)`. A grep for `current_team_id` across src/ and server.ts shows it is written only at user creation (teams.ts:51, 70), team creation (web.ts:166) and team switch (web.ts:170). Nothing resets it on removal, and the removed user's session is not ended.
- Routes with no role check, all using that stale teamId: GET /trials (229), /trials/:id/download (231-237), /trials/:id/output (238-239), /trials/:id/files (242-243), /catalog (257), /videos (259), GET /team/members (174), GET /notifications (226), /doors (266), /seal (267), /terminal/targets (271), /terminal/:id/stream|input|resize (304-306, checks only `t.teamId !== teamId`).
- The helpers they call filter by team id only: src/tryrepo.ts:473-482 (trialsOf, owned), 485-488 (trialOutput), 498-502 (trialArchive), 374-375 (trialFiles); src/catalog.ts:75 (catalogOf).
- src/web.ts:432-438: /events subscribes on `user.current_team_id` with no membership check.

So the scenario holds as stated: after removal, the person's existing session still lists the team's trials, downloads a trial's folder as an archive, reads output, lists members and receives live events, until they switch teams.

Two things the finding understates:
- GET /team/members returns `{ ...u, role }` (teams.ts:97-103), i.e. the whole user record including password_hash, and the removed person can still fetch it.
- Terminal input (web.ts:306) has no role check. A removed admin who knows the id of a terminal they opened (24 random hex characters, web.ts:99/110) can keep typing into that sealed shell. An already-open /events or terminal stream is also never cut off.

One thing that limits it:
- All writes and starts call `requireRole('admin')`, which fails for a null role, so the leak is read-only apart from the terminal case above.
- It needs a second account, which only an admin can create (web.ts:175-183). With one owner on one Mac it cannot happen today. It does block serving other people, which matches the task's definition of high.

Pattern worth keeping: the /api/v1 session path does this correctly. /Users/alchemy/Projects/coolify-macos/src/api.ts:568-573 (`callerFromSession`) returns null when `roleIn` is null. The same one-line check after web.ts:154, and in /events, would close this.

### 4. Any account can create more accounts, and every account can run code on the Mac

**Severity:** high (held) · **Where:** `src/web.ts:175`

**What the code says:** src/web.ts:166: any signed-in user may POST /ui/teams and becomes owner of the new team (src/teams.ts:76-83). src/web.ts:175-183: an admin of the current team may create a new user with a password they choose (createUser, src/teams.ts:63-74), with no instance-admin check. Every user is owner of a personal team (src/teams.ts:69-71), so requireRole('admin') passes for POST /trials (230), /code/run (241), /trials/:id/run (254), /terminal (281-285).

**How it goes wrong:** Once one other person has an account, they can make unlimited further accounts and start unlimited sealed programs on the owner's Mac; there is no per-user limit, quota or approval visible in these files.

**Fix:** Gate user creation on isInstanceAdmin, add an invitation flow, and add per-user limits on trials and runs before anyone else gets an account.

**Second reader:** The finding holds as stated. Checked by reading the code only; nothing was run.

**What I read**
- `/Users/alchemy/Projects/coolify-macos/src/web.ts:154-156`: `requireRole` checks the role only in the user's current team. It makes no instance-admin check.
- `src/web.ts:166`: `POST /ui/teams` has no role check. It calls `createTeam`, which makes the caller owner (`src/teams.ts:76-83`), then switches the caller's current team to the new one.
- `src/web.ts:175-184`: `POST /ui/team/members` needs only admin of the current team. If the email is unknown it calls `createUser` with a name and password taken from the request body.
- `src/teams.ts:63-74`: `createUser` gives every new user a personal team with role owner and makes it their current team.
- `src/web.ts:230, 241, 254, 256, 281-285`: starting a trial, running code, running a command, waking a trial and opening a trial terminal are each gated only by `requireRole('admin')`.
- `src/tryrepo.ts:79-90`: `startTrial` inserts and runs with no count check. A grep of `src/tryrepo.ts`, `src/native.ts` and `src/web.ts` for limit, quota or concurrency words found no per-user or per-team cap; the only hit was an unrelated file-listing cap at `src/tryrepo.ts:381`.

**Why it holds**
- Any account can create more accounts. Each user owns their personal team, and can also become owner of a fresh team through `src/web.ts:166`, so the admin check at line 176 always passes.
- A person added only as "member" of someone else's team escapes that role the same way, because their own or new team makes them owner.
- The instance-admin check exists (`src/teams.ts:104`) but is used only for root tokens (`src/web.ts:201`) and instance settings (`src/web.ts:215`).

**Limits on the scenario**
- Self-registration is closed after the first account (`src/teams.ts:47`), and the first account must be made from the Mac itself (`src/web.ts:134`). A second account exists only if an existing user creates it.
- The server listens on 127.0.0.1 unless `HOST` is set (`server.ts:15`).
- So today, with one owner on one Mac, this is not exploitable by a stranger.
- The programs run inside the seal; this finding does not show an escape from it.

**Severity**
High is right under the given definition, because it blocks serving other people: once one other person has an account, there is no approval, no cap on accounts and no cap on sealed programs. It is not critical.

**Not checked**
- Whether the `/api` token routes have the same gap.
- CPU or memory behaviour when many trials run at once.

### 5. No limit on password guesses; login blocks the whole server while it checks

**Severity:** high (read once) · **Where:** `src/web.ts:140`

**What the code says:** src/web.ts:140-145: no counter, delay or lockout. verifyPassword uses scryptSync on the main thread (src/teams.ts:39). When the email is unknown, no hash is computed (`!u ||` short-circuits at src/web.ts:142), so answer time shows whether an email exists. readBody is also run before any sign-in check for /ui and /api (src/web.ts:133, 423), up to 10 MB each (src/api.ts:591).

**How it goes wrong:** With the app reachable beyond the Mac (HOST set, or through a rebinding page as above), an attacker guesses passwords without limit; each guess freezes every other request for the duration of one scrypt run, so the same loop is also a way to stall the app.

**Fix:** Per-address and per-account attempt limits with back-off; use the async scrypt; always compute a hash (dummy when the user is unknown). Minimum password length is 8 with no other rule (src/teams.ts:60).

### 6. Front door has unguarded failure paths that can stop the whole app (inferred, not run)

**Severity:** high (read once) · **Where:** `src/web.ts:397`

**What the code says:** src/web.ts:397-398: `onlineTarget(door)` calls ctx(), which throws 'context not initialised' before boot (src/context.ts:22-24); this runs outside the try that starts at line 411, inside an async handler, and the server listens before boot (server.ts:20-23). Same in the upgrade handler (src/web.ts:453). src/web.ts:400-403: no 'error' listener on the upstream answer stream, `res.writeHead(answer.statusCode, answer.headers)` can throw inside the callback, no timeout, and nothing destroys the upstream request when the browser goes away. server.ts has no uncaughtException or unhandledRejection handler (grep found none).

**How it goes wrong:** A request that arrives in the moment between listen and boot produces an unhandled rejection (Node ends the process on those by default). A hostile program that is online can cut its answer halfway; an unhandled stream error in the main process would end the app and with it every other trial. Both are inferred from the code and Node's documented behaviour; I did not run them.

**Fix:** Move the front-door block inside the try, treat 'not booted' as 503, add error listeners on answer and req, add a timeout, destroy the upstream on client close. Better long-term: use a small audited proxy routine in one place for both the HTTP and the upgrade path.

### 7. An online address can be any name, including the app's own

**Severity:** medium (read once) · **Where:** `src/tryrepo.ts:276`

**What the code says:** src/tryrepo.ts:260 ADDRESS accepts any dotted name of letters, digits and hyphens; `127.0.0.1` matches it. The only other check is that no other online trial has it (277). The front door is consulted before the app's own routes (src/web.ts:397-408).

**How it goes wrong:** Putting a trial online at 127.0.0.1 (or at whatever name the app is reached by) sends every request for the app, with the owner's cookie, to that trial's program, and the app's page can no longer be reached at that name. Today this needs the owner's own action; with other people's accounts any team admin could take over the address everyone uses.

**Fix:** Refuse IP addresses and a reserved list (the app's own names); for other users, only allow names under a suffix the instance owns, one namespace per team.

### 8. Front door forwards the visitor's headers unchanged

**Severity:** medium (read once) · **Where:** `src/web.ts:400`

**What the code says:** src/web.ts:400: `headers: { ...req.headers, 'x-forwarded-host': ..., 'x-forwarded-proto': 'http' }` copies Cookie, Authorization, a client-supplied X-Forwarded-For and the hop-by-hop headers (Connection, Transfer-Encoding, Upgrade). The upgrade path at src/web.ts:456 writes all request headers verbatim and joins repeated headers with ', '. No X-Forwarded-For is set by the app.

**How it goes wrong:** If a custom address shares a parent domain with the app, the app's session cookie reaches the trial. A trial that trusts X-Forwarded-For can be lied to. Copying hop-by-hop headers through a second HTTP hop is the usual ground for request-smuggling differences; I found no concrete smuggling case by reading, and Node re-frames the body, so this part is inferred risk only.

**Fix:** Drop hop-by-hop headers and the app's own cookie, set X-Forwarded-For from the socket, and build the upgrade request from a cleaned header list.

### 9. Sessions never expire on the server and cannot be revoked

**Severity:** medium (read once) · **Where:** `src/web.ts:29`

**What the code says:** src/web.ts:29 an in-memory Map; `created` is stored (51) and never read; sessionUser (43-47) checks presence only. Cookie Max-Age is 30 days (52). The Map is never pruned. There is no route to change a password or to end other sessions anywhere in web.ts.

**How it goes wrong:** A stolen session id stays valid until the app is restarted, however long that is; there is no way for the owner to throw it out except restarting. Every restart also signs everyone out.

**Fix:** Check age and idle time in sessionUser, prune the Map, add 'sign out everywhere' and a password change that clears sessions; store sessions (hashed) in the store if they should survive a restart.

### 10. The app's pages can be framed and carry no protective headers

**Severity:** medium (read once) · **Where:** `src/web.ts:84`

**What the code says:** send() sets only content-type and cache-control (src/web.ts:32-36); INDEX (84-87) has no Content-Security-Policy, no X-Frame-Options/frame-ancestors, no X-Content-Type-Options. A tried page on 127.0.0.1:<port> is same-site, so SameSite=Strict does not keep the cookie out of a frame.

**How it goes wrong:** A hostile tried page shows the app inside an invisible frame, signed in as the owner, and gets the owner to click Remove, Put it online or Terminal buttons (clickjacking). Inferred from the missing headers; not run in Safari.

**Fix:** Send `Content-Security-Policy: frame-ancestors 'none'` plus a script policy, and `X-Content-Type-Options: nosniff` on every answer.

### 11. Role values are not validated; the last owner can be demoted

**Severity:** medium (read once) · **Where:** `src/web.ts:195`

**What the code says:** src/web.ts:195 `store.update('memberships', m.id, { role: String(body.role) as 'member' })` stores any string; src/web.ts:177 the same for new members. The 'at least one owner' rule is only on DELETE (192), not PATCH.

**How it goes wrong:** An owner changes their own role to member (or a typo value) and the team has no owner left; an unknown role string ranks as nothing (src/teams.ts:11-13) and lands the user in the 'no role' state of the finding above.

**Fix:** Accept only member/admin/owner and apply the last-owner rule to PATCH.

### 12. API tokens never expire and outlive the membership of the person who made them

**Severity:** medium (read once) · **Where:** `src/api.ts:559`

**What the code says:** src/api.ts:559-566 callerFromToken checks the hash only; no expiry field, no check that user_id is still a member of team_id. Removing a member (src/web.ts:193) does not delete their tokens. Each use writes to the store (564).

**How it goes wrong:** A removed admin keeps full API access to the team through a token created earlier.

**Fix:** Check membership on each use, delete tokens on member removal, add optional expiry.

### 13. The old Coolify API stays switched on when the engine is off

**Severity:** medium (read once) · **Where:** `src/api.ts:600`

**What the code says:** handleApi (src/api.ts:600-616) and the /api/v1 branch (src/web.ts:416-426) never consult machineEnabled(); the only use outside web.ts is src/servers.ts:184 for the localhost server. Routes such as POST /servers and /servers/{uuid}/validate (src/api.ts:287-320) remain reachable.

**How it goes wrong:** Inferred: with the engine off, a signed-in admin or a token can still register a remote server and have the unsealed app process open SSH connections to any address. I did not read servers.ts/shell.ts in full to confirm what runs.

**Fix:** Answer 404 for all machine-only routes unless COOLIFY_ENGINE=machine, or move that code out of the default build.

### 14. GET requests with side effects

**Severity:** low (read once) · **Where:** `src/web.ts:302`

**What the code says:** src/web.ts:302-311: /ui/terminal/:id/(input|resize) has no method check, so a GET (which needs no header, line 429) resizes a terminal to 20x5 or writes an empty string. src/web.ts:321-357: GET /ui/logs/stream starts a `docker logs` process. src/api.ts:315, 410-422, 477-479, 513-515, 519: GET|POST on validate/start/stop/restart/deploy (copied from Coolify); these need the header or a token, so a foreign page cannot trigger them.

**How it goes wrong:** A tried page that learned a terminal id could shrink it; no way to learn the id was found. Otherwise harmless today.

**Fix:** Require POST for input/resize; drop the GET variants of action routes.

### 15. A terminal can be typed into by anyone in the team who knows its id

**Severity:** low (read once) · **Where:** `src/web.ts:305`

**What the code says:** src/web.ts:304-306 checks only `t.teamId === teamId`; opening a trial terminal needs admin (282) but input and stream do not, and the terminal is not tied to the user who opened it. Ids are 12 random bytes (99, 110) and are not listed by any route I read.

**How it goes wrong:** A plain member who obtains an id can type into an admin's terminal.

**Fix:** Store the opening user id on the terminal and require it (or admin) on stream/input/resize.

### 16. Small robustness faults

**Severity:** low (read once) · **Where:** `src/web.ts:448`

**What the code says:** src/web.ts:448 and src/api.ts:614 return the internal error message to the caller. src/web.ts:40 decodeURIComponent on a malformed cookie and src/api.ts:582 on a malformed path throw and become 500. src/web.ts:160 the logout cookie is cleared without HttpOnly/SameSite. src/api.ts:618 `void resourcesIn;` keeps an unused import alive. bin/coolify.ts:43 finds the address by matching a printed sentence.

**How it goes wrong:** Wrong status codes and leaked internals; none is a way in by itself.

**Fix:** Generic 500 text, 400 for malformed input, tidy the leftovers.

### 17. Structure: web.ts is one long if-chain with authorisation by habit

**Severity:** medium (read once) · **Where:** `src/web.ts:129`

**What the code says:** handleUi is about 260 lines (src/web.ts:129-387) of `if (path === ... && method === ...)` and per-route regexes; whether a route calls requireRole is decided line by line, and several do not (see the removed-member finding). The body is read before sign-in is checked (133). Two terminal starters duplicate each other (94-115). Two different permission systems exist side by side: roles in web.ts, abilities in api.ts. The cookie is still called coolify_session and answers point to coolify.io docs (src/api.ts:24, 604).

**How it goes wrong:** Each new route is one forgotten line away from being open to every signed-in user; the faults above are instances of exactly that.

**Fix:** Give /ui the same route table as api.ts with a required minimum role per route (no default), check sign-in before reading the body, and split trials, teams, terminals and the front door into separate files.

## What to do, in order

1. Separate the app from tried pages by host name: the app on one fixed name, each trial on its own name; never let the browser send the app's cookie to a trial. Strip the app cookie in the front door.
2. Add a Host allow-list and an Origin check for /ui, /api/v1 and /events; reject everything else before any other work.
3. Stop sending password hashes: fix membersOf, then add one serializer per stored type.
4. Treat 'no role in the current team' as signed out of that team everywhere; reset current_team_id on removal; delete the removed member's tokens.
5. Replace the handleUi if-chain with a route table that requires a minimum role on every route, and check sign-in before reading the body.
6. Harden the front door: inside try/catch, 503 before boot, error listeners, timeouts, cleaned headers, X-Forwarded-For set by the app, reserved and validated addresses.
7. Sessions: server-side expiry and idle timeout, pruning, sign-out-everywhere, password change.
8. Login: attempt limits, async scrypt, equal timing for unknown emails.
9. Security headers on every answer: frame-ancestors 'none', a script policy, nosniff.
10. Before other people get accounts: TLS (and then Secure and __Host- cookies), invitation-only account creation gated on the instance admin, per-user quotas, an audit log, and switching the old Coolify API off unless the engine is on.
11. Add tests for each of the above (cross-port cookie, foreign Host, removed member, member list fields, front-door upstream abort) so they stay fixed.

## Not checked

- Nothing was run: no server, test, browser or request. Every statement comes from reading the files named.
- Whether Safari on this macOS permits DNS rebinding to 127.0.0.1, and exactly how Safari scopes cookies between 127.0.0.1 ports, localhost and name.localhost. These are stated from the cookie standard and general browser behaviour, not tested today and not looked up on the web today.
- Whether a trial at name.localhost can set a cookie for the parent name 'localhost' that the app would receive when it is opened at localhost:<port>.
- The Node behaviours behind the front-door crash finding (unhandled stream error, unhandled rejection ending the process) were not reproduced on the installed Node version.
- Real request-smuggling tests against the front door; only the header copying was read.
- src/tryrepo.ts was read only for the online/front-door parts (lines 60-310, 485-502); src/native.ts lines 44-155; src/egress.ts in full; src/relay.ts only publicAddressOf and isPublicAddress. src/tab/server.ts, src/store.ts, src/servers.ts, src/shell.ts, src/notifications.ts (beyond the lines cited), src/bootstrap.ts and ui/app.ts (beyond grep hits) were not read in full.
- File permissions of the data folder and the store file; how the master key file is placed (only crypto.ts was read: created with mode 0600).
- The native Swift app and whether it talks to this server.
- The uncommitted 3-line change to src/web.ts was read as part of the working file; I did not separate it from the committed version.
