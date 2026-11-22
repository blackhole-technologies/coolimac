# Coolify for macOS Docs — Status

**Last updated:** 2026-11-22
**State:** Built. The control plane is one TypeScript Node process (`server.ts`, started by the launcher `bin/coolify.ts`, which opens Safari). It meets all 34 spec requirements, each checked as listed in `specs/STATUS.md`. It manages the Mac's Docker engine as the localhost server and remote Linux servers over SSH. Research is in the vault at `/Users/alchemy/Vaults/coolify-macos`.
**Awaiting owner:** a port for coolify-macos in `~/.claude/skills/port-manager/registry.tsv` (the build's sandbox cannot write it; nothing hard-codes a port); whether to resolve the open unknowns (a live Coolify instance in a Linux VM, `openapi.yaml`, migrations), which are currently design choices.

## Index

| Document | What it holds | Status |
|---|---|---|
| [specs/](specs/STATUS.md) | The frozen spec of 2026-11-22 and requirement status | current |
| [plans/](plans/STATUS.md) | The build plan, T1–T13 | complete |

## Not tracked

| Folder | Reason |
|---|---|
| designs/ | empty: the architecture choices live in the build plan |
| audits/ | empty until the first audit |
| archive/ | empty |
