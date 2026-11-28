// The relay: the engine machine's only way out (sealed-engine plan, step D).
//
// The machine sits on an internal network with no route to the internet or the local network. Rules inside the
// machine send its outbound HTTPS (443), HTTP (80) and DNS to three listeners here, bound to that network's
// gateway address on this Mac. The relay learns where a connection wants to go from the TLS server name or the
// HTTP Host header, resolves that name itself, and passes the connection on only when the address is a public
// internet address: never this Mac, never the local network, never a private, link-local or reserved range.
//
// The rules in the machine only point traffic here. If a program in the machine removes them it loses the
// internet; it gains no other route. What the relay cannot do is hide services on this Mac that listen on every
// address: the machine reaches those at the gateway address directly (apple/container issue 1320).
import { connect, createServer, isIP, type Server as NetServer, type Socket } from 'node:net';
import { createSocket, type Socket as UdpSocket } from 'node:dgram';
import { promises as dns } from 'node:dns';

// ---------- policy

function v4ToInt(ip: string): number { return ip.split('.').reduce((n, p) => n * 256 + Number(p), 0); }
const V4_REFUSED: Array<[string, number]> = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

/** True only for an address on the public internet. */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const n = v4ToInt(ip);
    return !V4_REFUSED.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4ToInt(base) / 2 ** (32 - bits)));
  }
  if (kind === 6) {
    const lower = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isPublicAddress(mapped[1]!);
    const first = parseInt(lower.split(':')[0] || '0', 16);
    if ((first & 0xe000) !== 0x2000) return false; // only global unicast 2000::/3
    if (lower.startsWith('2001:db8:') || lower.startsWith('2002:')) return false; // documentation; 6to4 (can wrap a private v4)
    return true;
  }
  return false;
}

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?)(\.[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?)*$/;

/** Resolves `host` and returns a public address for it, or the reason it is refused. */
export async function publicAddressOf(host: string, lookup: (h: string) => Promise<string[]> = systemLookup): Promise<{ address: string } | { refused: string }> {
  const name = host.toLowerCase().replace(/\.$/, '');
  if (isIP(name)) return isPublicAddress(name) ? { address: name } : { refused: 'not a public address' };
  if (!HOSTNAME.test(name) || !name.includes('.')) return { refused: 'not a public host name' };
  let addresses: string[];
  try { addresses = await lookup(name); } catch { return { refused: 'name does not resolve' }; }
  if (!addresses.length) return { refused: 'name does not resolve' };
  // Every address must be public: a name that also points at a private address is refused outright.
  if (!addresses.every(isPublicAddress)) return { refused: 'resolves to a private or reserved address' };
  return { address: addresses.find((a) => isIP(a) === 4) ?? addresses[0]! };
}

// A package tool can open hundreds of connections at once, and the Mac's name lookups then fail for a moment. A
// name just looked up is remembered for a minute, lookups for the same name share one answer, and a failed lookup
// is tried twice more before the name is said not to resolve.
const looked = new Map<string, { at: number; addresses: string[] }>();
const looking = new Map<string, Promise<string[]>>();
async function systemLookup(host: string): Promise<string[]> {
  const kept = looked.get(host);
  if (kept && Date.now() - kept.at < 60000) return kept.addresses;
  let job = looking.get(host);
  if (!job) {
    job = (async () => {
      let last: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try { const addresses = (await dns.lookup(host, { all: true })).map((a) => a.address); looked.set(host, { at: Date.now(), addresses }); return addresses; }
        catch (e) { last = e; await new Promise((r) => setTimeout(r, 200 * (attempt + 1))); }
      }
      throw last;
    })().finally(() => looking.delete(host));
    looking.set(host, job);
  }
  return job;
}

// ---------- reading the destination

