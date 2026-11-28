# Landscape report for "paste a repo, it runs on a Mac, no Docker" (researched 2026-11-28, web only)

**How to read the sourcing.** [P] = I fetched the page itself today. [API] = read from GitHub's public API today. [S] = search-result snippet only, page not opened. All page reads went through a fetch tool that summarises the page, so "quotes" are as that tool relayed them; I did not see raw HTML. No local file was read or changed and no shell command was run.

---

## 1. Competitors and near competitors

No product I found does all three of: any public repo, native on macOS with no Docker/VM, and confined by a sandbox. The nearest are Pinokio and a tiny project called QuickRun; neither sandboxes.

| Product | What it does | Isolation | Platforms | Price | Licence | Adoption | Weakness vs "any repo, on a Mac, no Docker" |
|---|---|---|---|---|---|---|---|
| **Pinokio** | "1-click launcher for any open-source project"; curated catalogue of mostly AI apps | None at process level. README: "Scripts are isolated by design" means files kept under `~/pinokio`, per-app venv; the stated risk is a script that leaves that folder, caught by human review of "verified" scripts | macOS, Windows, Linux (release assets) | Not stated on site | MIT | 8.4k stars; v8.4.1 published 2026-11-24 | Needs a launcher script per app; no OS sandbox; scripts "can execute arbitrary commands". A 7.2.0 "supply chain protection" feature is [S] only |
| **QuickRun** (fgilde) | Runs a repo from `quickrun.yml` or auto-detects compose, package.json, Python, Procfile, Cargo, Go, etc.; also runs Pinokio repos | README: "executes code from the repository you point it at, with your privileges, outside any sandbox" | Windows, Linux, macOS | Free | MIT | 8 stars | Same idea, no sandbox, negligible adoption |
| **Coolify** | Self-hosted PaaS, "360+ one-click services" | Docker containers | Docs: "Coolify only runs on Linux-based operating systems"; Docker Engine 24+ required | Self-hosted free; Cloud $5/mo for 2 servers, +$3/server | Apache-2.0 | 66.9k stars; v4.7.9 on 2026-11-26; Open Collective self-reports ~$15K MRR, 3,000+ cloud users [S] | Linux + Docker only; for deploying your own app, not trying a stranger's repo |
| **Dokploy** | Same category | Docker | Linux | not checked | GitHub shows no standard licence (NOASSERTION) | 38.7k stars | Same |
| **CapRover** | "automated Docker+nginx" PaaS | Docker | Linux | not checked | NOASSERTION | 15.2k stars | Same |
| **Dokku** | "docker-powered PaaS" | Docker | Linux | Free | MIT | 32.2k stars | Same |
| **Railway** | Cloud PaaS; builds with Railpack | Cloud containers | Cloud | Free $1/mo credit; Hobby $5; Pro $20 | Proprietary | not found | Cloud, account, pay per use |
| **Render** | Cloud PaaS | Cloud | Cloud | Hobby $0 + compute; Pro $25; Scale $499 | Proprietary | not found | Cloud |
| **Vercel** | Front-end/serverless host | Cloud | Cloud | Hobby $0; Pro $20 | Proprietary | not found | Web apps only. The non-commercial rule for Hobby was not on the two pages I read (not verified) |
| **Replit** | Import any public repo via `replit.com/github.com/owner/repo`; "detects your app stack, installs dependencies, and configures run commands" | Cloud containers | Browser | Core $20/mo; Pro $100/mo | Proprietary | ARR ~$500M claimed [S, third-party trackers] | Closest on "one click" but cloud, paid, imports "can consume credits" |
| **GitHub Codespaces** | Cloud dev environment per repo | Cloud VM + devcontainer | Browser/VS Code | 120 core-hours + 15 GB free/month; 2-core $0.18/h | Proprietary | not found | Gives an editor, not a running app; needs devcontainer for good results |
| **Gitpod / Ona** | Now agent environments; site says "Part of OpenAI"; no public prices | Cloud/VPC | Cloud | "Talk to us" | Proprietary | Acquisition announced 2026-06-11; ~2M developers served [S] | Left the consumer space |
| **StackBlitz WebContainers / bolt.new** | Node.js runtime inside a browser tab | Browser tab | Chromium fully; "in beta for Safari" from 16.4 | Bolt: Free, Pro $25, Teams $30/member | webcontainer-core MIT (API has commercial terms, not read); bolt.new MIT | 4.6k / 16.6k stars | Node only; Safari is beta, which matters under a Safari-only rule |
| **CodeSandbox** | Cloud sandboxes | Cloud microVM (not verified) | Browser | Pricing page returned 403 | — | not found | Cloud |
| **Daytona** | "Infrastructure for Running AI-Generated Code" | Cloud sandboxes | Cloud | $200 free compute; vCPU $0.0504/h | No licence detected by GitHub | 71.3k stars | For agents, not people |
| **E2B** | Agent sandboxes | Cloud (Firecracker not confirmed on page read) | Cloud | Hobby $0 + $100 credit; Pro $150/mo | Apache-2.0 | 15.0k stars | Same |
| **Modal sandboxes** | Serverless compute | Cloud | Cloud | Starter $0 + $30/mo credit; sandbox CPU $0.00003942/core-s | Proprietary | not found | Same |
| **Docker Desktop** | Containers in a Linux VM | VM + containers | Mac/Win/Linux | Personal $0; Pro $11; Team $16; Business $24. Paid for "Professional use in larger organizations" (thresholds not on page read) | Proprietary | not found | Needs a Dockerfile and a VM |
| **OrbStack** | Faster Docker/Linux on Mac | Linux VM | macOS | Free "Personal, non-commercial use"; Pro $8/user/mo | Proprietary | not found | Still a Linux VM |
| **Apple `container`** | Linux containers as "lightweight virtual machines on your Mac" | VM | "Mac with Apple silicon"; "designed to run on macOS 26 or later"; "We do not support older versions" | Free | Apache-2.0 | 52.1k stars; 1.7.1 on 2026-11-06 (Containerization 0.54.0) | Linux guests, needs an image; strong isolation but not native macOS |
| **Nixpacks / Railpack** | Detect project type and produce a build plan/image | n/a (builders) | Need Docker/BuildKit | Free | MIT | 3.6k / 1.3k stars; Nixpacks README: "maintenance mode... We recommend using Railpack" | Output is a container image |
| **DevPod / devcontainers** | Open "Codespaces" client; `devcontainer.json` spec | Containers | Any, needs Docker or cloud | Free | MPL-2.0 | 15.3k stars; last push 2025-11-14 (looks stalled) | Needs Docker |
| **Umbrel / CasaOS / Runtipi** | Home-server app stores | Docker | Linux boxes | Free software | Umbrel non-standard; CasaOS Apache-2.0; Runtipi GPL-3.0 | 12.6k / 37.8k / 9.8k stars | Curated catalogue only |
| **mise / Homebrew** | Tool-version manager; package manager | None | macOS/Linux | Free | mise MIT | mise 36.6k stars | Building blocks, not products. Homebrew not checked today |

