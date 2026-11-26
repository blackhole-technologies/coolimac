// Loopback doors: every TCP port a container publishes inside the engine machine is also answered on this Mac at
// 127.0.0.1:<same port>, by forwarding the connection to the machine's own address. So an app mapped to 18089 opens
// at http://127.0.0.1:18089/ and the proxy answers on 80 and 443, as they did when the engine was a Docker socket
// on the Mac (R-33).
//
// Ports from 1024 up listen on 127.0.0.1 only. macOS refuses an ordinary process a loopback-only listener below
// 1024 (EACCES) but allows one on all addresses, so 80 and 443 listen on all addresses and every connection that
// did not arrive at 127.0.0.1 from 127.0.0.1 is dropped before a byte is forwarded: the local network and the
// engine machine itself (which reaches the Mac at its gateway address) get nothing.
import { connect, createServer, type Server as NetServer, type Socket } from 'node:net';
import { engineState } from './machine.ts';
import { run } from './shell.ts';
import type { Server } from './types.ts';

/** `port` is the port published in the machine; `local` is where it answers on this Mac (another port when that one is taken here). */
export interface DoorInfo { port: number; local: number; state: 'open' | 'failed'; error: string | null; }
interface Door extends DoorInfo { listener: NetServer; sockets: Set<Socket>; }

const doors = new Map<number, Door>();
let machineAddress: string | null = null;
let inFlight: Promise<void> | null = null;
let timer: NodeJS.Timeout | null = null;

/** Host ports from `docker ps --format '{{.Ports}}'` lines such as `0.0.0.0:18089->80/tcp, [::]:18089->80/tcp`. UDP is not forwarded. */
export function parsePublishedPorts(lines: string[]): number[] {
  const ports = new Set<number>();
  for (const line of lines) {
    for (const m of line.matchAll(/(?:\d+\.\d+\.\d+\.\d+|\[[0-9a-f:]*\]):(\d+)(?:-(\d+))?->\d+(?:-\d+)?\/tcp/g)) {
      const from = Number(m[1]); const to = m[2] ? Number(m[2]) : from;
      for (let p = from; p <= to && p - from < 256; p++) ports.add(p);
    }
  }
  return [...ports].sort((a, b) => a - b);
}

const isLoopback = (a: string | undefined): boolean => a === '127.0.0.1' || a === '::ffff:127.0.0.1';

function open(port: number): Promise<void> {
  return new Promise((resolve) => {
    const sockets = new Set<Socket>();
    const listener = createServer((client) => {
      if (!isLoopback(client.localAddress) || !isLoopback(client.remoteAddress) || !machineAddress) { client.destroy(); return; }
      const upstream = connect(port, machineAddress);
      sockets.add(client); sockets.add(upstream);
      const end = () => { client.destroy(); upstream.destroy(); sockets.delete(client); sockets.delete(upstream); };
      client.on('error', end); upstream.on('error', end);
      client.on('close', end); upstream.on('close', end);
      client.pipe(upstream); upstream.pipe(client);
    });
    const door: Door = { port, local: port, state: 'open', error: null, listener, sockets };
    doors.set(port, door);
    const fail = (e: NodeJS.ErrnoException): void => {
      door.state = 'failed';
      door.error = e.code === 'EADDRINUSE' ? `Port ${port} is already in use on this Mac.` : e.message;
      resolve();
    };
    listener.once('error', (e: NodeJS.ErrnoException) => {
      // Something on this Mac already has the port (a common one like 8000 or 3000): answer on a free port instead.
      if (e.code !== 'EADDRINUSE' || port < 1024) { fail(e); return; }
      listener.once('error', fail);
      listener.listen(0, '127.0.0.1', () => { door.local = (listener.address() as { port: number }).port; resolve(); });
    });
    listener.listen(port, port < 1024 ? '0.0.0.0' : '127.0.0.1', () => resolve());
  });
}

/** Opens one door directly (tests). */
export function openDoorForTest(port: number): Promise<void> { return open(port); }

function close(door: Door): void {
  doors.delete(door.port);
  for (const s of door.sockets) s.destroy();
  if (door.state === 'open') door.listener.close();
}

/** Opens a door for each published port and closes the doors of ports no longer published. Calls share one run. */
export function syncDoors(server: Server): Promise<void> {
  inFlight ??= reconcile(server).finally(() => { inFlight = null; });
  return inFlight;
}

async function reconcile(server: Server): Promise<void> {
  if (!server.is_localhost) return;
  const engine = await engineState();
  machineAddress = engine.state === 'running' ? engine.address : null;
  if (!machineAddress) return; // keep the doors; they refuse connections until the machine is back
  const ps = await run(server, "docker ps --format '{{.Ports}}'", { timeoutMs: 20000 });
  if (ps.code !== 0) return;
  const wanted = new Set(parsePublishedPorts(ps.stdout.split('\n')));
  for (const door of [...doors.values()]) if (!wanted.has(door.port) || door.state === 'failed') close(door);
  for (const port of wanted) if (!doors.has(port)) await open(port);
}

export function doorList(): DoorInfo[] {
  return [...doors.values()].map(({ port, local, state, error }) => ({ port, local, state, error })).sort((a, b) => a.port - b.port);
}

export function startDoors(local: () => Server): void {
  if (timer) return;
  timer = setInterval(() => void syncDoors(local()).catch(() => undefined), 5000);
  timer.unref();
  void syncDoors(local()).catch(() => undefined);
}

export function stopDoors(): void {
  if (timer) clearInterval(timer);
  timer = null;
  for (const door of [...doors.values()]) close(door);
}