/** The server name in a TLS ClientHello: a string, null when there is none, 'more' when the record is not all here yet. */
export function serverNameOf(buf: Buffer): string | null | 'more' {
  if (buf.length < 5) return 'more';
  if (buf[0] !== 0x16) return null; // not a TLS handshake record
  const recordEnd = 5 + buf.readUInt16BE(3);
  if (buf.length < recordEnd) return recordEnd > 5 + 16384 ? null : 'more';
  let p = 5;
  if (buf[p] !== 0x01) return null; // not a ClientHello
  p += 4 + 2 + 32; // handshake header, version, random
  if (p >= recordEnd) return null;
  p += 1 + buf[p]!; // session id
  if (p + 2 > recordEnd) return null;
  p += 2 + buf.readUInt16BE(p); // cipher suites
  if (p + 1 > recordEnd) return null;
  p += 1 + buf[p]!; // compression methods
  if (p + 2 > recordEnd) return null;
  const extEnd = Math.min(recordEnd, p + 2 + buf.readUInt16BE(p));
  p += 2;
  while (p + 4 <= extEnd) {
    const type = buf.readUInt16BE(p); const len = buf.readUInt16BE(p + 2);
    p += 4;
    if (type === 0 && p + 5 <= extEnd && buf[p + 2] === 0) {
      const nameLen = buf.readUInt16BE(p + 3);
      if (p + 5 + nameLen <= extEnd) return buf.subarray(p + 5, p + 5 + nameLen).toString('ascii');
      return null;
    }
    p += len;
  }
  return null;
}

/** The Host of a plain HTTP request: a string, null when the head has none, 'more' when the head is not all here yet. */
export function httpHostOf(buf: Buffer): string | null | 'more' {
  const end = buf.indexOf('\r\n\r\n');
  if (end < 0) return buf.length > 16384 ? null : 'more';
  const m = /\r\nhost:[ \t]*([^\r\n]+)/i.exec(buf.subarray(0, end + 2).toString('latin1'));
  if (!m) return null;
  const value = m[1]!.trim();
  const v6 = /^\[([0-9a-f:.]+)\](?::\d+)?$/i.exec(value);
  return v6 ? v6[1]! : value.replace(/:\d+$/, '');
}

// ---------- the listeners

export interface RelayEntry { t: number; kind: 'https' | 'http' | 'dns'; host: string; ok: boolean; reason: string | null; }
export interface RelayPorts { address: string; tls: number; http: number; dns: number; }

const LOG_MAX = 200;
const log: RelayEntry[] = [];
let counts = { passed: 0, refused: 0 };
function record(kind: RelayEntry['kind'], host: string, reason: string | null): void {
  log.push({ t: Date.now(), kind, host, ok: reason === null, reason });
  if (log.length > LOG_MAX) log.shift();
  if (reason === null) counts.passed++; else counts.refused++;
}
export function relayLog(): { passed: number; refused: number; recent: RelayEntry[] } {
  return { ...counts, recent: log.slice(-50).reverse() };
}

function handler(kind: 'https' | 'http', upstreamPort: number, read: (b: Buffer) => string | null | 'more'): (client: Socket) => void {
  return (client) => {
    let head = Buffer.alloc(0);
    let decided = false;
    const timer = setTimeout(() => { if (!decided) client.destroy(); }, 10000);
    client.on('error', () => client.destroy());
    const onData = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk]);
      const host = read(head);
      if (host === 'more') return;
      decided = true; clearTimeout(timer);
      client.off('data', onData); client.pause();
      if (host === null) { record(kind, '(no name)', kind === 'https' ? 'no server name in the TLS hello' : 'no Host header'); client.destroy(); return; }
      void publicAddressOf(host).then((r) => {
        if ('refused' in r) { record(kind, host, r.refused); client.destroy(); return; }
        const upstream = connect(upstreamPort, r.address);
        let connected = false;
        upstream.on('error', () => { if (!connected) record(kind, host, 'could not connect'); client.destroy(); });
        upstream.on('connect', () => {
          connected = true;
          record(kind, host, null);
          upstream.write(head);
          client.pipe(upstream); upstream.pipe(client);
          client.resume();
        });
        client.on('close', () => upstream.destroy());
        upstream.on('close', () => client.destroy());
      });
    };
    client.on('data', onData);
  };
}