All star counts and licences: [API] `api.github.com/repos/<owner>/<repo>` except Coolify, Pinokio, apple/container, QuickRun, which are [P] from their GitHub pages. Prices: [P] railway.com/pricing, render.com/pricing, vercel.com/pricing, replit.com/pricing, docs.github.com/en/billing/concepts/product-billing/github-codespaces, ona.com/pricing, bolt.new/pricing, daytona.io/pricing, e2b.dev/pricing, modal.com/pricing, docker.com/pricing, docs.docker.com/subscription/desktop-license, orbstack.dev/pricing, coolify.io/pricing, coolify.io/docs/get-started/installation. Pinokio: [P] raw.githubusercontent.com/pinokiocomputer/pinokio/main/README.md and its releases API; pinokio.co shows a catalogue with tag counts (e.g. "#image-generation (51 apps)") but no user numbers. Replit import: [P] docs.replit.com/getting-started/quickstarts/import-from-github. Ona: [P] ona.com/pricing plus [S] openai.com/blog/openai-to-acquire-ona, siliconangle.com/2026/06/11/openai-acquires-ai-agent-orchestration-startup-ona. WebContainers: [P] webcontainers.io/guides/introduction and /guides/browser-support.

**Videos plus repositories.** The one direct match: **GithubTrends** (githubtrends.app) [P], "watches GitHub Trending so you don't have to", ~30-second video per repo, 597 videos, 441 repos, posted to YouTube/Instagram/TikTok. It links out to GitHub and does not run anything. Other trending trackers seen only as [S]: trendshift.io, gittrend.io. daily.dev, Product Hunt, GitHub Explore and channels such as Fireship were **not checked today**. I found no product that joins discovery, video and one-click run.

