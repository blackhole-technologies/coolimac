// HTTP server: health, REST API, UI endpoints, server-sent events, terminal and the single-page UI.
import { createServer as createHttpServer, request as httpRequest, type IncomingMessage, type ServerResponse, type Server as HttpServer } from 'node:http';
import { connect as netConnect } from 'node:net';
import { readFileSync, existsSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { randomBytes } from 'node:crypto';

import { ctx, VERSION } from './context.ts';
import { handleApi, callerFromToken, callerFromSession, readBody, NOT_FOUND, type Caller } from './api.ts';
import { HttpError, registerRootUser, verifyPassword, teamsOf, roleIn, roleAtLeast, createTeam, membersOf, createUser, createToken, ABILITIES, isInstanceAdmin } from './teams.ts';
import { subscribe } from './events.ts';
import { spawnOn, spawnPty, spawnLocalPty, q, type PtyProcess } from './shell.ts';
import { teamOfApplication, serverOfApplication } from './queue.ts';
import { teamOfDatabase, serverOfDatabase } from './databases.ts';
import { teamOfService } from './services.ts';
import { containerMetrics, serverMetrics, managedContainers } from './status.ts';
import { teamNotificationSettings, saveTeamNotificationSettings, testNotification } from './notifications.ts';
import { isFunctional } from './servers.ts';
import { templates } from './services.ts';
import { doorList } from './doors.ts';
import { allowNames, goOn, useClaude, removeTrial, startTrial, trialArchive, trialOutput, trialShell, trialsOf, wakeTrial, runOnce, languages, runCode, trialFiles, readTrialFile, writeTrialFile, putOnline, takeOffline, onlineTarget, onlineButDown, setDatabase, queryServed } from './tryrepo.ts';
import { readerSettings, setReaderSettings } from './reader/settings.ts';
import { recordsOf } from './records.ts';
import { catalogOf, feedOf, forget, picksOf, setNote, setShowsOtherSystems, showsOtherSystems, asksClaude, setAsksClaude } from './catalog.ts';
import { engineSealed, machineEnabled } from './machine.ts';
import { relayLog, relayPorts } from './relay.ts';
import { wideListeners } from './exposure.ts';
import { isLocalVisitor, mayOpenTerminal } from './terminals.ts';
import type { Ability, Server } from './types.ts';

const sessions = new Map<string, { userId: number; created: number }>();
const ROOT = new URL('../', import.meta.url).pathname;

function send(res: ServerResponse, status: number, body: unknown, type?: string, headers: Record<string, string> = {}): void {
  const isText = typeof body === 'string' || Buffer.isBuffer(body);
  res.writeHead(status, { 'content-type': type ?? (isText ? 'text/plain; charset=utf-8' : 'application/json'), 'cache-control': 'no-store', ...headers });
  res.end(isText ? body as string | Buffer : JSON.stringify(body));
}

function cookie(req: IncomingMessage, name: string): string | null {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie ?? '');
  return m ? decodeURIComponent(m[1]!) : null;
}

function sessionUser(req: IncomingMessage): number | null {
  const sid = cookie(req, 'coolify_session');
  const s = sid ? sessions.get(sid) : undefined;
  return s ? s.userId : null;
}

function startSession(res: ServerResponse, userId: number): void {
  const sid = randomBytes(32).toString('base64url');
  sessions.set(sid, { userId, created: Date.now() });
  res.setHeader('set-cookie', `coolify_session=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`);
}

// ---------- assets

