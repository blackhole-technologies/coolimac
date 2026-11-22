# Coolify for macOS — Spec

**Date:** 2026-11-22 · **Frozen:** yes (revise by a new dated copy; archive this one) · **Research vault:** `/Users/alchemy/Vaults/coolify-macos` (start at `Home.md`) · **Original:** github.com/coollabsio/coolify `main`, read with REA 6.9.0-reapp.3 and reapp's WebKit captures on 2026-11-22.

## What the product is

A macOS app for Apple-silicon Macs that does what Coolify does: a self-hosted platform-as-a-service. The user owns some servers (remote Linux machines reached over SSH, plus the Mac's own Linux Docker engine as the "localhost" server). In the app they organise work as Team → Project → Environment → Resource. A resource is an application (from a git repository, a Dockerfile, a Docker image or a Compose file), a standalone database (9 engines) or a one-click service from a template catalog. The app deploys each one as labelled Docker containers on the chosen server, behind a per-server reverse proxy that gives every domain automatic HTTPS. It streams deployment and runtime logs, shows live status, and offers the same REST API with bearer tokens. It is a clone of the behaviour, built fresh in TypeScript, not a port of Coolify's PHP code.

**The one thing to get right:** a deployment. It is a queued job, admitted by Coolify's exact rules (queue limit, duplicate skip, supersede, one build at a time per application and PR, per-server build slots). It builds in a throwaway helper container on the target server and starts the new container. **The new container replaces the old one only after Docker reports it healthy.** If it doesn't, the old one keeps serving and the deployment fails. Everything else in the product serves this loop.

## Sources

| Key | Evidence ID | What it is |
|---|---|---|
| GH | ev_8d473cc441b34740467020f93ee40a433d381aa0d83143c61eccf39ab3e494eb | repository page (README, root tree) |
| AG | ev_8a7b30ec11baa9422a5a45c11688a8ce515064d98c7fc424cf53a7821e8f9931 | `AGENTS.md` |
| INS | ev_77deb89b2e1d7c884c0e5758abd863aaf9f07adeed825673e96be97c03405eff | `scripts/install.sh` |
| CMP | ev_9724b37dcbf652fa1bc44c4b18699cbb772a0d8181f6a4c4a9f43f4351744290 | production compose files |
| DES | ev_9a1373fd3c51f2f6de38f23f6eb12a82ef67be4590e31f3fff54fe2a8f9ff93f | `DESIGN.md` |
| API | ev_b921517d3e73ba6528cacf681be725955bb672fb70561537f58d5e83b0df7d1b | `routes/api.php` |
| WEB | ev_40671b46daca58fdd16ae0c13b725092b4ab6e35c4fff38e43e52fcec7c417b7 | `routes/web.php` |
| OTH | ev_99fea71ffd1d6fb8ea71a7b7e94cea8df88f1a3d8a1443c84639c8cd897e4d40 | `OtherController.php` (health, version) |
| MOD | ev_a300e22a189d2f1465d9929508b6e718daccd9fbc1e68d9fb4fd21eb3b050b74 | Project, Environment, StandaloneDocker, BaseModel, EnvironmentVariable |
| APP | ev_63f42235aa2f3a6f2c895f29a4efc407c921f24a3412709690014506cb0cef83 | `Application` model |
| SRV | ev_6ddc91092f21c73b11056aa44972f225373feee4725759927cb4a55128504740 | `Server` model |
| SS | ev_fab1af740b7526b13bcc4d768d2d36814d1766dde88d3a3d5b68f34b37da4476 | `ServerSetting` model |
| SVC | ev_3151012d3132f94bfa08961a23c8219a7ea676a3a2e0d99028f14032777f3ba6 | `Service` model |
| PK | ev_6950769b97d754e777d7c2cb12e17fd21f43814997b6098f869b475f41adda1d | `PrivateKey` model |
| TEAM | ev_e9f5c240976042d019bffa0ac7371ea0088873c37989e322206173689d9df5a1 | `Team` model |
| ROLE | ev_0d6253adb36899aa37bbe4bbdf993114dc70f1aa5ed39174d630b8b8798ce39f | `Role` enum |
| ENU | ev_138337b0fd7e88bdcb73d3d2a0b354b5b436c3c81895bd8470c8ea7c3b38d5ae | enums (build packs, container, process, proxy, database types) |
| ADS | ev_b4ec00719902a3db11cdcd6c9b4428ee8c41219cee0b2f66bf65d0c2ac468399 | `ApplicationDeploymentStatus` |
| ADQ | ev_9e3bb5192ff18e6d9cb940c0c2fc6dad9a537e17d350c36a52f4f83ccfd5f517 | `ApplicationDeploymentQueue` |
| QUE | ev_f8fd693b311b8a815fc1602852b1e29b9a5522bae64bb590bd1e58f20236bc24 | `bootstrap/helpers/applications.php` (queue rules) |
| JOB | ev_4ecf9487e62f3917dd66f85a57fcb0a75c82f633f8343bd607255ee5615d98f6 | `ApplicationDeploymentJob.php` |
| DKR | ev_17dbe4fec2ac80e51fdd2418e27149bd48762995636c7352f1602b46855428bc | `bootstrap/helpers/docker.php` |
| PRX | ev_ca9a24d8f0fe192fa3ad4fd03d5a12bf9044f8af77ec607a95567ac4b2a00dd3 | `bootstrap/helpers/proxy.php` |
| TPL | ev_6f4e6f2c4fc6d45a33bfecf3ff8e9526443b3d2af8dc391dd4995c4b8fae44e9 | `templates/compose/` listing |
| UK | ev_13c659ca46d0c956164840660289e5cd6b18b75272146a5d1ad456c164d89a99 | `templates/compose/uptime-kuma.yaml` |
| LIMA | ev_9332c4053111914b1312850eff539afe1dc1514982b4f60c18ee1e718305b996 | `docker/lima/` listing |

Vault sections are cited as `V01`…`V09` = `synthesis/01-…` … `synthesis/09-…`. All "observed" facts are observed in the original's **source**, not in a running instance (no instance was observed: `unk_cf097ef15f1de3849bc8ead1aa492187b6702f56b7d0a81a26d684c81a1aaf6d`). Where the build makes a **design choice**, the requirement says so.

## Requirements R-1…R-34 (34)

| ID | Requirement | Status | Premise verified |
|---|---|---|---|
| R-1 | Team → Project → Environment → Resource hierarchy | not-started | 2026-11-22 |
| R-2 | Public ids and addressing by uuid | not-started | 2026-11-22 |
| R-3 | Instance records: root team, localhost server, local destination | not-started | 2026-11-22 |
| R-4 | Roles and team scoping | not-started | 2026-11-22 |
| R-5 | Server record and its creation side effects | not-started | 2026-11-22 |
| R-6 | Server validation over SSH | not-started | 2026-11-22 |
| R-7 | Functional-server rule | not-started | 2026-11-22 |
| R-8 | Private keys | not-started | 2026-11-22 |
| R-9 | Destinations (Docker networks) | not-started | 2026-11-22 |
| R-10 | Per-server proxy `coolify-proxy` | not-started | 2026-11-22 |
| R-11 | Domain routing labels and automatic HTTPS | not-started | 2026-11-22 |
| R-12 | Ownership labels and status discovery | not-started | 2026-11-22 |
| R-13 | Application record and build packs | not-started | 2026-11-22 |
| R-14 | Deployment admission: queue limit | not-started | 2026-11-22 |
| R-15 | Deployment admission: duplicate skip | not-started | 2026-11-22 |
| R-16 | Deployment concurrency and queue advance | not-started | 2026-11-22 |
| R-17 | Superseding deployments | not-started | 2026-11-22 |
| R-18 | Deployment status vocabulary and cancellation | not-started | 2026-11-22 |
| R-19 | Build in a helper container | not-started | 2026-11-22 |
| R-20 | Container naming | not-started | 2026-11-22 |
| R-21 | Rolling update and its exceptions | not-started | 2026-11-22 |
| R-22 | Health check gate and rollback | not-started | 2026-11-22 |
| R-23 | Deployment log entries and live log | not-started | 2026-11-22 |
| R-24 | Environment variables | not-started | 2026-11-22 |
| R-25 | Standalone databases | not-started | 2026-11-22 |
| R-26 | One-click services from templates | not-started | 2026-11-22 |
| R-27 | REST API: health, version, auth, abilities, 404 | not-started | 2026-11-22 |
| R-28 | REST API: resource endpoints | not-started | 2026-11-22 |
| R-29 | Live status updates | not-started | 2026-11-22 |
| R-30 | UI shell and design language | not-started | 2026-11-22 |
| R-31 | Screens | not-started | 2026-11-22 |
| R-32 | Logs, terminal and metrics views | not-started | 2026-11-22 |
| R-33 | macOS platform and the localhost server | not-started | 2026-11-22 |
| R-34 | Host layout compatible with Coolify | not-started | 2026-11-22 |

## Domain model (summary)

Entities and fields are in V03; the build keeps these names and these fields as a minimum.

| Entity | Fields (minimum) | Source |
|---|---|---|
| Team | id, name, description, personal_team; members with role | TEAM, AG |
| Project | uuid, name, description, team_id | MOD |
| Environment | uuid, name, description, project_id | MOD |
| Server | uuid, name, description, ip, port, user, private_key_id, team_id, proxy {type, redirect_enabled, …}, validation_logs, unreachable_count | SRV |
| ServerSetting | concurrent_builds, deployment_queue_limit, dynamic_timeout, is_reachable, is_usable, force_disabled, is_build_server, ssh_host_key(+pending, fingerprints), docker_cleanup_threshold/frequency, wildcard_domain | SS |
| Destination (StandaloneDocker) | uuid, server_id, name, network | MOD |
| PrivateKey | uuid, name, description, private_key, public_key, fingerprint, is_git_related, team_id | PK |
| Application | the fields listed in V03 (git_*, build_pack, ports_exposes, ports_mappings, fqdn, base_directory, dockerfile*, docker_compose*, health_check_*, limits_*, redirect, status, destination, environment) | APP |
| Service | uuid, name, environment_id, server_id, docker_compose_raw, docker_compose, destination, service_type | SVC |
| Standalone database | one record type per engine: postgresql, mysql, mongodb, redis, mariadb, keydb, dragonfly, clickhouse, sqlite | ENU |
| EnvironmentVariable | uuid, key, value (encrypted), comment, owner (polymorphic), is_literal, is_multiline, is_preview, is_runtime, is_buildtime, is_shown_once, is_shared, is_required | MOD |
| Deployment (queue row) | deployment_uuid, application_id/name, server_id/name, destination_id, pull_request_id, commit, commit_message, status, force_rebuild, restart_only, rollback, is_webhook, is_api, docker_registry_image_tag, build_server_id, logs[], created_at, finished_at | ADQ, QUE |

## R-1 — Team → Project → Environment → Resource hierarchy

Every resource belongs to exactly one environment; every environment to one project; every project to one team (AG, V03). Creating a project creates, in the same operation, an environment named exactly `production` (MOD). Deleting a project deletes its environments and its project-scoped shared variables (MOD). Projects list ordered by lower-cased name (MOD). Environments order: `production`, `staging`, `development` first (case-insensitive match), then the others by natural, case-insensitive order (MOD `compareNames`).

## R-2 — Public ids and addressing by uuid

Every entity gets a public `uuid` at creation when none is supplied (MOD `BaseModel`; Coolify uses CUID2 — AG). The API and UI routes address resources by this uuid, never by internal integer id (API, WEB). Design choice: any collision-resistant, URL-safe id generator is acceptable; CUID2 shape is preferred.

## R-3 — Instance records: root team, localhost server, local destination

The installation has a distinguished root team, a distinguished **localhost server** that represents the machine the product manages locally, and that server's default destination (AG: these are rows with id 0 upstream). The root team's admins are instance admins (AG). The localhost server cannot be deleted. Design choice: the build may mark these with a flag instead of id 0; if it uses id 0, the first page of every id-paged query must include id 0 (AG).

## R-4 — Roles and team scoping

Roles: `member` (rank 1) < `admin` (2) < `owner` (3), compared by rank (ROLE). Every read and write is scoped to the team that owns the resource; another team's resource answers 403 or reveals nothing; a member gets no access to credentials, security or instance settings by membership alone (AG). Every user has a personal team (AG).

## R-5 — Server record and its creation side effects

Creating a server creates, in one operation (SRV): its settings record; a default destination on network `coolify` (swarm: `coolify-overlay`); `proxy.redirect_enabled = true` when unset; two literal server-scoped shared variables `COOLIFY_SERVER_UUID` = the server uuid and `COOLIFY_SERVER_NAME` = its name. Changing ip, port or user drops any cached SSH connection (SRV).

## R-6 — Server validation over SSH

Validation (SRV `validateConnection`, V06):
- a server with a placeholder IP or `force_disabled` returns `{uptime: false, error: "Server skipped."}` and runs nothing;
- otherwise run `ls /` once over SSH with a fresh connection and **no retries**;
- on success: record the host key if none is pinned, set `is_reachable = true` (emit a reachability event if it changed), return `{uptime: true, error: null}`;
- on failure: set `is_reachable = false` (emit if changed), return `{uptime: false, error: <message>}`;
- a host key different from the pinned one is stored as pending for the user to trust; it does not replace the pinned key by itself.
Then the server's Docker engine (version ≥ 24, INS) and Compose are checked; the server is `is_usable` only when both are present.

## R-7 — Functional-server rule

A server is functional iff `is_reachable && is_usable && force_disabled == false && its IP is not a placeholder` (SRV `isFunctional`). A deployment on a non-functional server (after one live re-check) logs `Server is not functional.` and ends `failed` (JOB).

## R-8 — Private keys

Keys can be pasted or generated; generation defaults to ed25519 (RSA optional) (PK). The private key is stored encrypted at rest (design choice for the build; upstream stores it in its database and writes it to `ssh_key@<uuid>` on disk before use — PK). The public key and fingerprint are derived and shown. Keys belong to a team.

## R-9 — Destinations (Docker networks)

A destination is a Docker network on a server (MOD). Its name must start with an alphanumeric and contain only alphanumerics, `.`, `-`, `_`; anything else is rejected with an error (MOD). Creating one ensures the network exists on the server and runs `docker network connect <network> coolify-proxy`, ignoring failure (MOD).

## R-10 — Per-server proxy `coolify-proxy`

Each server can run one proxy, container and compose project `coolify-proxy`, of type `TRAEFIK` (default), `CADDY` or `NONE` (ENU, PRX). The Traefik configuration is (PRX):
- image `traefik:v3.7`; ports `80:80`, `443:443`, `443:443/udp`, `8080:8080`; `/var/run/docker.sock` read-only; config volume `<proxy dir>:/traefik`;
- health check `wget -qO- http://localhost:80/ping || exit 1`, interval 4s, timeout 2s, retries 5;
- commands `--ping=true`, `--ping.entrypoint=http`, `--api.dashboard=true`, `--api.insecure=false`, `--entrypoints.http.address=:80`, `--entrypoints.https.address=:443`, `--entrypoints.https.http3`, `--providers.file.directory=/traefik/dynamic/`, `--providers.file.watch=true`, `--certificatesresolvers.letsencrypt.acme.httpchallenge=true`, `--certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=http`, `--certificatesresolvers.letsencrypt.acme.storage=/traefik/acme.json`, `--providers.docker=true`, `--providers.docker.exposedbydefault=false`;
- labels `traefik.enable=false`, `coolify.managed=true`, `coolify.proxy=true`;
- attached to every destination network of the server (`coolify` when there is none).

## R-11 — Domain routing labels and automatic HTTPS

An application's `fqdn` is a comma-separated list of URLs. For the i-th URL `scheme://host[:port][/path]` the container gets (DKR `fqdnLabelsForTraefik`, V06): `traefik.enable=true`; for `https`, router `https-<i>-<uuid>` with rule ``Host(`<host>`) && PathPrefix(`<path>`)``, entryPoints `https`, `tls=true`, `tls.certresolver=letsencrypt`, a service on the URL's port or else the app's exposed port, strip-prefix when path ≠ `/`, plus router `http-<i>-<uuid>` on `http` redirecting to https via middleware `redirect-to-https`; for `http`, only the `http-<i>-<uuid>` router. Basic auth adds `traefik.http.middlewares.http-basic-auth-<uuid>.basicauth.users=<user>:<bcrypt hash>` (cost default 10). Redirect `www`/`non-www`/`both` and noindex (`X-Robots-Tag: noindex, nofollow`) are honoured. IPv6 hosts are written without brackets.

## R-12 — Ownership labels and status discovery

Every container the product starts carries (DKR `defaultLabels`): `coolify.managed=true`, `coolify.version=<product version>`, `coolify.<type>Uuid=<uuid>`, `coolify.type=<application|service|database>`, `coolify.name`, `coolify.resourceName`, `coolify.projectName`, `coolify.serviceName`, `coolify.environmentName` (slugs), `coolify.pullRequestId=<n>`; services add `coolify.service.subUuid/subType/subName`; databases use `coolify.databaseUuid` and `coolify.database.subType`. Resource status is discovered from the server by `docker ps` filtered on these labels and mapped to the container states `running`, `exited`, `restarting`, `paused`, `dead`, `created`, `removing` (ENU).

## R-13 — Application record and build packs

An application has the fields in the domain table (APP). Build packs: `dockerfile`, `dockerimage`, `dockercompose`, `static`, `railpack`, and `nixpacks` (deprecated upstream; never recommended — AG; the build may omit it). Dispatch order on deploy (JOB `decide_what_to_do`): restart-only → restart; `dockerimage` → pull and run; PR id ≠ 0 → preview; inline Dockerfile present → simple Dockerfile; then `dockercompose`, `dockerfile`, `static`, `nixpacks`, `railpack`; anything else fails with `Unsupported build pack: <name>`. Restart-only is ignored for `dockerimage`, `dockerfile` and `dockercompose` (they rebuild or pull). Sources: public git URL, a GitHub App, a deploy key, a Dockerfile text, a Docker image (API create routes).

## R-14 — Deployment admission: queue limit

On a deploy request, under a lock on the application and the server (QUE): `limit = server.settings.deployment_queue_limit`, or **25** when unset; if the number of `queued` deployments on that server is ≥ limit, nothing is created and the answer is `{status: "queue_full", message: "Deployment queue is full. Please wait for existing deployments to complete."}`. The commit is the requested one, else the app's pinned `git_commit_sha`, else `HEAD`.

## R-15 — Deployment admission: duplicate skip

If the application already has a `queued` or `in_progress` deployment with the same commit, PR id and image tag, and the request is not a forced rebuild, not a rollback and not "no questions asked", nothing is created and the answer is `{status: "skipped", message: "Deployment already queued for this commit.", deployment_uuid: <existing uuid>}` (QUE).

## R-16 — Deployment concurrency and queue advance

A new deployment starts at once (status `in_progress`) only when (QUE `next_queuable`): no `in_progress` deployment exists for the same application **and the same PR id** (a production deploy and a preview may run together), and the build server has a free slot: `active builds < concurrent_builds`, where active builds counts `in_progress` deployments building on that server. With build servers, choose the one with the fewest active builds that has a free slot, randomly among equals. Otherwise it stays `queued`. When a deployment ends, queued deployments on the affected servers start in `created_at` order, each subject to the same test (QUE `start_next_queued_deployments`). A forced start ignores the limits but never starts a deployment that is no longer `queued` (QUE). The default of `concurrent_builds` is unknown (`unk_bcb797030a0db68b448b4c9fba6d2e2114b2c887eb88f67404359cebc16b7d0a`); design choice: default **2** until established.

## R-17 — Superseding deployments

Rollbacks and restarts never supersede. A webhook deployment of an application whose setting "auto-cancel building" is on cancels that application's queued deployments and its in-progress ones that have not started their deploy phase; with "auto-cancel queued" on, only queued ones. An API deployment cancels as the caller asks (default none). Only deployments of the same application, PR id and server, themselves from webhook (or webhook/API when the new one is API), not rollback, not restart, are candidates. Each cancelled one becomes `cancelled-by-user`, gets `finished_at`, and the log line `Deployment cancelled: the newer deployment <uuid> (commit <commit>) replaces it.` If a building one was cancelled, the new one waits until that build has stopped (QUE `cancel_superseded_deployments`).

## R-18 — Deployment status vocabulary and cancellation

Statuses are exactly `queued`, `in_progress`, `finished`, `failed`, `cancelled-by-user`, `skipped`; final = `finished`, `failed`, `cancelled-by-user`, `skipped`; a final deployment has `finished_at` (ADS). A deployment cancelled before its job starts logs `Deployment was cancelled before starting.` and does nothing else (JOB). A user can cancel a queued or running deployment (API `POST /deployments/{uuid}/cancel`). Status `finished` is set as soon as the new version is serving, before side effects (post-deploy command, status refresh), whose failure never fails the deployment (JOB `post_deployment`).

## R-19 — Build in a helper container

On the build server the deployment starts a helper container named exactly the deployment uuid, removed on exit, with the Docker socket mounted (`docker run -d --name <deployment_uuid> --rm -v /var/run/docker.sock:/var/run/docker.sock … <helper image>`), and logs `Preparing container with helper image: <image>` (JOB). Clone, image build and `docker compose up` run inside it. Work dir inside it: `/artifacts/<deployment_uuid>` + base directory (APP `generateBaseDir`). Configuration dir on the server: `/data/coolify/applications/<app uuid>` (+ `-pr-<id>` for previews) (APP, CMP, V05). At the end the helper is shut down and `Gracefully shutting down build container: <deployment_uuid>` is logged (JOB). Design choice: the helper image is the build's own (git + docker CLI + compose), since upstream's image contents are unknown (`unk_3988bf9f5254fc03de651b8c84d25271a1001ff70ed58b5f3527f587745924e5`).
Dockerfile sequence (JOB): log `Starting deployment of <repo>:<branch> to <server>.` → clone → reuse an image already built for this commit unless forced → write compose file → write build-time `.env` → build → write runtime `.env` → push if a registry is set → R-21.

## R-20 — Container naming

(DKR `generateApplicationContainerName`) PR deployment → `<name>-pr-<id>`; "consistent container name" on → `<custom internal name or app uuid>`; otherwise `<custom prefix or app uuid>-<UTC time as YYYYMMDDTHHMMSS>`. A name ending in `-\d{8}T\d{6}` is a generated name.

## R-21 — Rolling update and its exceptions

(JOB `rolling_update`) If the application maps host ports, uses a consistent container name, is a PR deployment, or sets `--ip`/`--ip6` in custom run options: log each applicable reason (`Application has ports mapped to the host system, rolling update is not supported.` etc.), stop the old containers, then start the new one. Otherwise: log `Rolling update started.`, remember the names of the running containers, `docker compose … up --build -d` (log `New container started.`), run R-22, wait until the proxy routes the new container, remove only the remembered old containers, log `Rolling update completed.` Before starting, the server's `.env` file for the app exists and the destination network is connected to `coolify-proxy`.

## R-22 — Health check gate and rollback

(JOB `health_check`, `stop_running_container`) Health check disabled and no Dockerfile `HEALTHCHECK` → healthy at once. Otherwise log `Waiting for healthcheck to pass on the new container.`, wait `health_check_start_period` seconds, then up to `health_check_retries` times read Docker's health status of the new container, logging `Attempt <n> of <retries> | Healthcheck status: <status>` (and the last health-log output and exit code when present): `healthy` → app status `running`, log `New container is healthy.`, stop; `unhealthy` → log `New container is unhealthy.` and the container's logs, stop; else wait `health_check_interval` seconds. Old containers are removed only if the new one is healthy. If not: for Dockerfile/image deployments log the warning that the image needs `curl` or `wget` for the health check, log `New container is not healthy, rolling back to the old container.`, end the deployment `failed`, and remove the **new** container; the old one keeps serving.

## R-23 — Deployment log entries and live log

Each log entry is `{command | null, output, type: "stdout" | "stderr", timestamp (UTC), hidden, batch}`; an entry given as `error` is stored as `stderr`; secrets (env values, tokens) are redacted before storing; entries append atomically (ADQ `addLogEntry`). The deployment page shows the log live as it grows; hidden entries appear only with debug on (V05). The deployment list per application and a global "active deployments" view exist (WEB, DES).

## R-24 — Environment variables

Per resource, with key, value, comment and flags `is_literal`, `is_multiline`, `is_preview`, `is_runtime`, `is_buildtime`, `is_shown_once`, `is_shared`, `is_required`; new variables default to runtime **and** build-time (MOD). Values are encrypted at rest (MOD). `is_shown_once` is a permanent lock: the value is never shown again in UI or API; setting it false does not unlock it; a new value can still replace it (MOD). Shared variables exist at team, project, environment and server scope (MOD, API). Build-time variables go into the `.env` written before the build; the runtime `.env` written after the build holds all variables (JOB). Generated variables `COOLIFY_FQDN`, `COOLIFY_URL`, `COOLIFY_BRANCH`, `COOLIFY_RESOURCE_UUID`, `COOLIFY_CONTAINER_NAME` are provided (JOB).

## R-25 — Standalone databases

The nine engines of the domain table can be created in an environment on a destination, started, stopped and restarted, with logs, persistent storage, environment variables and scheduled backups (ENU, API `/databases/*`, WEB). Containers carry the database labels of R-12.

## R-26 — One-click services from templates

The catalog is a set of Compose templates (390 upstream — TPL). Each template is a Compose file preceded by comment headers `# documentation:`, `# slogan:`, `# category:`, `# tags:`, `# logo:`, `# port:` (UK). On creation the build turns `SERVICE_URL_<NAME>_<PORT>` entries into a generated URL routed to that service and port, and `SERVICE_PASSWORD_*` / `SERVICE_USER_*` into generated credentials stored as environment variables (UK, SVC; generation details are inferred). A service is deployed as one Compose project with the service labels of R-12. Design choice: the build ships at least the templates needed to pass R-26 checks and can load more from a catalog file.

## R-27 — REST API: health, version, auth, abilities, 404

- `GET /api/health` and `GET /api/v1/health`: body `OK`, HTTP 200; while storage migrations are pending, HTTP 503 with body `Database migrations are running.` (OTH).
- `GET /api/v1/version`: the product version as plain text (OTH).
- All other `/api/v1` routes need `Authorization: Bearer <token>`. A token belongs to one team and carries abilities from `read`, `read:sensitive`, `write`, `write:sensitive`, `deploy`, `delete` (and `root`); each route requires one ability (API, V04). A missing or bad token → 401; a missing ability → 403. Responses mask sensitive fields unless the token has the matching sensitive ability (AG `ApiSensitiveData`).
- The API can be switched off instance-wide; then the guarded routes refuse (API `ApiAllowed`).
- Any unknown path, any method → HTTP 404 `{"message":"Not found.","docs":"https://coolify.io/docs"}` (API). Design choice: the `docs` URL may point at the build's own docs.

## R-28 — REST API: resource endpoints

The build serves, with the abilities shown in V04's appendix, at least: `GET /teams`, `GET /team`, `GET /team/members`; `GET|POST /projects`, `GET|PATCH|DELETE /projects/{uuid}`, `GET|POST /projects/{uuid}/environments`, `GET /projects/{uuid}/{environment_name_or_uuid}`; `GET|POST /security/keys`, `GET|PATCH|DELETE /security/keys/{uuid}`; `GET|POST /servers`, `GET|PATCH|DELETE /servers/{uuid}`, `GET|POST /servers/{uuid}/validate`, `GET /servers/{uuid}/resources`, `GET /servers/{uuid}/domains`, `GET|PATCH /servers/{uuid}/proxy`, `POST /servers/{uuid}/proxy/restart`; `GET /resources`; `GET /applications`, `POST /applications/{public|private-deploy-key|dockerfile|dockerimage}`, `GET|PATCH|DELETE /applications/{uuid}`, `GET|POST /applications/{uuid}/start|restart|stop`, `GET|POST|PATCH /applications/{uuid}/envs`, `PATCH /applications/{uuid}/envs/bulk`, `DELETE /applications/{uuid}/envs/{env_uuid}`, `GET /applications/{uuid}/logs`; `GET /databases`, `POST /databases/{engine}`, `GET|PATCH|DELETE /databases/{uuid}`, `GET|POST /databases/{uuid}/start|restart|stop`; `GET|POST /services`, `GET|PATCH|DELETE /services/{uuid}`, `GET|POST /services/{uuid}/start|restart|stop`; `GET|POST /deploy` (ability `deploy`); `GET /deployments`, `GET /deployments/{uuid}`, `POST /deployments/{uuid}/cancel`, `GET /deployments/applications/{uuid}` (API). Request/response bodies follow the domain table's field names; exact upstream bodies are unknown (`unk_b7fc513e8ad730dbcb2e05652868c2747bf4eea0527deed9532aa41d0d2e39c7`). **Note on the observed API file:** the only traffic captured is github.com's (V04), so the OpenAPI file reapp writes beside this spec from that HAR describes github.com, not Coolify; the build is not held to github.com's endpoints, and this requirement, read from Coolify's route source, is the API contract.

## R-29 — Live status updates

Status changes of applications, services, databases and proxies are pushed to open UI pages of the owning team without a reload (AG: Reverb events `ApplicationStatusChanged`, `ServiceStatusChanged`, `DatabaseStatusChanged`, `ProxyStatusChanged` on private team channels). Design choice: WebSocket or server-sent events from the build's local server.

## R-30 — UI shell and design language

(DES, V07) Compact and calm: 13–14px text, 32px controls, small radii. Layers: canvas, 48px top bar, cards (outer box + inset well), 1px borders, soft shadows. One accent, purple `#6b16ed` (hover `#7317ff`, pressed `#5a12c7`), yellow only for warnings. Dark canvas `#0a0a0a`, wells `#121212`, dark sidebar `#120e1a`; light mode neutral gray; both themes. Fonts Geist Sans/Geist Mono with system fallbacks. Sidebar 224px (64px collapsed) with 36px rows, 30px 3D icon tiles with a 2px bottom edge, active tile purple gradient; Search then Dashboard first. A resource page swaps the sidebar to that resource's grouped menu with a `‹ Back` row, and the top bar carries the resource name, a bare status badge (6px dot + text, pulsing while in progress) and one split action button (primary action for the state; menu with secondary actions, Stop last in red). Toasts close after 4 s and pause on hover. Sentence case, no em dashes in UI copy.

## R-31 — Screens

At least these screen families, with these sub-pages (WEB, V07): Dashboard (active deployments first, then Projects, then Servers); Projects list → project → environment resources → New resource (Applications, Databases, Services sections); Application: configuration, domains, environment variables, persistent storage, health check, source, rollback, resource limits, deployments list, deployment detail with live log, logs, terminal, danger zone; Database: configuration, environment variables, persistent storage, backups, logs, terminal, danger; Service: configuration, domains, environment variables, storages, logs, terminal, danger; Servers list → new server → server: general, private key, destinations, proxy (+ logs), resources, metrics, terminal, danger; Security: private keys, API tokens; Settings; Team and members; Notifications.

## R-32 — Logs, terminal and metrics views

Logs: one card, one compact toolbar, recessed monospace viewport, search, line-count choice, live/follow, fullscreen (DES). Container log fetch takes a line count (upstream default 100, max 10,000 — DKR `normalizeLogLines`). Terminal: an xterm.js session into a server or a container, opened from a target picker grouped Servers / Containers (DES). Metrics: CPU and memory charts per server and resource, 240px area charts, UTC axes, 20% headroom (DES); design choice: metrics may be sampled by the build directly over SSH instead of upstream's Sentinel agent (unknown protocol, `unk_3988bf9f5254fc03de651b8c84d25271a1001ff70ed58b5f3527f587745924e5`).

## R-33 — macOS platform and the localhost server

The product is a macOS application for Apple silicon (arm64), not a Linux installer (upstream's installer refuses non-Linux — INS). Its control plane (store, job queue, API server, UI) runs on the Mac with no Postgres or Redis containers required (design choice, V08). The localhost server (R-3) is a Linux Docker engine on the Mac: the local Docker socket of Docker Desktop or OrbStack, or a Lima VM reached over SSH like any other server (upstream's own macOS dev setup uses Lima VMs `ubuntu-2404`/`ubuntu-2604` — AG, LIMA). Remote servers are managed over SSH exactly as in the original. Whether every server feature works on a macOS-hosted engine is open (`unk_5ff9e3df960ff2ecd2a35c571fb2514f334a607cbee14fa674cda66ae79fcb9b`); features that cannot work there say so in the UI rather than failing silently.

## R-34 — Host layout compatible with Coolify

On a managed Linux server the build uses upstream's layout, so a server looks the same to either manager (INS, CMP, PRX): data under `/data/coolify/{applications,databases,services,backups,proxy,proxy/dynamic,ssh,…}`, the proxy as container `coolify-proxy`, default network `coolify`, the labels of R-12. Resources keep running if the app is closed or removed (GH: "your running resources continue to work").

## Non-functional requirements

- **Language:** all source is TypeScript; no JavaScript source files (project CLAUDE.md).
- **Platform:** macOS on Apple silicon; UIs are checked in WebKit/Safari, never Chrome (project CLAUDE.md).
- **Security:** secrets (private keys, env values, tokens) encrypted at rest; never logged unredacted (R-23); every shell argument built from user input is escaped (AG: "escape shell arguments, validate input, confine paths"); team scoping on every path (R-4).
- **Robustness:** a failure in a post-deployment side effect never fails a deployment (R-18); cleanup failures after a healthy deploy are warnings (JOB).
- **Done means run:** a requirement is done when it has been run the way the owner will run it and seen to work (project CLAUDE.md).

## Port

None assigned. The port registry (`~/.claude/skills/port-manager/registry.tsv`) does not exist and assigns no port to coolify-macos (checked 2026-11-22). The build must not hard-code a port. It reads the one the owner assigns. Upstream's UI port 8000 (CMP) is an observation, not a choice for this build.

## Stack

macOS on Apple silicon; TypeScript throughout (a local Node.js server for API, queue and SSH; a WebKit UI shown in a native window or Safari); Docker engines on managed servers. Choices inside this frame belong to the design document, not this spec.

## Runnable scenarios

None. The original is a web platform (and a Linux installer) that does not run on this Mac as a program, so no scenarios file accompanies this spec; requirements are verified by running the build (see Non-functional).