---

## 2. macOS sandboxing as the foundation

**Status of `sandbox-exec`.** An online copy of the man page [P, keith.github.io/xcode-man-pages/sandbox-exec.1.html] says the command "is DEPRECATED" and that developers "should instead adopt the App Sandbox feature"; the page is dated March 9, 2017. I did not read the man page on a macOS 26 machine. OpenAI's article "Inside the Codex sandbox" [P, openai.com/index/inside-the-codex-sandbox, dated 2026-11-18] repeats the deprecation wording, notes macOS still ships profiles in `/usr/share/sandbox`, that Chrome/Chromium still rely on it, that the profile language is undocumented by Apple, and that Codex plans to keep using Seatbelt "for the foreseeable future". No removal date from Apple was found. One reported Tahoe failure ("Sandbox failed to initialize" on Darwin 25.2.0, anthropics/claude-code#26095, closed stale) is [S] only.

**Who ships on it today (each read today):**
- **Anthropic sandbox-runtime** [P, github.com/anthropic-experimental/sandbox-runtime, redirects to anthropics/]: "Uses `sandbox-exec` with dynamically generated Seatbelt profiles"; 7.3k stars, Apache-2.0, labelled "Beta Research Preview".
- **Claude Code** [P, code.claude.com/docs/en/sandboxing]: Seatbelt on macOS; "Sandboxing reduces risk but is not a complete isolation boundary."
- **OpenAI Codex CLI** [P, article above]: `/usr/bin/sandbox-exec`, base profile `(deny default)`.
- **Chromium** [P, chromium.googlesource.com/.../sandbox/mac/seatbelt_sandbox_design.md]: "deny resource access by default"; applies the sandbox before loading main code.
- **Bazel** [P, bazel.build/docs/sandboxing]: `darwin-sandbox` "uses Apple's `sandbox-exec` tool"; "you cannot run `sandbox-exec` inside a process that's already being sandboxed".
- **Nix** [P, nix.dev manual conf-file]: "sandboxing only work on Linux and macOS"; default off outside Linux; mechanism on macOS not stated on that page.
- **Cursor**: uses a macOS sandbox per Pillar's findings; its own docs not read.

