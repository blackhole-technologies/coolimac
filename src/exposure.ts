// What this Mac exposes to the engine machine. Apple's `container` tool gives no way to keep a machine from
// reaching the Mac at the network's gateway address (apple/container issue 1320), so any service here that
// listens on every address can be reached from inside the machine. A rule in the machine refuses that traffic,
// but a program with root in the machine could remove the rule. This list is what such a program could reach.
import { spawn } from 'node:child_process';

export interface WideListener { port: number; process: string; }

/** Parses `netstat -anv -p tcp`: listening TCP sockets bound to every address, with the owning process. */
export function parseWideListeners(netstat: string, ownPid: number): WideListener[] {
  const seen = new Map<number, string>();
  for (const line of netstat.split('\n')) {
    const m = /^tcp\S*\s+\d+\s+\d+\s+\*\.(\d+)\s+\S+\s+LISTEN\s+\d+\s+\d+\s+\d+\s+\d+\s+(.+?):(\d+)\s/.exec(line);
    if (!m || Number(m[3]) === ownPid) continue; // our own doors on 80 and 443 drop every caller but this Mac
    seen.set(Number(m[1]), m[2]!.trim());
  }
  return [...seen].map(([port, process]) => ({ port, process })).sort((a, b) => a.port - b.port);
}

export function wideListeners(): Promise<WideListener[]> {
  return new Promise((resolve) => {
    const child = spawn('/usr/sbin/netstat', ['-anv', '-p', 'tcp'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (b: Buffer) => { out += b.toString(); });
    child.on('error', () => resolve([]));
    child.on('close', () => resolve(parseWideListeners(out, process.pid)));
  });
}