const assetCache = new Map<string, { body: string | Buffer; type: string }>();
function asset(path: string): { body: string | Buffer; type: string } | null {
  if (assetCache.has(path) && !process.env.COOLIFY_DEV) return assetCache.get(path)!;
  let out: { body: string | Buffer; type: string } | null = null;
  if (/^\/assets\/[\w-]+\.ts$/.test(path)) {
    const file = `${ROOT}ui/${path.slice(8)}`;
    if (existsSync(file)) out = { body: stripTypeScriptTypes(readFileSync(file, 'utf8')), type: 'text/javascript; charset=utf-8' };
  } else if (/^\/assets\/[\w-]+\.css$/.test(path) && path !== "/assets/xterm.css") {
    const file = `${ROOT}ui/${path.slice(8)}`;
    if (existsSync(file)) out = { body: readFileSync(file, 'utf8'), type: 'text/css; charset=utf-8' };
  } else if (/^\/assets\/monaco\/vs\/[\w./-]+\.(js|css|ttf)$/.test(path) && !path.includes('..')) {
    // The Monaco editor (the editor the owner's compiler project uses), served from this app's own copy.
    const file = `${ROOT}node_modules/monaco-editor/min/${path.slice('/assets/monaco/'.length)}`;
    if (existsSync(file)) out = { body: readFileSync(file), type: path.endsWith('.css') ? 'text/css; charset=utf-8' : path.endsWith('.ttf') ? 'font/ttf' : 'text/javascript; charset=utf-8' };
  } else if (path === '/assets/xterm.js') {
    out = { body: readFileSync(`${ROOT}node_modules/@xterm/xterm/lib/xterm.js`), type: 'text/javascript; charset=utf-8' };
  } else if (path === '/assets/xterm.css') {
    out = { body: readFileSync(`${ROOT}node_modules/@xterm/xterm/css/xterm.css`), type: 'text/css; charset=utf-8' };
  } else if (path === '/assets/xterm-fit.js') {
    out = { body: readFileSync(`${ROOT}node_modules/@xterm/addon-fit/lib/addon-fit.js`), type: 'text/javascript; charset=utf-8' };
  } else if (path === '/favicon.svg') {
    out = { body: readFileSync(`${ROOT}ui/favicon.svg`), type: 'image/svg+xml' };
  }
  if (out) assetCache.set(path, out);
  return out;
}

