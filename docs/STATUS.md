# Coolify for macOS Docs — Status

**Last updated:** 2026-11-26
**State:** Built. The control plane is one TypeScript Node process (`server.ts`, started by the launcher `bin/coolify.ts`, which opens Safari). It meets all 34 spec requirements, each checked as listed in `specs/STATUS.md`. Its localhost server is a Docker Engine inside its own Apple `container` machine, made and started by the app (sealed-engine plan, steps A to D, 2026-11-26); Docker Desktop is not used. The machine is on an internal network: it reaches the internet only through the app's relay (HTTPS and HTTP to public addresses) and does not reach the home network. Ports its apps and proxy publish answer on the Mac at 127.0.0.1. Remote Linux servers are managed over SSH. Research is in the vault at `/Users/alchemy/Vaults/coolify-macos`.
**Awaiting owner:** whether to resolve the open unknowns (a live Coolify instance in a Linux VM, `openapi.yaml`, migrations), which are currently design choices; the three open questions in the second audit of 2026-11-26; the go-ahead for step E of the sealed-engine plan, and whether its remaining gap is acceptable for now.

## Index

| Document | What it holds | Status |
|---|---|---|
| [specs/](specs/STATUS.md) | The frozen spec of 2026-11-22 and requirement status | current |
| [plans/](plans/STATUS.md) | The build plan, T1–T13 (complete); the sealed-engine plan, steps A–F (A to D done) | current |
| [audits/](audits/STATUS.md) | 2026-11-26: fit as part of GitTube, as it stands (no) and as it could be (stage 2 base) | complete |

## Not tracked

| Folder | Reason |
|---|---|
| designs/ | empty: the architecture choices live in the build plan |
| archive/ | empty |
