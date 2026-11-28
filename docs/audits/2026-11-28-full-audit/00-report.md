# Coolimac: full audit, 28 November 2026

## How this was made, and how to read it

Nothing in the project was changed. Each statement below carries one of these marks:

- **[T]** tested by me, with stand-in files in my scratch folder, using the project's real seal text.
- **[R]** read by me in the code or documents.
- **[A]** read by a background reader in the code. "Held" means a second reader tried to knock it down and could not. Readers ran nothing unless stated.
- **[W]** a web page fetched today by the research reader. Its quotes passed through a summarising tool.

Not done: `npm test` was not run, neither app was driven, and no real repository was tried, because another session is working here. `npx tsc --noEmit` was run and printed no errors.

Forty readers were used in total: 3 background reads, then 10 area reads and 26 skeptics.

---

## 1. What Coolimac is

Coolimac takes the address of a public GitHub repository and tries to make it run on your Mac, safely, with one press. **[R]** `src/tryrepo.ts`, `src/detect.ts`, `src/native.ts`

The steps:

1. **Ask GitHub** for the repository's main branch, licence and description, then download the files as one archive.
2. **Work out what it is** by reading its files, without running anything: a plain page, a Node, Python, Go or Rust program, or a command-line tool. Docker-only repositories and desktop apps are turned away with the reason.
3. **Choose a lane.**
   - *Browser tab:* a small Vite front-end is handed to the browser by Coolimac's own small server. Nothing is installed into the repository.
   - *Sealed on the Mac:* everything else is installed and started inside "the seal".
4. **The seal** is macOS's built-in sandbox with a rule file Coolimac writes for each run. It refuses reading your home folder, writing outside the repository's own folder, the clipboard, the keychain, other apps, and every outgoing connection except one.
5. **The one way out** is a small proxy inside Coolimac. It passes a connection only to public internet addresses on the two web ports, never to this Mac or your home network.
6. **Watch it:** wait for a page to answer, record what it prints, stop it at 4 GB of memory, put it to sleep after 20 unused minutes.
7. **Around that:** a catalog of what was tried, YouTube videos about each repository, a files editor, "write code and run it", and "Put it online", which keeps a program running and reachable at `name.localhost` through port 8389.

There are two apps doing the same job: a web app in TypeScript and a Mac app in Swift. Each has its own complete engine written by hand. **[A]** About 60–65% of the Swift code restates the TypeScript.

## 2. The family and its history

| Date | What happened | Source |
|---|---|---|
| 15 Oct | reapp begins: your tool that studies a product and builds a clone | **[A]** git |
| 21–22 Oct | git-tube begins: clone, detect, run a repo, in Docker or straight on the Mac | **[A]** git |
| 25–27 Oct | compiler written: browser-tab runner ("glasspane") and "pens" | **[A]** file dates |
| 8 Nov | BitTube gains video picks, feeds, Shorts | **[A]** git |
| 14–15 Nov | Hosted GitTube specified and started in a product copy; 167 commits by 21 Nov | **[A]** git |
| 20–21 Nov | 60 popular repos tried by the old product; 5 started | **[A]** document only |
| 21 Nov | A second run wrote into your home folders; a cleanup line deleted your home folder; recovery | **[A]** document only |
| 22 Nov | Audit of the recovered product: 187 findings, judged dead. The same day reapp generated coolify-macos in about two hours, and a fresh gittube was started with documents and no code | **[A]** git, documents |
| 26 Nov | coolify-macos moved into an Apple Linux machine with a relay | **[R]** git |
| 27 Nov | Audit says that work did not serve the product; 86 minutes later, the Linux machine is switched off and repos run directly on the Mac; Swift app added | **[R]** git |
| 28 Nov | 35 commits: tab lane, catalog, videos, editor, online; 34 real repositories tried | **[R]** git, plan |

Three facts stand out:

- **Coolimac is seven days old and has changed direction five times.** **[A]** Each earlier direction left code and documents behind that still look live.
- **The research behind the original clone never saw Coolify run.** **[A]** The vault says so itself: it read 37 files of the repository as web pages.
- **Your description today differs from every document.** You say BitTube is the front and Coolimac is the back. The documents call BitTube your playground and GitTube the product. No file records the new arrangement, and BitTube's code has no link to Coolimac at all. **[A]** searched for "coolimac", "coolify" and "8389"

## 3. The idea, the space and the value

**The idea.** See a repository, watch a video about it, press once, and it runs safely on a Mac with no Docker and no Linux machine.