**Known limits (relevant to Coolimac's design):**
- **Cannot pin to an interface.** [P, snehankekre.com/posts/seatbelt-loopback, 2026-08-06, tested on macOS 15.7.3 only]: the host part of a network rule accepts only `*` or `localhost` ("host must be * or localhost in network address"); `localhost` means any address of the machine, so an inbound rule lets a process bind `0.0.0.0` and the LAN address. `network-bind` covers bind(), `network-inbound` covers listen/accept. Claude Code's docs say the same in effect: with local binding on, "a command that listens on a non-loopback address accepts connections from other machines".
- **Network filtering is by proxy, not by Seatbelt.** All three agent tools allow the sandbox to reach only a localhost proxy port and filter there. Claude Code docs: the proxy "does not terminate or inspect TLS", so allowing broad domains "can create paths for data exfiltration" (domain fronting). Tools that ignore proxy variables (ssh, most database drivers, UDP/QUIC) simply fail.
- **Loopback is a hole.** sandbox-runtime: `allowLocalBinding` "lets the sandboxed process connect to loopback ports without going through the proxy at all" – i.e. every other local service.
- **Apple Events, Mach/XPC, Unix sockets.** `allowAppleEvents` "removes code-execution isolation"; an allowed Docker socket "effectively grants access to the host".
- **Writes that something else later runs.** Shell rc files, `$PATH` directories, editor/agent config.
- **No nesting** (Bazel, above).

**Escapes and CVEs.** Pillar Security, "The Week of Sandbox Escapes" [P, pillar.security/blog/the-week-of-sandbox-escapes, 2026-07-20]: seven findings across Antigravity, Cursor, Codex CLI and Gemini CLI. One CVE listed: **CVE-2026-48124** (Cursor, workspace-controlled hook config led to unsandboxed execution, patched in 3.0.0). Others: Docker socket (GHSA-v4xv-rqh3-w9mc), Cursor venv interpreter (GHSA-p9g2-cr55-cw9c), Cursor Git-directory indirection, Codex "GitPwned" allowlist flaw (patched v0.95.0). The pattern: none broke the kernel sandbox; each wrote something a trusted, unsandboxed component later ran, or used an allow-by-default profile ("a list of things somebody remembered to block that's always one entry short"). I did not find, and did not specifically search NVD for, a kernel-level Seatbelt escape CVE in the last two years: **not found, not exhaustively searched**.

**Alternatives on macOS.** App Sandbox (entitlements; the route Apple's man page points to); Apple `container`/Containerization and Virtualization.framework (a VM boundary, but Linux guests). Endpoint Security was **not researched today**.

---

## 3. Supply-chain risk when installing arbitrary repositories

**Incidents (2025–2026):**
- **Shai-Hulud**, Sept 2025: "over 500 packages" per CISA [S, cisa.gov alert 2025-09-23]; second wave Nov 2025 [S, unit42.paloaltonetworks.com/npm-supply-chain-attack].
- **"ChainDrop"**, identified 2026-08-04 [P, elastic.co/security-labs/threat-command/shai-hulud-chaindrop-npm-supply-chain]: "over 400 unique npm packages", including `keyv`. Trigger is a **`preinstall`** hook; a dropper fetches the `bun` runtime and runs an obfuscated payload; steals 300+ credential patterns (AI tool keys, cloud, GitHub, SSH, npm tokens); "cross-platform, targeting Linux, macOS, and Windows". Notably it also plants a `SessionStart` hook in `.claude/settings.json` and a `folderOpen` task in `.vscode/tasks.json`, so a repository can attack on open, not only on install.
- Further 2026 activity, all [S]: "Mini Shai-Hulud" waves April–May (Unit 42); a return in September (itpro.com citing Aikido).
- **PyPI**, all [S]: LiteLLM 1.82.7/1.82.8 and Telnyx, March 2026 (securitylabs.datadoghq.com); mistralai 2.4.6 and guardrails-ai 0.10.1, May 2026; Microsoft `durabletask`, 2026-05-19 (stepsecurity.io). An October 2026 LiteLLM incident has a single weak source.

**Current best practice:**
- **npm 12** (GA 2026-07-08) [P, socket.dev/blog/npm-12]: dependency `preinstall`/`install`/`postinstall` scripts "do not run unless you allow them"; unapproved scripts are skipped with a warning (install still succeeds; native modules then fail at runtime); `npm approve-scripts`; git and remote-URL dependencies no longer resolve by default (`--allow-git`, `--allow-remote` default `none`); `strict-allow-scripts` for a hard error.
- **pnpm** [P, pnpm.io/supply-chain-security]: build scripts run only if listed in **`allowBuilds`**; `strictDepBuilds` on by default (install fails on an unapproved build script); `dangerouslyAllowAllBuilds` re-enables all; `blockExoticSubdeps` on by default; **`minimumReleaseAge` "defaults to 1440 (1 day)"**; `trustPolicy: no-downgrade`. The page no longer mentions `onlyBuiltDependencies`; which pnpm version introduced each was not on the page.
- **Soak period, token hygiene, npm 12+** (Elastic's own list).
- **Egress allowlists with a deny-default sandbox** (section 2). Caveat that matters to this product: script blocking covers dependencies' scripts. The repository's own code is run on purpose, so only the sandbox and the egress filter protect against it.

---

## 4. Hosting from a home Mac

- **Cloudflare Tunnel** [P, developers.cloudflare.com/.../cloudflare-tunnel]: outbound-only `cloudflared`, "without a publicly routable IP address". Quick Tunnels [P, .../trycloudflare]: "You do not need a Cloudflare account or domain"; 200 concurrent requests; no Server-Sent Events; "for testing and development". **Whether named tunnels are free, and any bandwidth terms, I could not confirm on a Cloudflare page today**; a free Zero Trust plan for under 50 users is [S]. Video-streaming restrictions on free plans are disputed in [S] sources.
- **Tailscale Funnel** [P, tailscale.com/kb/1223/funnel]: "available for all plans", in beta; ports 443, 8443, 10000 only; only `tailnet-name.ts.net` names, no custom domains; "non-configurable bandwidth limits"; TLS only. Personal plan $0, up to 6 users, "non-commercial use only"; Standard $8/user/mo [P, tailscale.com/pricing].
- **ngrok** [P, ngrok.com/pricing]: Free = $5 one-time credit, 1 GB transfer out, 20k HTTP requests, 3 endpoints, 1 dev domain; Hobbyist $10/mo ($8 annual); Pay-as-you-go $20 base. Interstitial page not confirmed.
- **Residential ISP terms.** Example read today, Xfinity AUP [P, xfinity.com/corporate/customers/policies/highspeedinternetaup]: prohibits running "dedicated, stand-alone equipment or servers from the Premises that provide network content" to outsiders (web hosting named), and any use other than "personal and non-commercial residential use". One US ISP only; others not checked. Tunnels hide the inbound port but do not change the contract.
- **HTTPS for local names** [P, developer.mozilla.org/.../Secure_Contexts]: hosts ending `.localhost`, `localhost`, and `127.0.0.0/8` are "potentially trustworthy", so `name.localhost` over plain HTTP counts as a secure context. Safari's actual behaviour was not on that page and not tested.
- **Hosted Macs.** MacStadium [P, macstadium.com/pricing]: M2.S Mac mini $109/mo; M4.S (M4, 16 GB) $149/mo; M4.M $249; M4.L (M4 Pro, 48 GB) $349. Scaleway: M4-S €0.22/h or €149/mo [S; pricing page returned 403]. AWS EC2 Mac: 24-hour minimum host allocation [P, aws.amazon.com/ec2/dedicated-hosts/pricing]; mac-m4.metal $1.23/h and mac2.metal $0.65/h in us-east-1 are [S] from third-party sites, some of them competitors.

---

## 5. Legal and platform risk (facts, not legal advice)

- **YouTube scraping.** Terms of Service [P, youtube.com/static?template=terms, dated 2023-11-06] forbid access "using any automated means (such as robots, botnets or scrapers)" except public search engines per robots.txt or with written permission. Developer Policies [P, developers.google.com/youtube/terms/developer-policies]: API clients "must not... directly or indirectly, scrape". Scraping results pages is plainly against both.
- **YouTube Data API quota today** [P, developers.google.com/youtube/v3/determine_quota_cost and /getting-started]: default is "100 `search.list` calls... and 10,000 units per day combined for all other endpoints". This is a search-specific cap of 100 searches a day per project (different from the older 100-units-per-search model) and is the binding constraint for a video-beside-repo feature. `videos.list` costs 1 unit.
- **Embedded player.** ToS: "You may also show YouTube videos through the embeddable YouTube player." Developer Policies: must not "modify, build upon, or block any portion or functionality of a YouTube player", must not interfere with ads, "must not charge users to watch content in an embedded YouTube player", stored API data refreshed or deleted within 30 days, must link YouTube's ToS and have a privacy policy referencing Google's.
- **YouTube naming** [P, developers.google.com/youtube/terms/branding-guidelines]: never use "the YouTube name or any abbreviation, acronym, or variant" (examples "YT", "You-Tube") in an app name. "Tube" alone is not mentioned on that page. Wider trademark practice around "-Tube" names, and prior use of the name "BitTube" by others, were not checked.
- **GitHub.** REST API: unauthenticated "60 requests per hour", authenticated 5,000 [P, docs.github.com rate-limits page]. Acceptable Use Policies [P]: scraping is defined and "does not refer to the collection of information through our API"; excessive automated bulk activity and "significantly excessive" bandwidth are prohibited. ToS section H [P]: API abuse may bring suspension; "You may not share API tokens to exceed GitHub's rate limitations." robots.txt [P]: `/trending` is not disallowed for general agents; header says "If you would like to crawl GitHub contact us" and points to the API. There is no Trending API; a published limit for anonymous `git clone` was **not found**.
- **Git trademark** [P, git-scm.com/about/trademark]: Software Freedom Conservancy holds the mark. Permitted without permission: "[Product Name] for Git". Explicitly not permitted: using the mark "as a syllable in a new word or as part of a portmanteau (e.g., "Gitalicious", "Gitpedia") used as a mark for a third-party product or service". GitHub and GitLab are named exceptions with prior licences. **"GitTube" falls squarely inside the prohibited pattern as written.** "BitTube" does not contain the mark.
- **Coolify.** Licence Apache-2.0 [P, repo page]. coolLabs Terms [P, coollabs.io/terms-of-service, updated 2025-03-23]: "The coolLabs name, logos, branding, and trademarks remain the property of coolLabs Solutions Kft." and "may not be used without our prior written consent". No dedicated Coolify trademark policy and no software-class registration was found; the COOLIFY registrations seen on Justia belong to unrelated appliance companies [S]. Whether "Coolimac" is confusingly similar is a legal judgement I cannot make. A clean-room clone reuses no code, so Apache-2.0's code terms do not bite, but the licence does not license the name.
- **AGPL and friends.** gnu.org returned HTTP 429 three times, so the AGPL text was **not read today**. From general knowledge, unverified today: running an unmodified AGPL program for yourself carries no duty; section 13 applies when you modify it and let others use it over a network; GPL-family duties otherwise attach to distribution. "Put it online" for other people is where this changes.

---

## 6. The market

- **GitHub scale** [P, github.blog Octoverse 2026]: "more than 225 million" developers; 17.9 billion pushes; public repositories 9.0M (2022) to 25M (2026) per a chart caption; agents started over 40% of pull requests by September 2026. No figure for non-developers or for how many people try other people's repositories: **not found**.
- **AI app builders** [all S, third-party trackers]: Lovable ~$500M run-rate claimed June 2026; Replit ~$500M ARR with a $1B end-2026 target; "vibe coding" market estimates range from $450M (2025) to $4.7B to $7.06B (2026). The spread shows these are not reliable.
- **PaaS** [S]: 2026 estimates of $90.8B, $140.6B and $196.7B from three firms. **Self-hosting** [S]: ~$20B for "self-hosted cloud platform" (Polaris, Grand View); r/selfhosted between 418K and 875K members depending on tracker. Treat all as soft.
- **How often repositories fail to run.** No clean "X% of READMEs fail" number: **not found**. Nearest evidence:
- Pimentel et al., Jupyter notebooks from GitHub: of 863,878 attempted executions, "only 24.11% executed without errors, and only 4.03% produced the same results" [S, link.springer.com/10.1007/s10664-021-09961-9].
- Automated-setup research gives a ceiling: Repo2Run reports 86.0% on 420 Python repositories [P, arxiv.org/abs/2502.13681], with a loose success test; ExecutionAgent 66% on 50 repos and Installamatic 29–52% [S, as reported in later papers]. Even LLM agents with retries fail on a meaningful share; a rules-based detector will fail on more.
- **Monetisation that has worked for comparable tools** (as read today): open-source core plus a cheap managed service and sponsors (Coolify: $5/mo cloud; self-reported ~$15K MRR and ~$4.5K/mo GitHub Sponsors [S]); free for personal, paid for commercial use (OrbStack $8/user/mo; Docker Desktop; Tailscale); subscription plus usage credits (Replit, Bolt, Railway); pure usage (E2B, Modal, Daytona). Pinokio shows no price. I found no evidence of a paid local "repo runner".

---

## 7. Patterns worth copying

1. **Railpack's plan-as-data** [P, railpack.com/architecture/overview]: each language has a provider that first checks whether it applies (Node looks for `package.json`), then contributes steps, caches and a start command to a JSON build plan (Steps, Caches, Secrets, Deploy); config from `RAILPACK_` variables or a file is applied after detection; map-ordered inputs make the same repo yield the same plan. Borrow the split: detection produces an inspectable plan; a separate executor runs it. That plan is also what can be shown to the person before running.
2. **Read the repo's own declarations first.** `devcontainer.json` gives `forwardPorts`, `postCreateCommand`, `postStartCommand`, `containerEnv`, `hostRequirements` [P, containers.dev/implementors/json_reference] – usable as hints for port and start command without Docker. QuickRun's detection order (compose, package.json scripts, Django/Streamlit/Gradio/FastAPI, Procfile, Makefile, Cargo, Go) and its `quickrun.yml` / Pinokio-script compatibility are a ready checklist.
3. **Version pinning via mise** [P, mise.jdx.dev/configuration.html]: reads `mise.toml` and `.tool-versions`; idiomatic files such as `.nvmrc` and `.python-version` are read only "once you enable them for a tool". Railpack pins one mise version per release for reproducibility.
4. **Sandbox design from Codex / sandbox-runtime / Claude Code:** start from `(deny default)`; writes deny-by-default, reads deny-then-allow (deny the home directory, re-allow the project); the only network route is one localhost proxy port; the proxy resolves the name itself and drops loopback, link-local, metadata and the host's own addresses (Claude Code added this in v2.1.284); never take sandbox-widening options from files inside the checked-out repository (sandbox-runtime: "never from project-local files in a checked-out repository"); keep Apple Events and Unix sockets off; treat local binding as a known hole.
5. **Chromium's ordering:** apply the sandbox before any untrusted code or its libraries load, and re-audit profiles on every macOS release.
6. **Pillar's lesson:** block writes to anything a trusted component later executes – `.vscode/tasks.json`, `.claude/settings.json`, git hooks and `fsmonitor` config, virtualenv interpreters, shell rc files. This applies directly to a product with an editor and a "run code" box beside the sandbox.
7. **Install hygiene:** pnpm's `allowBuilds` + `strictDepBuilds` + `minimumReleaseAge`; npm 12's default-off scripts and `approve-scripts`. Show the person which packages want to run build scripts rather than forcing all on.
8. **Pinokio's catalogue model:** human-verified scripts "frozen under the official GitHub organization", readable JSON, everything under one folder. The trust comes from review, which is what a sandbox can replace.
9. **WebContainers' idea** (run front-ends in the browser with nothing installed) matches the existing Vite path, but depends on SharedArrayBuffer and cross-origin isolation, and Safari support is labelled beta.
10. **Replit's URL trick:** `replit.com/github.com/<owner>/<repo>` – prefixing the GitHub path is the lowest-friction "try it" entry point seen.

---

## Most important things I could NOT verify

1. **`sandbox-exec` on macOS 26 itself.** Deprecation wording comes from an online man-page copy dated 2017 and OpenAI's article; I did not run it or read the man page on Tahoe, and Apple has published no removal date that I found.
2. **Seatbelt's interface limit on macOS 26.** The "host must be * or localhost" finding is one blog post tested on macOS 15.7.3.
3. **Kernel-level Seatbelt escape CVEs, 2024–2026.** Not found; NVD and Apple security notes were not searched systematically.
4. **Cloudflare Tunnel's free terms and bandwidth rules** – not confirmed on any Cloudflare page read today.
5. **AGPL/GPL text** – gnu.org refused the fetch (429); section 5's licence statements are from general knowledge.
6. **Trademark registrations** for "Coolify", "Coolimac", "BitTube", "GitTube" – no registry search was done; only policy pages were read. The Git policy's portmanteau rule is read and clear; its enforcement practice is not known.
7. **Vercel Hobby's non-commercial rule, Docker Desktop's size/revenue thresholds, CodeSandbox and Scaleway prices, AWS Mac hourly prices** – not on the pages I could open (or pages blocked); figures given are [S] or absent.
8. **Pinokio's user numbers and its 7.2.0 supply-chain feature; Pinokio's own manual** (page did not load).
9. **Every market size and ARR figure** – third-party estimates that disagree with each other by multiples.
10. **How many people try others' repositories, and README failure rates** – no direct published number found.
11. **Not researched at all today:** daily.dev, Product Hunt, GitHub Explore, awesome lists, Fireship-style channels as discovery; Homebrew; Endpoint Security; Cursor's own sandbox docs; Apple's Containerization repo separately from `container`.
12. All quotes passed through a summarising fetch tool; wording should be re-checked against the live page before being reused publicly.
