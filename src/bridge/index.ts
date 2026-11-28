// The bridge: a repository the person has let use their Claude is given this in place of an OpenAI or Anthropic
// key. It answers the two APIs' requests (chat completions, messages) by asking Claude (complete.ts).
//
// The owner, 28 November 2026: "a bridge script is written for every repo the user installs", "it is just a button
// the user presses if permissions are needed", and asked for it on his own Mac first. Ported from his BitTube
// (apps/bridge/src/server.ts), with these differences:
// - It runs inside Coolimac, one per repository, on 127.0.0.1, on a port the seal is told to let that repository
//   reach (and no other).
// - Every request needs the repository's own token, made fresh for it.
// - A repository may make only so many requests (COOLIMAC_BRIDGE_REQUESTS, 300 unless set). Past that it is told
//   so in the API's own words, and the person's Claude is not asked again until the repository is started again.
//   The person is not shown the count: it is a guard, not a meter.
// - Requests from web pages are refused: only the repository's own programs may call it.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { join } from 'node:path';
import * as anthropic from './anthropic.ts';
import * as openai from './openai.ts';
import { complete, CompletionError, defaultEngine, type Engine } from './complete.ts';

export const MODELS = ['claude-code', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];
const MAX_BODY = 20 * 1024 * 1024;
export const requestLimit = (): number => { const n = Number(process.env.COOLIMAC_BRIDGE_REQUESTS); return Number.isFinite(n) && n >= 1 ? n : 300; };

export interface Bridge { port: number; token: string; asked(): number; close(): Promise<void> }

function given(req: IncomingMessage, url: URL): string {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1];
  const h = (n: string): string => (typeof req.headers[n] === 'string' ? (req.headers[n] as string) : '');
  return bearer || h('x-api-key') || h('x-goog-api-key') || url.searchParams.get('key') || '';
}
const same = (a: string, b: string): boolean => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = []; let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) { fail(new Error('The request body is over 20 MB.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as unknown; done(v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}); } catch { fail(new Error("The request body isn't JSON.")); } });
    req.on('error', fail);
  });
}

/** Starts a bridge for one repository. `dataDir` holds the empty folder Claude is started in. */
export function startBridge(dataDir: string, engine: Engine = defaultEngine(join(dataDir, 'bridge', 'asking'))): Promise<Bridge> {
  const token = `sk-coolimac-${randomBytes(24).toString('base64url')}`;
  let asked = 0;
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://bridge');
    const path = url.pathname.replace(/^\/v1(?=\/)/, '');
    const isAnthropic = path === '/messages';
    const fail = (status: number, message: string, type?: string): void => {
      if (res.headersSent) { res.end(); return; }
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(isAnthropic ? anthropic.error(message, type) : openai.error(message, type)));
    };
    if (req.headers.origin) return fail(403, 'Web pages cannot use this bridge; only the repository\'s own programs can.', 'permission_error');
    if (!same(given(req, url), token)) return fail(401, 'This bridge takes only the key Coolimac gave this repository.', 'authentication_error');
    if (req.method === 'GET' && path === '/models') {
      const created = Math.floor(Date.now() / 1000);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: MODELS.map((id) => ({ id, object: 'model', type: 'model', display_name: id, created, created_at: new Date(created * 1000).toISOString(), owned_by: 'claude' })), has_more: false }));
      return;
    }
    if (req.method !== 'POST' || (path !== '/chat/completions' && path !== '/messages')) return fail(404, `No ${req.method} ${url.pathname} here: this bridge answers /v1/chat/completions and /v1/messages.`, 'not_found_error');
    if (asked >= requestLimit()) return fail(429, `This repository has used the ${requestLimit()} requests to your Claude it may make in one run. Start it again to allow more.`, 'rate_limit_error');
    asked++;
    let body: Record<string, unknown>;
    try { body = await readBody(req); } catch (e) { return fail(400, (e as Error).message, 'invalid_request_error'); }
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    const id = isAnthropic ? `msg_${randomUUID().replace(/-/g, '')}` : `chatcmpl-${randomUUID().replace(/-/g, '')}`;
    try {
      if (isAnthropic) {
        const { completion, stream } = anthropic.readRequest(body);
        if (!stream) {
          const a = await complete(completion, engine, abort.signal);
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(anthropic.response(id, a, completion.model ?? '')));
        } else {
          const send = (e: anthropic.Sse): boolean => res.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
          let opened = false;
          const open = (): void => { if (!opened) { opened = true; res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }); anthropic.opening(id, completion.model || 'claude-code').forEach(send); } };
          let streamed = false;
          const a = await complete(completion, engine, abort.signal, (delta) => { open(); if (!streamed) send(anthropic.textStart()); streamed = true; send(anthropic.textDelta(delta)); });
          open(); anthropic.closing(a, streamed).forEach(send); res.end();
        }
      } else {
        const { completion, stream, usageInStream } = openai.readRequest(body);
        if (!stream) {
          const a = await complete(completion, engine, abort.signal);
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(openai.response(id, a, completion.model ?? '')));
        } else {
          const model = completion.model || 'claude-code';
          const send = (c: unknown): boolean => res.write(`data: ${JSON.stringify(c)}\n\n`);
          let opened = false;
          const open = (): void => { if (!opened) { opened = true; res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }); send(openai.chunk(id, model, { role: 'assistant', content: '' })); } };
          let streamed = false;
          const a = await complete(completion, engine, abort.signal, (delta) => { open(); streamed = true; send(openai.chunk(id, model, { content: delta })); });
          open(); openai.closingChunks(id, a, completion.model ?? '', streamed, usageInStream).forEach(send); res.end('data: [DONE]\n\n');
        }
      }
    } catch (e) {
      if (abort.signal.aborted) return;
      fail(e instanceof CompletionError ? 502 : 500, (e as Error).message);
    }
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      server.unref();
      done({ port: (server.address() as { port: number }).port, token, asked: () => asked, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) });
    });
  });
}

/** What a repository's programs are told, so the usual OpenAI and Anthropic libraries reach the bridge with its token. */
export function bridgeEnv(b: Pick<Bridge, 'port' | 'token'>): Record<string, string> {
  const url = `http://127.0.0.1:${b.port}`;
  return {
    OPENAI_API_KEY: b.token, ANTHROPIC_API_KEY: b.token, ANTHROPIC_AUTH_TOKEN: b.token,
    OPENAI_BASE_URL: `${url}/v1`, OPENAI_API_BASE: `${url}/v1`, ANTHROPIC_BASE_URL: url,
    COOLIMAC_BRIDGE_URL: url, COOLIMAC_BRIDGE_TOKEN: b.token,
    // Its bridge is reached directly, not through the proxy (which passes only public addresses); the seal lets it reach that one port.
    NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
  };
}

// ---------- one bridge per repository, kept by its folder

const bridges = new Map<string, Promise<Bridge>>();
/** The bridge of a repository's folder, started on first asking. */
export function bridgeFor(folder: string, dataDir: string): Promise<Bridge> {
  let b = bridges.get(folder);
  if (!b) { b = startBridge(dataDir); bridges.set(folder, b); b.catch(() => bridges.delete(folder)); }
  return b;
}
/** Whether a repository's folder has a bridge running. */
export const hasBridge = (folder: string): boolean => bridges.has(folder);
/** Closes a repository's bridge. */
export function closeBridge(folder: string): void { const b = bridges.get(folder); bridges.delete(folder); void b?.then((x) => x.close()).catch(() => undefined); }