const INDEX = (): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Coolimac</title><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/assets/app.css"><link rel="stylesheet" href="/assets/xterm.css">
<script>try{document.documentElement.dataset.theme=localStorage.getItem('theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')}catch(e){}</script>
</head><body><div id="app"></div><div id="toasts" aria-live="polite"></div><script src="/assets/xterm.js"></script><script src="/assets/xterm-fit.js"></script><script type="module" src="/assets/app.ts"></script></body></html>`;

// ---------- terminal sessions (R-32)

interface Term { id: string; teamId: number; child: PtyProcess; buffer: string[]; listeners: Set<(s: string) => void>; closed: boolean; }
const terms = new Map<string, Term>();

async function startTerminal(teamId: number, server: Server, container: string | null, cols?: number, rows?: number): Promise<Term> {
  const shell = 'if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi';
  // A server terminal is a shell on that server; for localhost that is the engine machine, never the Mac.
  const cmd = container ? `docker exec -it ${q(container)} sh -c ${q(shell)}` : shell;
  const child = await spawnPty(server, cmd, cols, rows);
  const t: Term = { id: randomBytes(12).toString('hex'), teamId, child, buffer: [], listeners: new Set(), closed: false };
  child.onData((s) => { t.buffer.push(s); if (t.buffer.length > 500) t.buffer.shift(); for (const l of t.listeners) l(s); });
  child.onExit(() => { t.closed = true; for (const l of t.listeners) l('\r\n[session closed]\r\n'); setTimeout(() => terms.delete(t.id), 60000); });
  terms.set(t.id, t);
  return t;
}

/** A terminal in a trial's folder. The shell runs inside the trial's own seal: it can do what the trial's program can do and no more. */
async function startTrialTerminal(teamId: number, uuid: string, cols?: number, rows?: number): Promise<Term> {
  const sh = await trialShell(teamId, uuid);
  const child = await spawnLocalPty(sh.file, sh.args, { cwd: sh.cwd, env: sh.env, cols, rows });
  const t: Term = { id: randomBytes(12).toString('hex'), teamId, child, buffer: [], listeners: new Set(), closed: false };
  child.onData((s) => { t.buffer.push(s); if (t.buffer.length > 500) t.buffer.shift(); for (const l of t.listeners) l(s); });
  child.onExit(() => { t.closed = true; for (const l of t.listeners) l('\r\n[session closed]\r\n'); setTimeout(() => terms.delete(t.id), 60000); });
  terms.set(t.id, t);
  return t;
}

// ---------- SSE helper

function sse(req: IncomingMessage, res: ServerResponse): (event: string, data: unknown) => void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  res.write(': connected\n\n');
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  req.on('close', () => clearInterval(ping));
  return (event, data) => { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
}

// ---------- UI endpoints

async function handleUi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const method = req.method ?? 'GET';
  const path = url.pathname.slice(3); // strip /ui
  const { store } = ctx();
  const body = method === 'GET' ? {} : await readBody(req);
  if (path === '/register' && method === 'POST') {
    if (!isLocalVisitor(req.socket.remoteAddress, req.headers)) throw new HttpError(403, 'The first account can only be created from a browser on the Mac that runs Coolimac.');
    const u = registerRootUser(String(body.name ?? ''), String(body.email ?? ''), String(body.password ?? ''));
    startSession(res, u.id);
    return send(res, 201, { ok: true });
  }
  if (path === '/login' && method === 'POST') {
    const u = store.all('users').find((x) => x.email === String(body.email ?? '').trim().toLowerCase());
    if (!u || !verifyPassword(String(body.password ?? ''), u.password_hash)) throw new HttpError(422, 'These credentials do not match our records.');
    startSession(res, u.id);
    return send(res, 200, { ok: true });
  }
  if (path === '/state' && method === 'GET') {
    const uid = sessionUser(req);
    const user = uid !== null ? store.get('users', uid) : undefined;
    return send(res, 200, { version: VERSION, needs_registration: store.all('users').length === 0, registration_open: isLocalVisitor(req.socket.remoteAddress, req.headers), user: user ? { id: user.id, name: user.name, email: user.email } : null });
  }
  const uid = sessionUser(req);
  const user = uid !== null ? store.get('users', uid) : undefined;
  if (!user) throw new HttpError(401, 'Unauthenticated.');
  const role = roleIn(user.current_team_id, user.id);
  const teamId = user.current_team_id;
  const requireRole = (min: 'admin' | 'owner') => { if (!roleAtLeast(role, min)) throw new HttpError(403, 'You do not have permission for this action.'); };

  if (path === '/logout' && method === 'POST') {
    const sid = cookie(req, 'coolify_session'); if (sid) sessions.delete(sid);
    return send(res, 200, { ok: true }, undefined, { 'set-cookie': 'coolify_session=; Path=/; Max-Age=0' });
  }
  if (path === '/me') {
    const inst = store.all('instance_settings')[0]!;
    return send(res, 200, { machine: machineEnabled(), user: { id: user.id, name: user.name, email: user.email }, team: store.get('teams', teamId), role, teams: teamsOf(user.id).map((t) => ({ ...t, role: roleIn(t.id, user.id) })), instance_admin: isInstanceAdmin(user.id), version: VERSION, settings: { is_api_enabled: inst.is_api_enabled, instance_name: inst.instance_name } });
  }
  if (path === '/teams' && method === 'POST') { const t = createTeam(String(body.name ?? 'Team'), (body.description as string) ?? null, user); store.update('users', user.id, { current_team_id: t.id }); return send(res, 201, t); }
  if (path === '/teams/switch' && method === 'POST') {
    const t = teamsOf(user.id).find((x) => x.id === Number(body.team_id));
    if (!t) throw new HttpError(404, 'Team not found.');
    store.update('users', user.id, { current_team_id: t.id });
    return send(res, 200, { ok: true });
  }
  if (path === '/team' && method === 'PATCH') { requireRole('admin'); return send(res, 200, store.update('teams', teamId, { name: String(body.name ?? store.get('teams', teamId)!.name), description: (body.description as string) ?? null })); }
  if (path === '/team/members' && method === 'GET') return send(res, 200, membersOf(teamId));
  if (path === '/team/members' && method === 'POST') {
    requireRole('admin');
    const r = (String(body.role ?? 'member')) as 'member' | 'admin' | 'owner';
    if (r === 'owner') requireRole('owner');
    let u = store.all('users').find((x) => x.email === String(body.email ?? '').trim().toLowerCase());
    if (!u) u = createUser(String(body.name ?? ''), String(body.email ?? ''), String(body.password ?? ''));
    if (roleIn(teamId, u.id)) throw new HttpError(409, 'User is already a member of this team.');
    store.insert('memberships', { team_id: teamId, user_id: u.id, role: r });
    return send(res, 201, { ok: true });
  }
  const memberMatch = /^\/team\/members\/(\d+)$/.exec(path);
  if (memberMatch) {
    requireRole('admin');
    const m = store.all('memberships').find((x) => x.team_id === teamId && x.user_id === Number(memberMatch[1]));
    if (!m) throw new HttpError(404, 'Member not found.');
    if (m.role === 'owner' || body.role === 'owner') requireRole('owner');
    if (method === 'DELETE') {
      if (store.all('memberships').filter((x) => x.team_id === teamId && x.role === 'owner').length === 1 && m.role === 'owner') throw new HttpError(400, 'A team needs at least one owner.');
      store.delete('memberships', m.id); return send(res, 200, { ok: true });
    }
    if (method === 'PATCH') { store.update('memberships', m.id, { role: String(body.role) as 'member' }); return send(res, 200, { ok: true }); }
  }
  if (path === '/tokens' && method === 'GET') { requireRole('admin'); return send(res, 200, store.where('api_tokens', (t) => t.team_id === teamId).map(({ token_hash: _h, ...t }) => t)); }
  if (path === '/tokens' && method === 'POST') {
    requireRole('admin');
    const abilities = (Array.isArray(body.abilities) ? body.abilities : ['read']) as Ability[];
    if (abilities.includes('root') && !isInstanceAdmin(user.id)) throw new HttpError(403, 'Only instance admins can create root tokens.');
    const { token, plain } = createToken(String(body.name ?? 'token'), teamId, user.id, abilities.filter((a) => ABILITIES.includes(a)));
    return send(res, 201, { id: token.id, uuid: token.uuid, name: token.name, abilities: token.abilities, token: plain });
  }
  const tokenMatch = /^\/tokens\/(\w+)$/.exec(path);
  if (tokenMatch && method === 'DELETE') {
    requireRole('admin');
    const t = store.byUuid('api_tokens', tokenMatch[1]!);
    if (!t || t.team_id !== teamId) throw new HttpError(404, 'Token not found.');
    store.delete('api_tokens', t.id); return send(res, 200, { ok: true });
  }
  if (path === '/settings') {
    const inst = store.all('instance_settings')[0]!;
    if (method === 'PATCH') {
      if (!isInstanceAdmin(user.id)) throw new HttpError(403, 'Only instance admins can change instance settings.');
      const patch: Record<string, unknown> = {};
      if (body.is_api_enabled !== undefined) patch.is_api_enabled = !!body.is_api_enabled;
      if (body.instance_name !== undefined) patch.instance_name = body.instance_name || null;
      store.update('instance_settings', inst.id, patch);
    }
    const fresh = store.all('instance_settings')[0]!;
    return send(res, 200, { is_api_enabled: fresh.is_api_enabled, instance_name: fresh.instance_name, data_dir: ctx().dataDir, version: VERSION });
  }
  if (path === '/notifications') {
    if (method === 'PATCH') { requireRole('admin'); return send(res, 200, saveTeamNotificationSettings(teamId, body)); }
    return send(res, 200, teamNotificationSettings(teamId));
  }
  if (path === '/notifications/test' && method === 'POST') { requireRole('admin'); return send(res, 200, await testNotification(teamId)); }
  const claudeMatch = /^\/trials\/([\w-]+)\/claude$/.exec(path);
  if (claudeMatch && method === 'POST') { requireRole('admin'); return send(res, 200, await useClaude(teamId, claudeMatch[1]!, body.on !== false)); }
  const namesMatch = /^\/trials\/([\w-]+)\/allow-names$/.exec(path);
  if (namesMatch && method === 'POST') { requireRole('admin'); return send(res, 200, await allowNames(teamId, namesMatch[1]!)); }
  const goMatch = /^\/trials\/([\w-]+)\/go-on$/.exec(path);
  if (goMatch && method === 'POST') { requireRole('admin'); return send(res, 200, await goOn(teamId, goMatch[1]!)); }
  if (path === '/reader' && method === 'GET') return send(res, 200, readerSettings(teamId));
  if (path === '/reader' && method === 'POST') { requireRole('admin'); return send(res, 200, setReaderSettings(teamId, body)); }
  if (path === '/trials' && method === 'GET') return send(res, 200, trialsOf(teamId));
  if (path === '/trials' && method === 'POST') { requireRole('admin'); return send(res, 201, await startTrial(teamId, String(body.url ?? ''), body.on_mac === true, body.online === true, { fresh: body.fresh === true, runOnce: body.run_once === true || body.run_once === 'on', ...(typeof body.version === 'string' ? { version: body.version } : {}) })); }
  const dlMatch = /^\/trials\/([\w-]+)\/download$/.exec(path);
  if (dlMatch && method === 'GET') {
    const { stream, name } = trialArchive(teamId, dlMatch[1]!);
    res.writeHead(200, { 'content-type': 'application/gzip', 'content-disposition': `attachment; filename="${name.replace(/[^A-Za-z0-9._-]/g, '_')}"`, 'cache-control': 'no-store' });
    stream.pipe(res);
    return;
  }
  const outMatch = /^\/trials\/([\w-]+)\/output$/.exec(path);
  if (outMatch && method === 'GET') return send(res, 200, trialOutput(teamId, outMatch[1]!));
  if (path === '/code/languages' && method === 'GET') return send(res, 200, languages());
  if (path === '/code/run' && method === 'POST') { requireRole('admin'); return send(res, 200, await runCode(String(body.language ?? ''), String(body.code ?? ''))); }
  const filesMatch = /^\/trials\/([\w-]+)\/files$/.exec(path);
  if (filesMatch && method === 'GET') return send(res, 200, trialFiles(teamId, filesMatch[1]!));
  const fileMatch = /^\/trials\/([\w-]+)\/file\/(read|write)$/.exec(path);
  if (fileMatch && method === 'POST') {
    requireRole('admin');
    return send(res, 200, fileMatch[2] === 'read' ? readTrialFile(teamId, fileMatch[1]!, String(body.path ?? '')) : writeTrialFile(teamId, fileMatch[1]!, String(body.path ?? ''), String(body.content ?? '')));
  }
  const dbMatch = /^\/trials\/([\w-]+)\/database$/.exec(path);
  if (dbMatch && method === 'POST') { requireRole('admin'); return send(res, 200, await setDatabase(teamId, dbMatch[1]!, typeof body.kind === 'string' ? body.kind as 'sqlite' | 'postgres' | 'mysql' | 'none' : body.on === true)); }
  const sqlMatch = /^\/trials\/([\w-]+)\/database\/query$/.exec(path);
  if (sqlMatch && method === 'POST') { requireRole('admin'); return send(res, 200, queryServed(teamId, sqlMatch[1]!, String(body.sql ?? ''))); }
  const onlineMatch = /^\/trials\/([\w-]+)\/(online|offline)$/.exec(path);
  if (onlineMatch && method === 'POST') { requireRole('admin'); return send(res, 200, onlineMatch[2] === 'online' ? await putOnline(teamId, onlineMatch[1]!, typeof body.address === 'string' ? body.address : undefined) : takeOffline(teamId, onlineMatch[1]!)); }
  const onceMatch = /^\/trials\/([\w-]+)\/run$/.exec(path);
  if (onceMatch && method === 'POST') { requireRole('admin'); return send(res, 200, await runOnce(teamId, onceMatch[1]!, String(body.command ?? ''))); }
  const wakeMatch = /^\/trials\/([\w-]+)\/wake$/.exec(path);
  if (wakeMatch && method === 'POST') { requireRole('admin'); return send(res, 200, await wakeTrial(teamId, wakeMatch[1]!, typeof body.command === 'string' ? body.command : undefined)); }
  if (path === '/catalog' && method === 'GET') return send(res, 200, catalogOf(teamId));
  if (path === '/records' && method === 'GET') return send(res, 200, recordsOf(teamId));
  if (path === '/videos/settings' && method === 'POST') { requireRole('admin'); if (typeof body.other_systems === 'boolean') setShowsOtherSystems(teamId, body.other_systems); if (typeof body.ask_claude === 'boolean') setAsksClaude(teamId, body.ask_claude); return send(res, 200, { other_systems: showsOtherSystems(teamId), ask_claude: asksClaude(teamId) }); }
  if (path === '/videos' && method === 'GET') return send(res, 200, { other_systems: showsOtherSystems(teamId), ask_claude: asksClaude(teamId), picks: picksOf(teamId), all: feedOf(teamId), notes: Object.fromEntries(catalogOf(teamId).map((e) => [e.key, e.notes ?? {}])) });
  const noteMatch = /^\/catalog\/([\w-]+)\/note$/.exec(path);
  if (noteMatch && method === 'POST') { requireRole('admin'); setNote(teamId, noteMatch[1]!, String(body.id ?? ''), String(body.text ?? '')); return send(res, 200, { ok: true }); }
  const catMatch = /^\/catalog\/([\w-]+)$/.exec(path);
  if (catMatch && method === 'DELETE') { requireRole('admin'); forget(teamId, catMatch[1]!); return send(res, 200, { ok: true }); }
  const trialMatch = /^\/trials\/([\w-]+)$/.exec(path);
  if (trialMatch && method === 'DELETE') { requireRole('admin'); await removeTrial(teamId, trialMatch[1]!); return send(res, 200, { ok: true }); }
  if (path === '/doors') return send(res, 200, doorList());
  if (path === '/seal') return send(res, 200, { sealed: engineSealed(), relay: relayPorts(), ...relayLog(), exposed: await wideListeners() });
  if (path === '/templates') return send(res, 200, templates().map(({ compose: _c, ...t }) => t));

  // Containers for the terminal picker, grouped Servers / Containers.
  if (path === '/terminal/targets') {
    const servers = store.where('servers', (s) => s.team_id === teamId);
    const containers: Array<{ server_uuid: string; server: string; name: string; state: string }> = [];
    for (const s of servers) {
      if (!isFunctional(s)) continue;
      const list = await managedContainers(s);
      for (const c of list ?? []) if (c.state === 'running' && mayOpenTerminal(c.labels, teamId, roleAtLeast(role, 'admin'))) containers.push({ server_uuid: s.uuid, server: s.name, name: c.name, state: c.state });
    }
    return send(res, 200, { servers: servers.map((s) => ({ uuid: s.uuid, name: s.name, functional: isFunctional(s), is_localhost: s.is_localhost })), containers });
  }
  if (path === '/terminal' && method === 'POST' && body.trial_uuid) {
    requireRole('admin');
    const size = (v: unknown, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(hi, Math.max(lo, Math.floor(n))) : undefined; };
    const t = await startTrialTerminal(teamId, String(body.trial_uuid), size(body.cols, 20, 500), size(body.rows, 5, 200));
    return send(res, 201, { id: t.id });
  }
  if (path === '/terminal' && method === 'POST') {
    const server = store.byUuid('servers', String(body.server_uuid ?? ''));
    if (!server || server.team_id !== teamId) throw new HttpError(404, 'Server not found.');
    if (!roleAtLeast(role, 'admin') && !body.container) throw new HttpError(403, 'Only admins can open a server terminal.');
    const container = body.container ? String(body.container) : null;
    if (container && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(container)) throw new HttpError(422, 'Invalid container name.');
    if (container) {
      // The name must be a running managed container this caller may open; a typed name is never trusted.
      const found = ((await managedContainers(server)) ?? []).find((c) => c.name === container && c.state === 'running');
      if (!found || !mayOpenTerminal(found.labels, teamId, roleAtLeast(role, 'admin'))) throw new HttpError(404, 'Container not found.');
    }
    const dim = (v: unknown, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(hi, Math.max(lo, Math.floor(n))) : undefined; };
    const t = await startTerminal(teamId, server, container, dim(body.cols, 20, 500), dim(body.rows, 5, 200));
    return send(res, 201, { id: t.id });
  }
  const termMatch = /^\/terminal\/(\w+)\/(stream|input|resize)$/.exec(path);
  if (termMatch) {
    const t = terms.get(termMatch[1]!);
    if (!t || t.teamId !== teamId) throw new HttpError(404, 'Terminal session not found.');
    if (termMatch[2] === 'input') { if (!t.closed) t.child.write(String(body.data ?? '')); return send(res, 200, { ok: true }); }
    if (termMatch[2] === 'resize') {
      const cols = Math.min(500, Math.max(20, Math.floor(Number(body.cols) || 0))); const rows = Math.min(200, Math.max(5, Math.floor(Number(body.rows) || 0)));
      if (!t.closed) { try { t.child.resize(cols, rows); } catch { /* exited between checks */ } }
      return send(res, 200, { ok: true });
    }
    const push = sse(req, res);
    for (const s of t.buffer) push('data', s);
    const l = (s: string) => push('data', s);
    t.listeners.add(l);
    req.on('close', () => { t.listeners.delete(l); if (t.listeners.size === 0) setTimeout(() => { if (t.listeners.size === 0 && !t.closed) t.child.kill('SIGKILL'); }, 30000); });
    return;
  }

  // Live container logs (R-32): docker logs with a line count, optionally followed.
  if (path === '/logs/stream') {
    const kind = url.searchParams.get('type');
    const uuid = url.searchParams.get('uuid') ?? '';
    const n = Math.min(10000, Math.max(1, Number(url.searchParams.get('lines') ?? 100) || 100));
    const follow = url.searchParams.get('follow') !== 'false';
    let server: Server | undefined; let names: string[] = [];
    if (kind === 'application') {
      const a = store.byUuid('applications', uuid);
      if (!a || teamOfApplication(a) !== teamId) throw new HttpError(404, 'Not found.');
      server = serverOfApplication(a);
      names = ((await managedContainers(server)) ?? []).filter((c) => c.labels['coolify.applicationUuid'] === a.uuid).map((c) => c.name);
    } else if (kind === 'database') {
      const d = store.byUuid('databases', uuid);
      if (!d || teamOfDatabase(d) !== teamId) throw new HttpError(404, 'Not found.');
      server = serverOfDatabase(d); names = [d.uuid];
    } else if (kind === 'service') {
      const s = store.byUuid('services', uuid);
      if (!s || teamOfService(s) !== teamId) throw new HttpError(404, 'Not found.');
      server = store.get('servers', s.server_id);
      const sub = url.searchParams.get('sub');
      names = ((await managedContainers(server!)) ?? []).filter((c) => c.labels['coolify.serviceUuid'] === s.uuid && (!sub || c.labels['coolify.service.subName'] === sub)).map((c) => c.name);
    } else if (kind === 'proxy') {
      server = store.byUuid('servers', uuid);
      if (!server || server.team_id !== teamId) throw new HttpError(404, 'Not found.');
      names = ['coolify-proxy'];
    }
    if (!server) throw new HttpError(404, 'Not found.');
    const name = url.searchParams.get('container') && names.includes(url.searchParams.get('container')!) ? url.searchParams.get('container')! : names[0];
    const push = sse(req, res);
    push('containers', names);
    if (!name) { push('line', 'No running container.'); return; }
    const child = spawnOn(server, `docker logs -n ${n} -t ${follow ? '-f ' : ''}${q(name)}`);
    const onData = (b: Buffer) => { for (const line of b.toString('utf8').split('\n')) if (line) push('line', line); };
    child.stdout?.on('data', onData); child.stderr?.on('data', onData);
    child.on('close', () => push('end', null));
    req.on('close', () => child.kill('SIGKILL'));
    return;
  }

  // Metrics (R-32)
  const metricsMatch = /^\/metrics\/(server|application|database|service)\/(\w+)$/.exec(path);
  if (metricsMatch) {
    const since = Date.now() - Math.min(1440, Number(url.searchParams.get('minutes') ?? 60)) * 60000;
    const [, kind, uuid] = metricsMatch;
    if (kind === 'server') {
      const s = store.byUuid('servers', uuid!);
      if (!s || s.team_id !== teamId) throw new HttpError(404, 'Not found.');
      return send(res, 200, { samples: serverMetrics(s.id, since), scope: s.is_localhost ? 'Engine machine on this Mac (sum of containers)' : 'server' });
    }
    let names: string[] = [];
    if (kind === 'application') {
      const a = store.byUuid('applications', uuid!);
      if (!a || teamOfApplication(a) !== teamId) throw new HttpError(404, 'Not found.');
      names = ((await managedContainers(serverOfApplication(a))) ?? []).filter((c) => c.labels['coolify.applicationUuid'] === a.uuid).map((c) => c.name);
    } else if (kind === 'database') {
      const d = store.byUuid('databases', uuid!);
      if (!d || teamOfDatabase(d) !== teamId) throw new HttpError(404, 'Not found.');
      names = [d.uuid];
    } else {
      const s = store.byUuid('services', uuid!);
      if (!s || teamOfService(s) !== teamId) throw new HttpError(404, 'Not found.');
      names = s.applications.map((a) => `${a.name}-${s.uuid}`);
    }
    return send(res, 200, { samples: containerMetrics(names, since), scope: 'containers' });
  }
  throw new HttpError(404, 'Not found.');
}

// ---------- request handler

/** The name a request was sent to, without its port. */
const askedFor = (req: IncomingMessage): string => (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();

export function createApp(): HttpServer {
  const server = createHttpServer(async (req, res) => {
    // The front door: a request for the address of something that is online on this Mac goes to its program.
    const door = askedFor(req);
    const target = onlineTarget(door);
    if (target) {
      const upstream = httpRequest({ host: target.host, port: target.port, method: req.method, path: req.url, headers: { ...req.headers, 'x-forwarded-host': req.headers.host ?? '', 'x-forwarded-proto': 'http' } }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      });
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end('It is online here, but its program did not answer.'); });
      req.pipe(upstream);
      return;
    }
    if (onlineButDown(door)) { res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '5' }); res.end('It is online here, but its program is not running at this moment. It is started again by itself; try again shortly.'); return; }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';
    try {
      if (url.pathname === '/api/health' || url.pathname === '/api/v1/health') {
        if (ctx().store.migrating) return send(res, 503, 'Database migrations are running.');
        return send(res, 200, 'OK');
      }
      if (url.pathname.startsWith('/api/v1/') || url.pathname === '/api/v1') {
        const path = url.pathname.slice(7) || '/';
        let caller: Caller | null = callerFromToken(req.headers.authorization);
        if (!caller && !req.headers.authorization && req.headers['x-coolify-ui'] === '1') {
          const uid = sessionUser(req);
          if (uid !== null) caller = callerFromSession(uid);
        }
        const body = ['GET', 'HEAD'].includes(method) ? {} : await readBody(req);
        const out = await handleApi(method, path, url.searchParams, body, caller);
        return send(res, out.status, out.body, out.type);
      }
      if (url.pathname.startsWith('/api/') || url.pathname === '/api') return send(res, 404, NOT_FOUND);
      if (url.pathname.startsWith('/ui/')) {
        if (method !== 'GET' && req.headers['x-coolify-ui'] !== '1') throw new HttpError(403, 'Missing UI header.');
        return await handleUi(req, res, url);
      }
      if (url.pathname === '/events') {
        const uid = sessionUser(req);
        const user = uid !== null ? ctx().store.get('users', uid) : undefined;
        if (!user) return send(res, 401, { message: 'Unauthenticated.' });
        const push = sse(req, res);
        const off = subscribe(user.current_team_id, (e) => push(e.event, e.data));
        req.on('close', off);
        return;
      }
      const a = asset(url.pathname);
      if (a) return send(res, 200, a.body, a.type, { 'cache-control': 'no-cache' });
      if (method === 'GET') return send(res, 200, INDEX(), 'text/html; charset=utf-8');
      return send(res, 404, NOT_FOUND);
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, e.body);
      console.error(e);
      if (!res.headersSent) send(res, 500, { message: e instanceof Error ? e.message : 'Server error.' });
    }
  });
  // The same door for connections that are upgraded (a dev server's live reload, anything using WebSockets).
  server.on('upgrade', (req, socket, head) => {
    const target = onlineTarget(askedFor(req));
    if (!target) { socket.destroy(); return; }
    const upstream = netConnect(target.port, target.host, () => {
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\r\n')}\r\n\r\n`);
      if (head.length) upstream.write(head);
      upstream.pipe(socket); socket.pipe(upstream);
    });
    upstream.on('error', () => socket.destroy()); socket.on('error', () => upstream.destroy());
  });
  return server;
}