**The gap is real.** **[W]** The research reader checked about 25 products and found none that does all three of: any public repo, native on macOS, and confined by a sandbox.

- **Pinokio** is the nearest (8,400 stars): one-click launch of open-source apps. It needs a script per app and has no sandbox.
- **QuickRun** has the same idea, says in its own README that it runs code "outside any sandbox", and has 8 stars.
- **Replit** imports any public repo, but in the cloud and paid.
- **Coolify, Dokploy, Dokku, CapRover** are all Linux and Docker.
- **GithubTrends** is the one product joining videos and repositories. It links out and runs nothing.

**The foundation is used by serious products.** **[W]** Claude Code, OpenAI's Codex, Chromium and Bazel all use the same macOS sandbox today. Apple's manual marks the command as deprecated and gives no removal date.

**The problem is real and hard.**

- The old product started 5 of 60 repositories. **[A]** document
- Research systems that use AI with retries reach 29–86% depending on how success is judged. **[W]**
- Coolimac's plan says 21 of 34. A reader counting only pages someone actually looked at got 8 of 34, about 24%. The sample was also favourable. **[A]**

**The danger is real.** **[W]** One 2026 npm attack ("ChainDrop") hit over 400 packages, ran on install, and stole keys on macOS.

**What is unproven.**

- Demand: no figure was found for how many people want to try other people's repositories.
- A buyer: no paid local "repo runner" was found.
- Market sizes: the estimates disagree with each other by multiples.

**Verdict on the idea: A−.** A real gap, real pain, and a foundation the best teams trust. The product's whole value rests on two numbers that are not yet measured: how many repositories really run, and whether the seal really holds.

---

## 4. The audit, area by area

### 4.1 The seal — grade D today

**What is good.** **[R]**

- The proxy looks a name up itself, refuses it if any address is private, and connects to the address it checked.
- The sealed program's settings are built from nothing, so none of your keys or tokens are handed in.
- The Mac's services are refused by default, with a short allowed list.

**What breaks it.** Coolimac's own unsealed code keeps its working files inside the one folder the sealed program may write to.

1. **The output log.** **[T]** A sealed program was refused a direct write to a file outside its folder. It replaced `output.log` with a link to that file, and Coolimac's log writer then added the program's text to it. Aimed at a shell start-up file, that is code running on your Mac with no seal. The Mac app opens the log the same way. **[R]** `Engine.swift` 368–391, not run
2. **The seal file.** **[T]** A sealed program overwrote its own `seal.sb` with a rule that refuses nothing. Both apps rewrite the file before each start; whether a program can win the moment in between was not tested.
3. **Stopping.** **[T]** After Coolimac's stop, a detached child was still running. The memory check and the port check also miss such a child. **[A]** held
4. **No limits.** **[A]** No limit on processor, disk, number of processes, download size or log size. Memory is checked only once a page is up, not during install.
5. **The seal allows by default.** **[A]** A sealed listing read `/opt/homebrew/var`, where local databases live. Codex and Chromium start from "refuse everything" and add what is needed. **[W]**
6. **Shared folders.** **[A]** Every Python trial can write the shared folder of Python versions, so one repository can replace the Python the next one uses.

**The pattern to copy.** **[W]** A security firm published seven sandbox escapes in Cursor, Codex and Gemini this July. None broke the sandbox itself; each wrote something a trusted part later ran. Findings 1 and 2 are the same class.

**To reach A+.** Keep everything Coolimac itself reads or writes outside the folder the program can write. Hand the seal over as text, not a file. Switch to refuse-by-default. Kill by more than the group. Add limits. Add a hostile test repository that tries each trick.

### 4.2 The web server and sign-in — grade C−

- **The sign-in cookie reaches every tried program.** **[A]** held, rated high. Browsers share cookies across ports of one address, and tried pages open on the same address as Coolimac. The full theft chain needs one browser step nobody tested.
- **The member list sends every member's password hash.** **[A]** held
- **A removed member keeps reading that team's trials and files.** **[A]** held
- **Any account can create more accounts, and every account can run code on the Mac.** **[A]** held
- **No limit on password guesses.** **[A]**
- **Sign-ins live only in memory and never expire on the server.** **[R]**

Good enough for one owner on one Mac. It is not safe to give another person an account.

**To reach A+.** Serve Coolimac and each tried page on different names so the browser never shares the cookie. Check which name a request was sent to. Replace the long chain of route checks with one table that states the role each route needs.