/** The first question of a DNS query: its name, type and where the question section ends; null when it cannot be read. */
export function dnsQuestionOf(query: Buffer): { name: string; type: number; end: number } | null {
  if (query.length < 17 || (query[2]! & 0x80) !== 0 || query.readUInt16BE(4) < 1) return null; // too short, a response, or no question
  const labels: string[] = [];
  let p = 12;
  for (;;) {
    const len = query[p];
    if (len === undefined || len > 63) return null; // truncated, or a compression pointer (never in a question)
    p += 1;
    if (len === 0) break;
    if (p + len > query.length) return null;
    labels.push(query.subarray(p, p + len).toString('ascii'));
    p += len;
  }
  if (p + 4 > query.length) return null;
  return { name: labels.join('.'), type: query.readUInt16BE(p), end: p + 4 };
}

/** A DNS response to `query`: the question echoed, then one A record per address (or a response code and no records). */
export function dnsAnswer(query: Buffer, end: number, addresses: string[], rcode = 0): Buffer {
  const header = Buffer.alloc(12);
  query.copy(header, 0, 0, 2); // id
  header[2] = 0x80 | (query[2]! & 0x01); // response; recursion desired as asked
  header[3] = 0x80 | rcode; // recursion available
  header.writeUInt16BE(1, 4); header.writeUInt16BE(addresses.length, 6);
  const records = addresses.map((a) => Buffer.concat([Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]), Buffer.from(a.split('.').map(Number))]));
  return Buffer.concat([header, query.subarray(12, end), ...records]);
}

/**
 * Answers the machine's DNS questions through this Mac's ordinary name lookup, so it follows the Mac across
 * networks. Only public IPv4 addresses are given out: a name that leads anywhere else does not exist as far as the
 * machine is told, and IPv6 questions get an empty answer because the machine has no IPv6 route. Answers decide
 * nothing: the relay resolves every name again before it connects.
 */
function dnsResponder(socket: UdpSocket): void {
  socket.on('message', (query, from) => {
    const q = dnsQuestionOf(query);
    if (!q) return;
    const reply = (addresses: string[], rcode = 0): void => { socket.send(dnsAnswer(query, q.end, addresses, rcode), from.port, from.address); };
    if (q.type !== 1) { reply([]); return; }
    dns.lookup(q.name, { all: true, family: 4 }).then(
      (found) => {
        const ok = found.map((a) => a.address).filter(isPublicAddress);
        if (ok.length) reply(ok.slice(0, 8));
        else { record('dns', q.name, 'resolves to a private or reserved address'); reply([], 3); }
      },
      () => reply([], 3),
    );
  });
  socket.on('error', () => undefined);
}

let running: { ports: RelayPorts; tls: NetServer; http: NetServer; dns: UdpSocket } | null = null;

function listenTcp(address: string, onConnection: (c: Socket) => void): Promise<NetServer> {
  return new Promise((resolve, reject) => {
    const s = createServer(onConnection);
    s.once('error', reject);
    s.listen(0, address, () => resolve(s));
  });
}

/** Starts the relay on the internal network's gateway address, on ports the system chooses. Calling again with the same address returns the same ports. */
export async function startRelay(gateway: string): Promise<RelayPorts> {
  if (running?.ports.address === gateway) return running.ports;
  stopRelay();
  const tls = await listenTcp(gateway, handler('https', 443, serverNameOf));
  const http = await listenTcp(gateway, handler('http', 80, httpHostOf));
  const udp = createSocket('udp4');
  dnsResponder(udp);
  await new Promise<void>((resolve, reject) => { udp.once('error', reject); udp.bind(0, gateway, () => resolve()); });
  const port = (s: NetServer): number => (s.address() as { port: number }).port;
  running = { ports: { address: gateway, tls: port(tls), http: port(http), dns: udp.address().port }, tls, http, dns: udp };
  return running.ports;
}

export function stopRelay(): void {
  if (!running) return;
  running.tls.close(); running.http.close();
  try { running.dns.close(); } catch { /* closed */ }
  running = null;
}

export function relayPorts(): RelayPorts | null { return running?.ports ?? null; }
