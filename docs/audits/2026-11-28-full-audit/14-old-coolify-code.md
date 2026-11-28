# Audit of 28 November 2026 — The older Coolify-clone code (servers, deployments, databases, services, proxy, SSH) that is meant to be off by default

Read by one background reader, from the code and files, with nothing run unless it says so. A finding marked "held" was read again by a second reader who tried to knock it down; "lowered" and "not upheld" are that reader's verdicts. Findings without a mark were read once.

**Grade as it stood:** C: the old code is carefully written for what it was (consistent quoting, team checks, host-key pinning), but it is not actually off, it is half the server code, and it is the main thing standing between this app and serving other people.

## What this area is

This is the first product the project was: a copy of how Coolify works. You register Linux servers, the app logs into them over SSH, and it builds and runs applications, databases and ready-made services there with Docker. It also has a "localhost" server, which was a small Linux machine on this Mac (Apple's `container` tool) with Docker inside.

What the switch does today is much narrower than "the old product is off". With `COOLIFY_ENGINE` unset, only three things change: the local Linux machine is not started at launch, the old dashboard is replaced by "Try a repo", and validating the localhost server answers "switched off". Everything else is still live. The whole programming interface under `/api/v1` (servers, SSH keys, projects, applications, databases, services, deploy) answers as before and is enabled by default. The Servers, Deployments, Terminal, Security and Notifications screens are still in the menu. Three background timers still start. A "localhost" server record, a master key file and a database are still created at first start.

What can run a command: on a remote server, anything, by design (it is an SSH deployment tool). On this Mac, the old code never hands text to the Mac's shell. It starts five fixed programs with separate arguments: `ssh`, `ssh-keyscan`, `ssh-keygen`, `container` and `netstat`. I found no way for a hostile repository or web page to reach this code without a signed-in session or a token, so I found nothing critical here.

It does weaken the new product in one clear way. The sealed path promises that outgoing traffic goes only to public addresses on ports 80/443. The old code, running as you outside any seal, will open SSH connections to any address and port a signed-in person names, including your home network, and will post to any web address as a "notification". That does not matter while you are the only user. It blocks serving other people.

Size, counted with `wc -l`: of 7,125 lines of server code, 3,705 (52%) serve only the old product, 1,539 (22%) only the new one, 1,881 (26%) both.

How I checked: I read every file named in the task except that I skimmed rather than fully read `queue.ts`, `docker.ts`, `envvars.ts`, `projects.ts`, the first 150 lines of `services.ts` and the last 170 lines of `job.ts`. Nothing was run.

## Done well

- No command text is ever given to the Mac's shell: every program the old code starts on the Mac is started with an argument list (src/shell.ts:67-68, 99-100, 132, 147, 160; src/servers.ts:19; src/machine.ts:44; src/exposure.ts:22). A search of the old files found no other process starts.
- One quoting helper, q(), is used for every value placed in a remote command (src/shell.ts:23-27), and file contents go over standard input instead of the command line (src/shell.ts:139-142).
- Team scoping is done in one place per resource type and answers 404 for another team's item, revealing nothing (src/api.ts:44-75).
- SSH host keys are pinned; a changed key is held as pending and never replaces the trusted one by itself (src/servers.ts:174-181), with StrictHostKeyChecking=yes and a per-server known_hosts file (src/shell.ts:53-54).
- The API cannot be driven by another web site: session use of /api/v1 needs a custom header (src/web.ts:419), and the cookie is HttpOnly and SameSite=Strict (src/web.ts:52).
- A container name typed by the caller is never trusted for a terminal; it must be found among managed containers and pass a team rule (src/web.ts:292-297, src/terminals.ts:14-24).
- The first account can only be created from this Mac (src/web.ts:135, src/terminals.ts:33-36).
- Secrets are redacted from deployment logs (src/job.ts:68-72, 175-181) and API tokens are stored only as hashes (src/teams.ts:113-115).
- Start-up with the machine off does not touch the `container` tool: the localhost check returns before ensureEngine (src/servers.ts:184-187), and the doors and seal watcher are only started when the machine is on (server.ts:29).

## Findings

### 1. The old product is not off: only the local Linux machine is. The whole /api/v1 surface and the remote-server screens stay live by default

**Severity:** high (not upheld as stated; second reader: medium) · **Where:** `src/api.ts:600`

**What the code says:** machineEnabled() is used in only three places: src/web.ts:164 (a flag sent to the page), src/servers.ts:184 (localhost validation), server.ts:29 (start-up). src/api.ts has no such check; handleApi (api.ts:600-616) checks only the route, the API toggle, the caller and the ability. The API toggle is seeded on: `is_api_enabled: true` (src/bootstrap.ts:32). The menu hides only the dashboard: `const MACHINE_ONLY = new Set(['/'])` (ui/app.ts:51), with the comment "Servers, projects and deployments stay" (ui/app.ts:50).

**How it goes wrong:** Anyone holding a token with the `write` ability, or any signed-in team member (members get read, write, deploy: src/teams.ts:137-140), can add an SSH key and a server, validate it, create applications, databases and services and deploy them, exactly as before the pivot. Docs and status files that say the Coolify-style part is "off unless COOLIFY_ENGINE=machine" describe something the code does not do.

**Fix:** Smallest: when the machine is off, do not serve the old routes at all (return 404 from handleApi for everything except what the new product needs, and from the old /ui endpoints: terminal for servers, logs/stream, metrics, doors, seal, templates), and seed is_api_enabled as false. Better: remove the old product from the running app (see recommendations).

**Second reader:** The code facts are right, but the severity and the docs-mismatch claim are overstated. Checked by reading and grep only; nothing was run.

Confirmed by reading:
- machineEnabled() is defined at /Users/alchemy/Projects/coolify-macos/src/machine.ts:25 and used in exactly three places (grep over server.ts, src, ui, native/Sources, scripts, test): server.ts:29, src/servers.ts:184, src/web.ts:164.
- src/api.ts:600-616 (handleApi) checks only the route, is_api_enabled, the caller and the ability. There is no engine check.
- src/bootstrap.ts:32 seeds is_api_enabled: true.
- src/web.ts:416-424 sends every /api/v1 request to handleApi with no engine check.
- Legacy routes are registered unconditionally in src/api.ts: POST /security/keys (257), POST /servers (287), /servers/{uuid}/validate (315), POST /applications/* (392-396), /databases/* (446-483), /services (492), all needing only 'write' or 'deploy'.
- src/teams.ts:137-140 gives a plain member read, write, deploy.
- ui/app.ts:51 hides only '/' from the menu.
- src/servers.ts:184-187 refuses only the is_localhost server when the machine is off; a remote SSH server passes this check.

Why it does not hold as stated:
1. This is deliberate, not an oversight. ui/app.ts:50 says "Servers, projects and deployments stay: putting something on a server of your own needs no Linux machine on this Mac". src/machine.ts:24 says only "The Linux machine is off unless it is asked for".
2. The docs claim is not confirmed. docs/STATUS.md:4 says "with no Linux machine". A grep of docs/STATUS.md, CLAUDE.md and README.md for "off unless", "COOLIFY_ENGINE", "legacy" and "Coolify-style" found no statement that the whole Coolify-style part is off. That wording appears only in the task brief. Other docs folders were not searched.
3. The scenario is not a privilege escalation. It needs an authenticated caller (401 at api.ts:605) holding write/deploy (403 at api.ts:606), and resources are scoped to the caller's team. The server binds 127.0.0.1 by default (server.ts:15). No path for an unauthenticated visitor or a hostile repository was shown.

What remains true (medium): a large, default-on surface from the old product (SSH keys, remote servers, deployments, databases, services over /api/v1 and their screens) stays reachable by any signed-in member or write token, with no single switch to turn it off. That matters before serving other people, as attack surface and maintenance load.

Not checked: whether a remote-server deploy actually completes end to end with the machine off (the deploy code in applications.ts and the job runner were not read), and whether members can mint tokens.

### 2. An application can be pointed at another team's private SSH key, which is then written onto the caller's own server

**Severity:** high (held) · **Where:** `src/applications.ts:77`

**What the code says:** `private_key_id` is in APP_PATCHABLE (src/applications.ts:77) and PATCH /applications/{uuid} passes the body straight through (src/api.ts:398-404) with no team check on the key. Creation has the same gap: the body is spread into the input (api.ts:372) and stored as `private_key_id: input.private_key_id ?? null` (applications.ts:54); only the deploy-key route replaces it with a team-checked key (api.ts:374-377). At deploy time any app with a key id gets that key decrypted and written into the helper container on its server: src/job.ts:214 and 223-225. By contrast the server route does check: `keyOf(r.caller.teamId, ...)` (api.ts:301).

**How it goes wrong:** A user in team B sets private_key_id to a small number that belongs to team A's key, deploys to a server team B controls, and reads /root/.ssh/id_deploy from the helper container while the deployment runs. Key ids are small counting numbers, so they are easy to guess. Today there is one team, so this is latent; it becomes real the moment a second person has an account.

**Fix:** Drop private_key_id from APP_PATCHABLE and from the create body; accept only private_key_uuid resolved through keyOf(teamId, uuid), as the server routes already do.

**Second reader:** The finding holds as stated; I could not refute it. Checked by reading the code only; nothing was run.

What I read:
- /Users/alchemy/Projects/coolify-macos/src/applications.ts:77 — `private_key_id` is in APP_PATCHABLE. updateApplication (lines 82-99) copies any patchable key from the body into the stored row. It validates only build_pack, ports_exposes and fqdn; it never looks the key up or compares teams.
- /Users/alchemy/Projects/coolify-macos/src/api.ts:398-404 — PATCH /applications/{uuid} checks that the application belongs to the caller's team (appOf, api.ts:55-58), then passes `{ ...r.body }` to updateApplication. No check on the key.
- api.ts:372-377 and applications.ts:54 — on creation the body is spread into the input and `private_key_id` is stored as given. Only the deploy-key route overwrites it with a team-checked key (keyOf, api.ts:261-265). The public, dockerfile, dockerimage and dockercompose routes (api.ts:391-395) keep a caller-supplied `private_key_id`.
- /Users/alchemy/Projects/coolify-macos/src/job.ts:212-216 — repoUrl switches to the SSH key path whenever `app.private_key_id` is set, whatever the source type. job.ts:223-225 fetches the key by id with no team check, decrypts it and writes it to /root/.ssh/id_deploy in the helper container. The helper runs on the build server with the Docker socket mounted (job.ts:208).
- The contrast is real: server create and patch resolve the key through keyOf with the caller's team (api.ts:289, 301).
- A second team is reachable in code: createUser makes a personal team per user (src/teams.ts:63-74) and createTeam makes more (teams.ts:76-82).

Points the finding did not state, which do not weaken it:
- The attacker does not need to race the deployment to read the file inside the helper. They own the server the helper runs on, so they can read the key from the container at leisure, or point git_repository at an SSH host they control.
- The COOLIFY_ENGINE=machine switch only blocks the built-in localhost server (src/servers.ts:184-187). A remote server added by team B is not covered by that check, so the "off by default" state of the old Coolify part does not close this path. Inferred, not run: I did not trace every step of a deployment to a remote server with the machine off.

Not checked: whether key ids are small counting numbers. I did not open the store's insert code; types.ts:81 and 150 only show the id is a number. That part of the scenario is unverified, though guessing is not needed if ids are sequential and cheap to try.

Severity: high is right under the stated scale. It is latent with one team today, and it leaks another team's private SSH key as soon as a second account exists, which blocks serving other people. It is not critical because it does not let a hostile repository or web page reach the Mac; it needs an authenticated user with write access in another team.

Fix direction: remove `private_key_id` from APP_PATCHABLE and from the spread create input, accept only `private_key_uuid` resolved through keyOf, and have job.ts refuse a key whose team_id differs from the application's team.

### 3. The app itself will connect to any address a signed-in person names, outside the seal's public-only rule

**Severity:** high (held) · **Where:** `src/servers.ts:109`

**What the code says:** createServer accepts any ip, port and user with only a trim (src/servers.ts:109-117; api.ts:291, 299-300). Validation runs `ssh-keyscan ... -p port ip` (src/shell.ts:147) and then `ssh` (shell.ts:68) from the app's own process, which is not sealed. The scan's error text is returned and stored (servers.ts:172, 224-226). The background loop repeats this every 10 seconds for up to 20 failures per server (src/status.ts:155-160, 175). Notification webhooks post to any URL and report success or failure (src/notifications.ts:35-39, 55-61; web.ts:225, 228).

**How it goes wrong:** A member account or a `write` token registers servers at 192.168.x.x or 127.0.0.1 on chosen ports and reads back which answer and with what SSH host key: a scanner of the owner's home network run from the owner's Mac. An admin can make the Mac send POST requests to services on the Mac or the local network. The sealed 'try a repo' path refuses exactly these destinations; this path does not.

**Fix:** If the old product stays: refuse private, loopback and link-local addresses for servers and webhook URLs using the same public-address test the relay uses, and require admin for creating keys and servers. If it goes: this disappears with it.

**Second reader:** The finding holds as stated. I checked it by reading the code only; nothing was run.

**What I confirmed**
- **No address check on servers.** `createServer` only checks that name and ip are non-empty and trims them (`src/servers.ts:109-117`). The API route passes ip, port and user straight from the request body (`src/api.ts:287-293`), and the PATCH route does the same (`src/api.ts:296-300`). The only addresses skipped are `1.2.3.4`, `0.0.0.0` and empty (`src/shell.ts:29-31`). 127.0.0.1, 192.168.x.x and 169.254.x.x are accepted.
- **A member can do it.** These routes need the `write` ability, and a plain member session gets `['read','write','deploy']` (`src/teams.ts:137-141`). The private key the route requires can also be created with `write` (`src/api.ts:257`).
- **The connection is made by the unsealed app process.** `validateConnection` calls `scanHostKey` for any non-localhost server (`src/servers.ts:168-169`), which spawns `ssh-keyscan -p <port> <ip>` directly (`src/shell.ts:147`). It then runs `ls /` over `ssh` (`src/servers.ts:196`, `src/shell.ts:68`). Neither goes through sandbox-exec or the proxy.
- **It works with the legacy engine off.** The `machineEnabled()` gate in `validateConnection` applies only to the localhost server (`src/servers.ts:184`). The API routes are not gated on it, and `startLoops` runs unless `COOLIFY_NO_LOOPS=1` (`server.ts:31`).
- **Results are readable.** The scan error is returned (`src/servers.ts:172`) and stored in `validation_logs` (`src/servers.ts:224-226`). The scanned host key and fingerprint are stored in settings (`src/servers.ts:175`). `serverView` returns the whole server row and settings to any `read` caller (`src/api.ts:101-105`). `/servers/{uuid}/validate?wait` returns the result in the same request (`src/api.ts:315-318`).
- **The loop repeats it.** Every 10 seconds, each non-functional server with `unreachable_count < 20` is validated again (`src/status.ts:155-160, 175`); the count rises on each failure (`src/servers.ts:162`).
- **Webhooks.** `post()` fetches any URL with POST and returns `r.ok` (`src/notifications.ts:35-39`); `testNotification` returns that per channel (`src/notifications.ts:55-61`). Saving and testing are admin-only (`src/web.ts:225, 228`), and the saved patch is not validated (`src/notifications.ts:22-30`).

**Limits on the claim**
- The attacker needs a signed-in account or a `write` token. The server binds to 127.0.0.1 by default (`server.ts:15`) and `/register` creates only the root user (`src/web.ts:134-136`). So today, with the owner as sole user, no outsider can reach this. It becomes real the moment other people get accounts, which is the stated plan; that is why high stands rather than critical.
- The webhook half is weaker than the server half: admin-only, a fixed JSON body, and only a true/false result.
- I did not verify what `ssh-keyscan` prints for an open port that does not speak SSH. Detecting SSH services and reading their host keys is certain; telling other open ports apart is inferred.

**Related, not verified**
- `server.user` is placed unvalidated into the ssh argument `${server.user}@${server.ip}` (`src/shell.ts:61`). A user value starting with `-o` would be read by ssh as an option. I did not trace whether this is exploitable.

### 4. With the machine off, several routes still run commands inside the leftover Linux machine if it exists, and without re-applying its network rules

**Severity:** medium (read once) · **Where:** `src/shell.ts:67`

**What the code says:** spawnOn and spawnPty send any localhost-server command to `container exec` with no check of machineEnabled() (src/shell.ts:67, 99). Callers that do not check whether the server is usable: startDatabase (src/databases.ts:187-198), stopDatabase, startService/stopService (src/services.ts:190-213), proxy start/stop/restart (src/proxy.ts:86-112), the server terminal (src/web.ts:287-300, no isFunctional check), logs/stream for the proxy (web.ts:342-352), and the API log routes (api.ts:424-431, 484-488). The network rules and relay are only set up by ensureEngine (src/machine.ts:138-143, 236-240), which is skipped when the machine is off (servers.ts:184-187; server.ts:29). `/opt/homebrew/bin/container` exists on this Mac (checked with ls).

**How it goes wrong:** Inferred, not run: if a `coolify-macos-engine` machine from the earlier work is still present and running, an admin of the root team (or a root-team token with `deploy`) can start databases, services or a root shell in it while the app believes the machine is off and is no longer watching its seal. If no such machine exists the commands simply fail. I did not check whether the machine exists, because that needs running the tool.

**Fix:** In spawnOn/spawnPty/run, refuse localhost-server commands when machineEnabled() is false. Longer term remove the localhost server record and machine.ts together.

### 5. ssh is started with the owner's own SSH settings and agent, and server fields can become ssh options

**Severity:** medium (read once) · **Where:** `src/shell.ts:46`

**What the code says:** sshArgs (src/shell.ts:46-63) passes no `-F none`, no `ForwardAgent=no`, no `ClearAllForwardings`, and no `--` before the destination, which is built as `${server.user}@${server.ip}` (shell.ts:61). The process gets the full environment (`env: process.env`, shell.ts:68, 100), which includes the agent socket if one is set. `user` and `ip` are not validated (src/servers.ts:109-117). ssh-keyscan also gets the ip as a bare argument (shell.ts:147).

**How it goes wrong:** Inferred from how OpenSSH behaves, not tested: the owner's ~/.ssh/config applies to these connections, so a setting such as agent forwarding there would hand the owner's agent to a server someone else registered. A user value beginning with `-` is read by ssh as an option; current OpenSSH then rejects the run because the next argument is not a valid host name, so I do not claim command execution, but the only thing stopping it is ssh's own check.

**Fix:** Add `-F none -a -x -o ClearAllForwardings=yes -o ForwardAgent=no` and `--` before the destination; validate user as [a-z_][a-z0-9_-]* and ip as a host name or address; pass a minimal environment.

### 6. Background timers and first-start seeding for the old product run even when it is off

**Severity:** medium (read once) · **Where:** `server.ts:31`

**What the code says:** `if (process.env.COOLIFY_NO_LOOPS !== '1') startLoops();` runs regardless of the machine switch (server.ts:31). startLoops sets three timers: every 10 s a status/validation pass over all servers, every 30 s metrics, every 60 s scheduled database backups (src/status.ts:154-177). boot() always creates master.key, the database, a root team and a `localhost` server with settings, a destination and two variables, and installs the deployment runner (src/bootstrap.ts:17-57). With the machine off the localhost pass ends after 20 counted failures (status.ts:159; servers.ts:161, 184-187).

**How it goes wrong:** On a default install the app does 20 pointless database writes and then idles three timers forever; if any remote server record exists it is polled over SSH every 10 seconds (docker ps) and 30 seconds (docker stats) for as long as the app runs. The page for the localhost server has to carry a notice explaining that the entry is 'Not in use' (ui/app.ts:700).

**Fix:** Start the loops and seed the localhost server only when the old product is enabled.

### 7. A leftover screen function still tells the owner he needs a separate Linux server

**Severity:** low (read once) · **Where:** `ui/app.ts:237`

**What the code says:** `async function putOnServer(...)` (ui/app.ts:237) contains the text "Putting it online needs a server of your own: a Linux machine on the internet that this Mac can reach by SSH. Nothing on this Mac is used to run it." (ui/app.ts:240). The name appears once in the file (grep count 1), so nothing calls it. The localhost server page says the same thing (ui/app.ts:700).

**How it goes wrong:** Dead code that contradicts the owner's stated rule ("Coolimac is the server; never ask for a separate Linux server") and can be wired back in by a later session that finds it.

**Fix:** Delete putOnServer and reword or remove the notice at ui/app.ts:700.

### 8. Decrypted SSH private keys are written to disk on every connection and never removed

**Severity:** low (read once) · **Where:** `src/shell.ts:34`

**What the code says:** keyPath() decrypts the key and writes it to `<data>/ssh/keys/ssh_key@<uuid>` with mode 0600 on every call (src/shell.ts:34-42); nothing in the old files deletes it. The master key sits in the same data folder (src/bootstrap.ts:19; src/crypto.ts:7-14).

**How it goes wrong:** The encryption of keys in the database protects only against someone who gets the database file alone. Anyone who can read the data folder gets the keys in plain form. Deleting a key in the app leaves its plain file behind.

**Fix:** Remove the file when the key is deleted, or feed the key to ssh through an agent/pipe instead of a file.

### 9. Leftover names and links from the cloned product; an orphaned database is counted as the root team's

**Severity:** low (read once) · **Where:** `src/api.ts:24`

**What the code says:** Error bodies link to another product's documentation: `docs: 'https://coolify.io/docs'` (src/api.ts:24, 604). The cookie is `coolify_session` (src/web.ts:44, 52) and the data folder is `coolify-macos` (src/context.ts:28). teamOfDatabase falls back to team 0, the root team, when the project is missing: `?.team_id ?? 0` (src/databases.ts:120).

**How it goes wrong:** A person serving others would send them to a third party's docs. A database whose project row is gone becomes visible to the root team instead of to nobody.

**Fix:** Rename when the old product is removed; make the fallback -1 as envTeam does (api.ts:49).

## What to do, in order

1. Recommended: remove the old product from the running app, in two steps, keeping it in git (tag the last commit that has it, for example `coolify-clone-final`). Reason: the owner's rule is now 'Coolimac is the server; never ask for a separate Linux server', and the only thing this code does is manage separate Linux servers and a Linux machine. It is 52% of the server code and every high finding in this area lives in it.
2. Step 1 (small, do first): make 'off' real. With the machine off: answer 404 for all old /api/v1 routes and the old /ui endpoints (server terminal, logs/stream, metrics, doors, seal, templates), do not start the three loops, do not seed the localhost server, seed is_api_enabled false, refuse localhost commands in shell.ts, hide Servers/Deployments/Terminal/Security from the menu, delete putOnServer. Cost: a few dozen lines in server.ts, web.ts, api.ts, bootstrap.ts, ui/app.ts, plus adjusting test/api.test.ts and the first-run script. Risk: low; the old tests need the switch set on.
3. Step 2: delete the 16 old-only files, templates/, the old tests and scripts, and the old screens in ui/app.ts (an estimated 500 lines). Keep teams, store, crypto, relay, events, ids and the trial terminal. Cost: types.ts and store.ts must be trimmed and an existing database with old tables must still open; web.ts loses about 120 lines. Risk: medium, mostly in the store and in anything in the new product that quietly relies on a seeded row; run the full new-product proofs afterwards.
4. Fix the private-key team check and the ssh options now if Step 2 will not happen within days, since both are small and independent.
5. Option 'keep as is': zero work today, but every later audit and every step toward other users must reason about 3,700 lines and a full remote-control API, and the three high findings stay open.
6. Option 'split into a separate package or branch that still builds': the most work, because store, types and teams are shared and would need a clean boundary first; worth it only if someone wants the Coolify clone as a product, which the owner's current plan does not say.
7. After removal, update docs/STATUS.md and docs/specs/STATUS.md: they describe the Coolify-style part as off behind the switch, which the code today does not do, and the spec's 34 requirements would become history rather than a contract.

## Not checked

- Nothing was run: no tests, no server, no `container` command. Whether a `coolify-macos-engine` machine currently exists on this Mac is unknown; only the presence of /opt/homebrew/bin/container was checked with ls.
- The OpenSSH behaviour behind the ssh-option finding (host-name check, config and agent handling) is from knowledge of OpenSSH, not from a test on this Mac or a same-day web check.
- src/queue.ts, src/docker.ts, src/envvars.ts, src/projects.ts and src/types.ts were only searched and skimmed, not read line by line; src/services.ts lines 1-149 and src/job.ts lines 590-761 (rolling update, health gate) were not read.
- templates/compose (5 files, 100 lines) were counted and listed, not reviewed for content.
- The spec was read only at its head (first 40 lines) and its status table; its 34 requirements were not compared against the code.
- ui/app.ts was not read in full; the estimate that roughly 500 of its 877 lines are old-product screens comes from the positions of its functions, not a line-by-line count.
- The native Swift app was not examined for any old-product code.
- Whether the sealed trial process can reach the app's own port (and so the old API) is another area's question and was not checked here.
- Line counts by category: old-only 3,705 (job, queue, servers, databases, services, applications, projects, envvars, docker, machine, proxy, doors, exposure, status, notifications, api); new-only 1,539 (tryrepo, native, detect, catalog, egress); shared 1,881 (web, store, teams, types, shell, relay, bootstrap, context, crypto, ids, events, terminals, server.ts). Classified by which files import which; api.ts is counted old-only although web.ts borrows three small helpers from it. Tests: about 728 lines old (api, domain, queue, doors, seal, terminals) and 947 new; scripts e2e, seal-check, ui-check, first-run-check (532 lines) are old.