### 4.3 The browser-tab lane — grade D+

The design is clear and small. Two faults were rated critical by the reader and were not put to a skeptic (the cap was reached):

- **One repository can replace a shared package for all later ones.** **[A]** The version text in a repository's `package.json` goes to npm unchanged, and npm's alias form lets it install a different package under the name `react`.
- **Package code runs on the Mac.** **[A]** The tab server loads packages into itself to list what they offer. The on-screen line "none of its code runs on this Mac" is true for the repository's own files and not for the packages it names.

It also has no automated test. **[R]** the plan says so

**To reach A+.** Accept only plain version numbers. Stop loading package code. Make the store read-only to the tab server. Ship the compilers with the app at fixed versions.

### 4.4 Working out how to run a repository — grade C+

The rules are honest and explain refusals well. They were grown one real failure at a time: 27 faults in a day. **[R]**

- **The run-rate is not measured.** **[A]** There is no stored list of repositories with expected results. One rule change already broke a repository that had run before, and it was noticed by chance.
- **Any `package.json` makes it a Node project,** which hides the real language. **[A]** held. This was the old product's second largest cause of failure.
- **Only Python gets the version a project asks for.** **[A]** held
- **No way to give a project its settings or keys.** **[A]**
- **The rules are written twice by hand,** in TypeScript and Swift. **[A]** The reader found ten concrete places where the two would disagree.

**The pattern to copy.** **[W]** Railpack splits the work: each language contributes steps to one plan held as data, and a separate part runs the plan. The plan can be shown to the person before anything runs.

**To reach A+,** in this order:

1. A checked-in set of real repositories, each pinned to a commit with its expected result, and one script that prints a percentage.
2. The plan stored as an editable recipe you can approve.
3. Versions provided for Node, Go and Rust (the `mise` tool does this).
4. Scored choices in place of first match.
5. One copy of the rules.
6. An AI planner last and narrow, producing a recipe that code checks.

The reader's own estimate, not measured: about 55–65% verified after items 1–5.

### 4.5 Reliability as an always-on server — grade D+ (C+ as a personal tool)

- **A repository can crash the whole app.** **[A]** held, rated high. A folder named `readme` makes an unguarded read fail with nothing catching it. Not run.
- **The catalog can be wiped.** **[A]** held, rated high. `catalog.json` is rewritten in place; a half-written file reads as empty and is then saved over. **[R]** I saw the same in `src/catalog.ts`
- **Nothing restarts the app** if it dies, and sealed programs then run on unwatched. **[A]**
- **The one thread is blocked** by system calls on timers, per trial. **[A]**
- **No log file and no health page** for you. **[A]**

**To reach A+.** Catch the crash paths. Run under macOS's own service keeper. Record every started program so it can be found after a restart. Move the three JSON files into the existing database. Use one supervisor loop in place of a timer per trial.

### 4.6 The Mac app — grade C−

- It has the same seal weaknesses as the web app. **[R]** read, not run
- **A hostile page in its window is not behind the proxy.** **[A]** It can call other programs on this Mac and your network, within ordinary browser rules.
- **Opening the app twice deletes the first window's running repositories.** **[A]**
- **It cannot be given to another person.** **[A]** ran `codesign`: it is signed ad hoc, not notarised, and Apple silicon only. "Put it online" tells the person to run a developer command.
- **The test that holds the two apps together can pass on an old build.** **[A]** The app you open was built at 13:21; the build the test checks was built at 14:16.

**Recommendation: one engine.** Make the Mac app a window around the single TypeScript engine. Every rule and every security fix then lands once. The cost is bundling a runtime, roughly 60–100 MB by the reader's estimate.

### 4.7 The web page and the design — page C+, design C−

**Good.** Text from outside is escaped consistently; no injection path was found. **[A]** The wording is honest.

**Weak.** **[A]** from the proof pictures and code

- The menu disappears in a window narrower than 1024 px. Held, rated medium.
- Redrawing wipes what you typed.
- Failure reasons are raw program output that runs across the buttons. Held, rated medium.
- States have no colour or progress sign in the web app.
- A row carries up to twelve equal buttons.
- The running app and its video cannot be seen together in the web app.
- The old Coolify menu, "root user" and "Root Team" still sit in front of the person.
- The Mac app's Remove deletes with one click and no question.

**The one screen that matters,** the same in both apps:

- Top: the repository's name, a coloured state, a "Sealed" badge and the licence.
- Centre: the repository running live.
- Right: the video beside it.
- Each state gets one main action.

### 4.8 Tests — grade C

**Good.** The seal tests run real attempts under the real seal. **[A]**

**Weak.**

- No test has a sealed program attack Coolimac's own files, which is exactly where the seal breaks. **[A]** held
- Process containment is tested only with well-behaved programs. **[A]** held
- "Put it online", sleeping and waking, the tab server and the page's own routes have no automated test. **[A]**
- `prove-real.ts` cannot fail: it always exits as a success. **[A]**
- Nothing runs automatically.

**To reach A+.** Add hostile stand-in repositories beside the polite ones. Make every "refused" test first prove the action works without the seal. Add one gate script that must pass before a commit.

### 4.9 Documents — grade C−

- **`docs/STATUS.md`, the file every session reads first, is false today.** **[R]** It says no real repository has been run; the plan of the next day records 34.
- **`CLAUDE.md` describes a different product.** **[R]** It says TypeScript only, a clone of Coolify, and no port.
- **"Done" is used for rows whose own text says the button was not pressed.** **[A]**
- **Twenty-one changed files are uncommitted,** a finished feature among them. **[R]** `git status`

The per-plan records are candid. The entry points are not, so you cannot learn the true state from them.

**To reach A+.** One plain status page with fixed headings. Replace "done" with "seen working", "built, not seen" and "not built", per app.

### 4.10 The old Coolify code — grade C

- It is about 3,700 lines, half the server code. **[A]**
- It is not really off: only the Linux machine is. The whole old programming interface still answers by default. **[A]** A skeptic lowered this to medium.
- Two held findings:
  - An application can be pointed at another team's private key. **[A]**
  - A signed-in person can make the app connect to any address, outside the seal's public-only rule. **[A]**

**Recommendation.** Tag it in git, then remove it from the running app. Your rule is now "Coolimac is the server", and the only job of this code is managing separate Linux servers.

### 4.11 BitTube, the front — connection grade: not started

- **BitTube runs strangers' code with no sandbox today.** **[A]** read in its code
  - Its Mac-direct runner uses your own account and passes its whole environment to the program.
  - Its Docker runner starts a stranger's compose file as written.
  - Its interface on port 4870 has no sign-in and accepts requests from the pages of the apps it runs.
- **The join point exists.** **[A]** BitTube has one runner interface with six operations and two runners behind it. A third runner that hands the work to Coolimac is the natural place. This is the highest-value step in the family: it gives BitTube a seal it has never had.
- **Worth keeping from BitTube:** its video judging rules (pure, tested), its page reader, and its single place for asking Claude.

### 4.12 Rules of other parties

- **YouTube.** **[W]** Its terms forbid reading its results pages by program. Both Coolimac and BitTube do this. **[R]** `src/catalog.ts` The official interface allows 100 searches a day. Embedding the player is permitted.
- **The name GitTube.** **[W]** The Git trademark policy forbids "Git" as a syllable in a new product name. "BitTube" does not contain it. Whether "BitTube" is already used by someone else was not checked.
- **Coolimac and Coolify.** **[W]** Coolify's owner reserves its name. Whether "Coolimac" is too close is a legal judgement no reader could make.
- **GitHub.** **[W]** 60 questions an hour without a sign-in. Coolimac asks without one. **[R]**
- **Serving from home.** **[W]** One US provider's terms forbid running servers for outsiders. Yours were not checked.

---

## 5. Scorecard

| Area | Today | What decides A+ |
|---|---|---|
| The idea | A− | Two measured numbers: run-rate and seal |
| Space and value | B | A named first user who is not you |
| The seal | D | App files out of the program's reach; refuse by default; limits; hostile tests |
| Web server and sign-in | C− | Separate names for app and trials; a route table |
| Browser-tab lane | D+ | No package code run; read-only store |
| Working out how to run | C+ | A measured set; recipes; one copy of the rules |
| Reliability | D+ | Crash guards; kept alive by macOS; one supervisor |
| Mac app | C− | A window around the one engine; signed and notarised |
| Web page | C+ | Typing survives redraws; narrow windows work |
| Design | C− | The one repository screen |
| Tests | C | Hostile repositories; one gate |
| Documents | C− | One true status page |
| Old Coolify code | C | Removed from the running app |
| BitTube connection | not started | Coolimac as BitTube's third runner |

