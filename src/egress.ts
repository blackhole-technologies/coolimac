// The way out for a sealed program: a small proxy on this Mac's loopback. The seal refuses every outgoing
// connection except to this proxy, and the proxy passes a connection on only when the name it is asked for
// resolves to public internet addresses (never this Mac, never the home network, never a private or reserved
// range). Package managers and most programs use it through the usual proxy settings the app gives them.
//
// Each trial is given a door of its own (`startEgress(key)`): its own port, and its own record of every name it
// asked for. That record is what lets the code reader's last layer (reader/watch.ts) compare where a program
// really connects with where the reading said it would, trial by trial. A door can also be told to hold back
// every name its setup does not name (`expect`, src/setup.ts), while it installs and while it runs.
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { connect, type Socket } from 'node:net';
import { publicAddressOf } from './relay.ts';

/** `phase` says what the trial was doing when it asked: being installed, or running. */
export interface EgressEntry { t: number; host: string; ok: boolean; reason: string | null; phase?: 'install' | 'run'; }

const LOG_MAX = 400;
const ALLOWED_PORTS = new Set([80, 443]);

interface Door {
  server: HttpServer;
  port: number;
  log: EgressEntry[];
  phase: 'install' | 'run';
  /** Asked whether a name is expected. Null: every public name passes (the usual case). */
  expected: ((host: string) => boolean) | null;
  /** Hold back names that are not expected, while it installs and while it runs. */
  hold: boolean;
}
const doors = new Map<string, Door>();
const told = new Map<string, { expected: Door['expected']; hold: boolean }>();
const SHARED = '';

function record(door: Door, host: string, reason: string | null): void {
  door.log.push({ t: Date.now(), host, ok: reason === null, reason, phase: door.phase });
  if (door.log.length > LOG_MAX) door.log.shift();
}
/** The last fifty names asked for, newest first. Without a key: through the door trials shared before each had its own. */
export function egressLog(key: string = SHARED): EgressEntry[] { return (doors.get(key)?.log ?? []).slice(-50).reverse(); }
/** Everything a trial's door has on record, oldest first. */
export function egressSeen(key: string): EgressEntry[] { return [...(doors.get(key)?.log ?? [])]; }

async function target(door: Door, hostPort: string, defaultPort: number): Promise<{ address: string; port: number; host: string } | { refused: string; host: string }> {
  const m = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(hostPort) ?? [];
  const host = (m[1] ?? '').toLowerCase();
  const port = m[2] ? Number(m[2]) : defaultPort;
  if (!ALLOWED_PORTS.has(port)) return { refused: `port ${port} is not a web port`, host };
  if (door.hold && door.expected && !door.expected(host)) return { refused: 'held: its setup does not name this', host };
  const r = await publicAddressOf(host);
  return 'refused' in r ? { refused: r.refused, host } : { address: r.address, port, host };
}

function open(key: string): Promise<Door> {
  const door = { log: [], phase: 'install', expected: told.get(key)?.expected ?? null, hold: told.get(key)?.hold ?? false } as unknown as Door;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    // A plain http:// request sent through the proxy.
    void (async () => {
      let url: URL;
      try { url = new URL(req.url ?? ''); } catch { res.writeHead(400).end(); return; }
      if (url.protocol !== 'http:') { res.writeHead(400).end(); return; }
      const t = await target(door, url.host, 80);
      if ('refused' in t) { record(door, t.host, t.refused); res.writeHead(403, { 'content-type': 'text/plain' }).end(`Refused: ${t.refused}`); return; }
      const upstream = connect(t.port, t.address, () => {
        record(door, t.host, null);
        const headers = Object.entries(req.headers).filter(([k]) => !/^proxy-/i.test(k)).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\r\n');
        upstream.write(`${req.method} ${url.pathname}${url.search} HTTP/1.1\r\n${headers}\r\nconnection: close\r\n\r\n`);
        req.pipe(upstream);
        upstream.pipe(res.socket!);
      });
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(502).end(); });
    })().catch(() => { if (!res.headersSent) res.writeHead(502).end(); });
  });
  // An https connection: the program asks for a tunnel to host:443.
  server.on('connect', (req: IncomingMessage, client: Socket, head: Buffer) => {
    client.on('error', () => client.destroy());
    void (async () => {
      const t = await target(door, req.url ?? '', 443);
      if ('refused' in t) { record(door, t.host, t.refused); client.end(`HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\n\r\nRefused: ${t.refused}`); return; }
      const upstream = connect(t.port, t.address, () => {
        record(door, t.host, null);
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) upstream.write(head);
        upstream.pipe(client); client.pipe(upstream);
      });
      upstream.on('error', () => client.destroy());
      client.on('close', () => upstream.destroy());
    })().catch(() => client.destroy());
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    // The proxy alone never keeps the app alive: it only matters while something else is running.
    server.listen(0, '127.0.0.1', () => { server.unref(); door.server = server; door.port = (server.address() as { port: number }).port; doors.set(key, door); done(door); });
  });
}

const opening = new Map<string, Promise<Door>>();
/**
 * Starts the proxy on 127.0.0.1 on a port the Mac chooses and gives the port. With a key (a trial's folder), the
 * door is that trial's own; calling again with the same key gives the same port.
 */
export function startEgress(key: string = SHARED): Promise<number> {
  const have = doors.get(key);
  if (have) return Promise.resolve(have.port);
  let job = opening.get(key);
  if (!job) { job = open(key).finally(() => opening.delete(key)); opening.set(key, job); }
  return job.then((d) => d.port);
}

/** Says what a trial is doing now, so each name it asks for is recorded against that. */
export function egressPhase(key: string, phase: 'install' | 'run'): void { const d = doors.get(key); if (d) d.phase = phase; }
/**
 * Tells a trial's door which names are expected (src/setup.ts decides). With `hold`, a name that is not expected
 * is refused, while it installs and while it runs; without it every public name passes and is only recorded.
 */
export function expect(key: string, expected: ((host: string) => boolean) | null, hold = false): void {
  // Told before its door is open (a space is built before anything of it runs): kept, and given to the door when it opens.
  told.set(key, { expected, hold: hold && expected !== null });
  const d = doors.get(key);
  if (d) { d.expected = expected; d.hold = hold && expected !== null; }
}

/** Closes one trial's door. */
export function closeEgress(key: string): void {
  const d = doors.get(key);
  if (key !== SHARED) told.delete(key);
  if (!d || key === SHARED) return;
  doors.delete(key);
  d.server.close();
}
/** Closes every door. */
export function stopEgress(): void {
  for (const d of doors.values()) d.server.close();
  doors.clear(); told.clear();
}

/** The settings that point a program's package manager and its own requests at the proxy. */
export function proxyEnv(port: number): Record<string, string> {
  const url = `http://127.0.0.1:${port}`;
  return { HTTP_PROXY: url, HTTPS_PROXY: url, http_proxy: url, https_proxy: url, ALL_PROXY: url, npm_config_proxy: url, npm_config_https_proxy: url, NODE_USE_ENV_PROXY: '1', NO_PROXY: '', no_proxy: '' };
}
