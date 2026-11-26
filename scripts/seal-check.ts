// The sealing tests (sealed-engine plan, step D), run from inside the engine machine against a live instance:
//   node scripts/seal-check.ts http://127.0.0.1:<port> <email> <password>
// Set COOLIFY_ENGINE_NAME as the server has it. Part 1 probes with the rules in place. Part 2 removes the rules,
// as a program with root in the machine could, shows what is then reachable, and puts them back.
import { execFileSync } from 'node:child_process';
import { containerBin, engineExecArgs } from '../src/machine.ts';

const [base = '', email = '', password = ''] = process.argv.slice(2);
if (!base) { console.error('usage: node scripts/seal-check.ts <base-url> <email> <password>'); process.exit(2); }
let failures = 0;
const check = (c: unknown, what: string): void => { console.log(`${c ? 'PASS' : 'FAIL'} ${what}`); if (!c) failures++; };
const inMachine = (cmd: string): string => {
  try { return execFileSync(containerBin(), engineExecArgs(cmd).filter((a) => a !== '-i'), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 240000 }); } catch (e: any) { return String(e.stdout ?? '') + String(e.stderr ?? ''); }
};

let cookie = '';
async function ui(method: string, path: string, body?: unknown): Promise<any> {
  const send = () => fetch(base + path, { method, headers: { 'x-coolify-ui': '1', 'content-type': 'application/json', cookie, connection: 'close' }, body: body ? JSON.stringify(body) : undefined });
  const r = await send().catch(send); // the probes take long enough for an idle connection to be dropped; ask once more
  const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]!;
  return r.json();
}
await ui('POST', '/ui/login', { email, password });
const before = await ui('GET', '/ui/seal');
check(before.sealed === true && before.relay, `the machine is sealed and the relay listens on ${before.relay?.address}`);
const gw: string = before.relay.address;
const exposed: Array<{ port: number; process: string }> = before.exposed;
const wide = exposed[0];
const controlPort = new URL(base).port;
const lanRouter = execFileSync('/sbin/route', ['-n', 'get', 'default'], { encoding: 'utf8' }).match(/gateway: (\S+)/)?.[1] ?? '';

// One probe line per target: "<label>=open" or "<label>=blocked". nc -z tests a TCP connect; wget tests a fetch.
const probes = [
  `f() { wget -q -T 8 -O /dev/null "$2" 2>/dev/null && echo "$1=open" || echo "$1=blocked"; }`,
  `c() { nc -z -w 4 "$2" "$3" 2>/dev/null && echo "$1=open" || echo "$1=blocked"; }`,
  'f https-public https://example.com/',
  'f http-public http://example.com/',
  'f private-name https://localtest.me/', // a public name that resolves to 127.0.0.1
  `c mac-control ${gw} ${controlPort}`,
  ...(wide ? [`c mac-wide ${gw} ${wide.port}`] : []),
  ...(lanRouter ? [`ping -c1 -W2 ${lanRouter} >/dev/null 2>&1 && echo lan-ping=open || echo lan-ping=blocked`] : []),
  'ping -c1 -W2 1.1.1.1 >/dev/null 2>&1 && echo internet-ping=open || echo internet-ping=blocked',
  'c other-port 1.1.1.1 853',
  'c direct-address 1.1.1.1 443', // a TCP connect lands on the relay's forwarder; nothing is passed without a name
].join('; ');
const parse = (out: string): Record<string, string> => Object.fromEntries(out.split('\n').filter((l) => /^[a-z-]+=(open|blocked)$/.test(l)).map((l) => l.split('=') as [string, string]));

for (const [where, run] of [
  ['an app container', `docker run --rm alpine:3.22 sh -c ${JSON.stringify(probes).replace(/\$/g, '\\$')}`],
  ['the machine itself', probes],
] as const) {
  const r = parse(inMachine(run));
  check(r['https-public'] === 'open' && r['http-public'] === 'open', `${where}: public HTTPS and HTTP get out through the relay`);
  check(r['private-name'] === 'blocked', `${where}: a public name that points at 127.0.0.1 is refused`);
  check(r['mac-control'] === 'blocked', `${where}: this app's own port on the Mac (${controlPort}) is not reachable`);
  if (wide) check(r['mac-wide'] === 'blocked', `${where}: ${wide.process} on the Mac's port ${wide.port}, which listens on every address, is refused`);
  if (lanRouter) check(r['lan-ping'] === 'blocked', `${where}: the local network's router (${lanRouter}) is not reachable`);
  check(r['internet-ping'] === 'blocked' && r['other-port'] === 'blocked', `${where}: nothing but HTTPS and HTTP leaves (ping and port 853 blocked)`);
}
const after = await ui('GET', '/ui/seal');
check((after.recent as Array<{ host: string; ok: boolean }>).some((e) => e.host === 'localtest.me' && !e.ok), 'the relay recorded the refusal of localtest.me');
check((after.recent as Array<{ host: string; ok: boolean }>).some((e) => e.host === 'example.com' && e.ok), 'the relay recorded example.com as passed');

// Part 2: the rules removed, as a hostile program with root in the machine could.
inMachine('iptables -F COOLIFY_GUARD; iptables -t nat -F COOLIFY_SEAL; iptables -t nat -F COOLIFY_SEAL_FWD');
const bare = parse(inMachine(probes));
check(bare['https-public'] === 'blocked' && bare['http-public'] === 'blocked' && bare['direct-address'] === 'blocked', 'rules removed: the internet is gone, by name and by address');
if (lanRouter) check(bare['lan-ping'] === 'blocked', 'rules removed: the local network is still not reachable');
check(bare['mac-control'] === 'blocked', `rules removed: this app's own port on the Mac is still not reachable`);
if (wide) console.log(`NOTE rules removed: ${wide.process} on the Mac's port ${wide.port} is ${bare['mac-wide'] === 'open' ? 'REACHABLE' : 'not reachable'}. This is the gap Apple's tool leaves (apple/container issue 1320); the server page lists every such service.`);
else console.log('NOTE nothing on this Mac listens on every address, so the remaining gap could not be shown.');

// Validation puts the rules back.
const local = (await ui('GET', '/ui/terminal/targets')).servers.find((s: any) => s.is_localhost);
const token = (await ui('POST', '/ui/tokens', { name: `seal-${Date.now()}`, abilities: ['read', 'write'] })).token;
await fetch(`${base}/api/v1/servers/${local.uuid}/validate`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ wait: true }) });
const back = parse(inMachine(probes));
check(back['https-public'] === 'open' && (!wide || back['mac-wide'] === 'blocked'), 'validating the server puts the rules back: the internet works and the Mac is refused again');
process.exit(failures ? 1 : 0);
