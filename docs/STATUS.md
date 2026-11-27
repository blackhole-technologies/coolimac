# Coolify for macOS Docs — Status

**Last updated:** 2026-11-27
**State:** Built. The control plane is one TypeScript Node process (`server.ts`, started by the launcher `bin/coolify.ts`, which opens Safari). It meets all 34 spec requirements, each checked as listed in `specs/STATUS.md`. Its localhost server is a Docker Engine inside its own Apple `container` machine, made and started by the app (sealed-engine plan, steps A to E, 2026-11-26); Docker Desktop is not used. The machine is on an internal network: it reaches the internet only through the app's relay (HTTPS and HTTP to public addresses) and does not reach the home network. Ports its apps and proxy publish answer on the Mac at 127.0.0.1. Remote Linux servers are managed over SSH. Research is in the vault at `/Users/alchemy/Vaults/coolify-macos`.
**Awaiting owner:** nothing. Work here is stopped. The audit of 2026-11-27 holds the corrected answer on GitTube: the owner's product is online and the Mac is only its test bench, so most of the `sealed-engine` branch is test-bench work.

## Index

| Document | What it holds | Status |
|---|---|---|
| [specs/](specs/STATUS.md) | The frozen spec of 2026-11-22 and requirement status | current |
| [plans/](plans/STATUS.md) | The build plan, T1–T13 (complete); the sealed-engine plan, steps A to E done, then stopped | current |
| [audits/](audits/STATUS.md) | Whether this project can be part of GitTube: corrected answer of 2026-11-27 and what the `sealed-engine` work is worth | current |

## Not tracked

| Folder | Reason |
|---|---|
| designs/ | empty: the architecture choices live in the build plan |
| archive/ | empty |
