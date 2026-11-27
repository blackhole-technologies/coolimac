#!/usr/bin/env node
// macOS launcher: starts the control plane (server.ts) in the foreground and opens the UI in Safari (R-33).
//   node bin/coolify.ts [--no-open]
// Port: $PORT if set, else the port assigned to coolify-macos in ~/.claude/skills/port-manager/registry.tsv,
// else an OS-chosen port. Nothing is hard-coded. Ctrl-C stops the control plane; managed containers keep running (R-34).
import { spawn, execFile } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const noOpen = process.argv.includes('--no-open');

function registryPort(): string | undefined {
  const file = join(homedir(), '.claude', 'skills', 'port-manager', 'registry.tsv');
  if (!existsSync(file)) return undefined;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const [port, project] = line.split('\t');
    if (project === 'coolify-macos' && /^\d+$/.test(port ?? '')) return port;
  }
  return undefined;
}

const env = { ...process.env };
const assigned = env.PORT ?? registryPort();
if (assigned) env.PORT = assigned; else delete env.PORT;

const child = spawn(process.execPath, [join(root, 'server.ts')], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
let opened = false;

async function waitHealthy(url: string): Promise<boolean> {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(new URL('/api/health', url)); if (r.ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

child.stdout.on('data', (b: Buffer) => {
  const text = b.toString('utf8');
  process.stdout.write(text);
  const m = /listening on (http:\/\/\S+?)\/? /.exec(text);
  if (m && !opened) {
    opened = true;
    const url = m[1]!.endsWith('/') ? m[1]! : `${m[1]}/`;
    void waitHealthy(url).then((ok) => {
      if (!ok) { console.error(`Coolimac did not report healthy at ${url}api/health.`); return; }
      console.log(`Coolimac is ready at ${url}`);
      if (!noOpen) execFile('/usr/bin/open', ['-a', 'Safari', url], (err) => { if (err) console.error(`Could not open Safari: ${err.message}. Open ${url} yourself.`); });
    });
  }
});

const forward = (sig: NodeJS.Signals) => () => { child.kill(sig); };
process.on('SIGINT', forward('SIGINT'));
process.on('SIGTERM', forward('SIGTERM'));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 0 : 1)));
