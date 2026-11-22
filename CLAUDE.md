# coolify-macos

Made by reapp from REA's findings on one investigation. A working clone of the whole product, built in the stack named below, deliberately not a copy of its code.

- **Goal:** Build a macOS version of Coolify.
- **Stack:** macOS on Apple silicon
- **Port:** none — assigned in `~/.claude/skills/port-manager/registry.tsv`. Use exactly it; never move to another.
- **Research vault:** `/Users/alchemy/Vaults/coolify-macos` — start at `Home.md`. The spec in `docs/specs/` is built from it and is frozen.
- **REA:** `.mcp.json` attaches `rea`, the live REA session reapp keeps on the original. Every call is logged in reapp (http://127.0.0.1:8168). Ask REA before guessing how the original behaves.
- **Docs:** read `docs/STATUS.md` first, then the folder you work in; update both before you finish.
- **TypeScript only.** No JavaScript source, ever.
- **Safari only.** Web UIs are checked in WebKit or Safari, never Chrome.
- **Done means run:** a thing is done when it has been run the way the owner will run it and seen to work.