It is a strong seven-day prototype with careful sealing rules and honest wording. It does not yet keep the promise on its own screen, "sealed so it cannot reach your files".

## 6. The order of work I recommend

1. **Make the seal true.** Fix the log, the seal file, stopping and limits in both apps, with a hostile test for each. Until then, try only repositories you trust.
2. **Stop the two data-loss paths.** The `readme` crash and the catalog wipe.
3. **Measure.** Build the stored set of real repositories and the one number.
4. **One engine.** The Mac app becomes a window around it; the old Coolify code comes out.
5. **Join BitTube.** Coolimac becomes BitTube's third runner.
6. **Raise the run-rate** against the measured number: versions, recipes, scored choices.
7. **The one screen,** in both apps.
8. **Only then, other people.** Separate names, accounts, quotas, and the YouTube and naming questions.

## 7. On pattern

One pattern runs through this audit, and it is the one your note points at. The project grew by flow: 27 faults found and fixed one at a time, five directions in seven days. Nothing fed the result back in, so a fix for one repository broke another and nobody saw it. The measured set in step 3 is the loop: each change is run against everything that worked before. A second pattern repeats across the seal findings and across this summer's published escapes: the trusted side handling something the untrusted side controls. Learning to spot that one shape would have found findings 1 and 2 before they were written.

## 8. Decisions that are yours

- Whether BitTube is the public front, or GitTube is, and under which name.
- Whether the old Coolify code is removed.
- Whether the Mac app becomes a window around the one engine.
- Whether videos move to YouTube's official interface with its limit of 100 searches a day.

## 9. Not checked

- The three seal weaknesses were shown with stand-in files, not through the running apps.
- Whether a program can win the timing gap on the seal file.
- The cookie theft chain's browser step.
- Whether BitTube's or Coolimac's tests pass.
- Every market figure.
- Trademark registers.
- Apple's sandbox on macOS 26 beyond what this session ran.
- 32 serious findings were not put to a skeptic because the cap was reached.

One leftover: a link pointing at `~/.zshrc` sits in my scratch folder from a reader's test. Nothing was written through it and I have not deleted it.


---

## Who checked what (added the same day)

**Checked by this session (me):**

- **Sign-ins.** I read `src/web.ts`. Line 29 keeps sign-ins in a list held in memory (`sessions = new Map`). Lines 43–53 look a sign-in up by its cookie value only, and set a cookie lasting 30 days. No line in that file removes an old sign-in except sign-out (line 159).
- **The three seal weaknesses.** Tested in my scratch folder, as described in section 4.1.
- **The catalog file.** I read `src/catalog.ts` lines 60–62: it is rewritten in place, and a file that cannot be read is treated as empty.
- **YouTube results pages.** I read `src/catalog.ts` lines 103–108 and 173–175: it fetches `youtube.com/results` with a Safari identity.
- **GitHub without a sign-in.** I read `src/tryrepo.ts` line 41: the request carries no token.
- **History.** `git log` and `git status`, run by me.
- **Status and plan files.** `docs/STATUS.md`, both plans and the 27 November audit, read by me.

**Not checked by this session. Each of these is a background reader's report:**

- **Everything about BitTube (section 4.11),** `git-tube`, `gittube`, `compiler`, reapp and the research vault. One reader read their code and documents; I opened only their top-level listings and status files.
- **Everything marked [A] in sections 4.2 to 4.10,** except the items listed above. This includes "no automated test for Put it online, sleeping and waking". That came from a reader who read every file in `test/` and `scripts/`; I only listed those folders and counted the tests per file.
- **Everything about the Mac app** beyond the lines of `Engine.swift` I quoted earlier (345–352, 366–392, 448–456).
- **Everything marked [W]: the market, competitors, prices, YouTube and GitHub terms, the Git trademark policy, Coolify's terms.** One reader fetched the pages today; I fetched none. The pages it names for the two claims the check singled out:
  - *"The gap is real":* Pinokio's README on GitHub, the QuickRun repository page, Replit's "import from GitHub" documentation, Coolify's installation page, and the public GitHub record of about twenty other products.
  - *"No paid local repo runner was found":* this is an absence across the pricing pages it read (Pinokio's site, OrbStack, Docker, Replit, Bolt, Railway and others). It is not proof that none exists.
- **Trademark registers** were searched by nobody.

**How to weigh them:** a "held" [A] finding was read by two separate readers, and none of those were run. A plain [A] finding was read by one. A [W] statement is one reader's reading of a page through a summarising tool.
