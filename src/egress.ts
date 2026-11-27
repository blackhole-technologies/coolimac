// The way out for a sealed program: a small proxy on this Mac's loopback. The seal refuses every outgoing
// connection except to this proxy, and the proxy passes a connection on only when the name it is asked for
// resolves to public internet addresses (never this Mac, never the home network, never a private or reserved
// range). Package managers and most programs use it through the usual proxy settings the app gives them.
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { connect, type Socket } from 'node:net';
import { publicAddressOf } from './relay.ts';

export interface EgressEntry { t: number; host: string; ok: boolean; reason: string | null; }

const LOG_MAX = 200;
const log: EgressEntry[] = [];
function record(host: string, reason: string | null): void {
  log.push({ t: Date.now(), host, ok: reason === null, reason });
  if (log.length > LOG_MAX) log.shift();
}
export function egressLog(): EgressEntry[] { return log.slice(-50).reverse(); }

const ALLOWED_PORTS = new Set([80, 443]);

async function target(hostPort: string, defaultPort: number): Promise<{ address: string; port: number; host: string } | { refused: string; host: string }> {
  const m = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(hostPort) ?? [];
  const host = m[1] ?? '';
  const port = m[2] ? Number(m[2]) : defaultPort;
  if (!ALLOWED_PORTS.has(port)) return { refused: `port ${port} is not a web port`, host };
  const r = await publicAddressOf(host);
  return 'refused' in r ? { refused: r.refused, host } : { address: r.address, port, host };
}

let running: { server: HttpServer; port: number } | null = null;

/** Starts the proxy on 127.0.0.1 on a port the Mac chooses. Calling again returns the same port. */
export function startEgress(): Promise<number> {
  if (running) return Promise.resolve(running.port);
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    // A plain http:// request sent through the proxy.
    void (async () => {
      let url: URL;
      try { url = new URL(req.url ?? ''); } catch { res.writeHead(400).end(); return; }
      if (url.protocol !== 'http:') { res.writeHead(400).end(); return; }
      const t = await target(url.host, 80);
      if ('refused' in t) { record(t.host, t.refused); res.writeHead(403, { 'content-type': 'text/plain' }).end(`Refused: ${t.refused}`); return; }
      const upstream = connect(t.port, t.address, () => {
        record(t.host, null);
        const headers = Object.entries(req.headers).filter(([k]) => !/^proxy-/i.test(k)).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\r\n');
        upstream.write(`${req.method} ${url.pathname}${url.search} HTTP/1.1\r\n${headers}\r\nconnection: close\r\n\r\n`);
        req.pipe(upstream);
        upstream.pipe(res.socket!);
      });
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(502).end(); });
    })();
  });
  // An https connection: the program asks for a tunnel to host:443.
  server.on('connect', (req: IncomingMessage, client: Socket, head: Buffer) => {
    client.on('error', () => client.destroy());
    void (async () => {
      const t = await target(req.url ?? '', 443);
      if ('refused' in t) { record(t.host, t.refused); client.end(`HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\n\r\nRefused: ${t.refused}`); return; }
      const upstream = connect(t.port, t.address, () => {
        record(t.host, null);
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) upstream.write(head);
        upstream.pipe(client); client.pipe(upstream);
      });
      upstream.on('error', () => client.destroy());
      client.on('close', () => upstream.destroy());
    })();
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    // The proxy alone never keeps the app alive: it only matters while something else is running.
    server.listen(0, '127.0.0.1', () => { server.unref(); running = { server, port: (server.address() as { port: number }).port }; done(running.port); });
  });
}

export function stopEgress(): void {
  running?.server.close();
  running = null;
}

/** The settings that point a program's package manager and its own requests at the proxy. */
export function proxyEnv(port: number): Record<string, string> {
  const url = `http://127.0.0.1:${port}`;
  return { HTTP_PROXY: url, HTTPS_PROXY: url, http_proxy: url, https_proxy: url, ALL_PROXY: url, npm_config_proxy: url, npm_config_https_proxy: url, NODE_USE_ENV_PROXY: '1', NO_PROXY: '', no_proxy: '' };
}
