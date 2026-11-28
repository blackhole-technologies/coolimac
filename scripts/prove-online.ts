// "Put it online" on this Mac, with a real repository, through the web app's real page in WebKit:
//   node scripts/prove-online.ts <owner/repo>
// Coolimac is the server. This starts a fresh copy of the web app, tries the repository, presses "Put it online",
// and then checks what being online means: it answers at its own address through Coolimac's port; when its program
// is killed it is started again; when Coolimac itself is stopped and started, it is started again with it; and
// "Take offline" closes the address.
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { request } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit } from 'playwright';

const repo = process.argv[2];
if (!repo) { console.error('usage: node scripts/prove-online.ts <owner/repo>'); process.exit(2); }
const root = fileURLToPath(new URL('..', import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok: unknown, what: string): void => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failures++; };

const env = { ...process.env, COOLIFY_DATA: mkdtempSync(join(tmpdir(), 'coolimac online ')) } as NodeJS.ProcessEnv;
delete env.PORT; delete env.COOLIFY_ENGINE; delete env.COOLIMAC_GITHUB_API; delete env.COOLIMAC_GITHUB_DOWNLOADS;
async function startApp(port?: string): Promise<{ server: ChildProcess; base: string; port: string }> {
  const server = spawn(process.execPath, [join(root, 'server.ts')], { cwd: root, env: port ? { ...env, PORT: port } : env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; let base = '';
  server.stdout!.on('data', (b: Buffer) => { log += b.toString(); const m = /listening on (http:\/\/\S+?)\/? /.exec(log); if (m && !base) base = m[1]!; });
  for (let i = 0; i < 100 && !base; i++) await sleep(100);
  if (!base) throw new Error('the web app did not start');
  return { server, base, port: new URL(base).port };
}
/** Asks Coolimac's own port for a page by the name it was put online under, as a browser going to that address would. */
const askAt = (port: string, address: string): Promise<{ status: number; body: string }> => new Promise((done) => {
  const req = request({ host: '127.0.0.1', port: Number(port), path: '/', headers: { host: `${address}:${port}`, accept: 'text/html,application/xhtml+xml', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' } }, (res) => { let body = ''; res.on('data', (b: Buffer) => { body += b.toString(); }); res.on('end', () => done({ status: res.statusCode ?? 0, body })); });
  req.on('error', () => done({ status: 0, body: '' })); req.end();
});
/** Whether two answers are the same page: the same title when they have one (a page may differ in small ways from one request to the next), else the same text. */
const title = (body: string): string | null => /<title>([^<]*)<\/title>/i.exec(body)?.[1] ?? null;
const samePage = (a: string, b: string): boolean => (title(a) !== null && title(b) !== null ? title(a) === title(b) : a === b);
async function until(what: () => Promise<boolean>, seconds: number): Promise<boolean> { for (let i = 0; i < seconds; i++) { if (await what()) return true; await sleep(1000); } return false; }

let app = await startApp();
const browser = await webkit.launch();
const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await context.newPage();
const name = repo.split('/')[1]!;
const address = `${name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}.localhost`;
try {
  await page.goto(app.base + '/');
  await page.waitForSelector('#auth input[name=name]');
  await page.fill('#auth input[name=name]', 'Owner'); await page.fill('#auth input[name=email]', 'owner@example.com'); await page.fill('#auth input[name=password]', 'a-proof-password');
  await page.click('#auth button');
  await page.waitForSelector('#try input[name=url]');
  const handover = process.argv.includes('--handover');
  if (handover) {
    // The address the Mac app opens when its "Put it online…" is pressed.
    await page.goto(`${app.base}/?online=${repo}&branch=${process.argv[process.argv.indexOf('--handover') + 1] ?? 'main'}&dir=/&stack=go`);
    await page.waitForSelector('.modal input[name=address]');
    check(true, `the hand-over address opened "Put it online" for ${repo}, offering ${await page.inputValue('.modal input[name=address]')}`);
    await page.locator('.modal button.primary').click();
    await page.locator('.overlay').waitFor({ state: 'detached', timeout: 60000 });
  } else { await page.fill('#try input[name=url]', repo); await page.click('#try button'); }
  const row = page.locator('tr', { hasText: repo }).first();
  await row.waitFor({ timeout: 20000 });
  let text = '';
  for (let i = 0; i < 900; i++) { text = ((await row.textContent()) ?? '').replace(/\s+/g, ' '); if (!text.includes('Working')) break; await sleep(1000); }
  check(text.includes('Running'), `${repo} was tried and reads: ${text.slice(text.indexOf('Running') >= 0 ? text.indexOf('Running') : 0, 80)}`);
  const before = await askAt(app.port, address);

  if (!handover) {
    await row.locator('[data-online]').click();
    await page.waitForSelector('.modal input[name=address]');
    check((await page.inputValue('.modal input[name=address]')) === address, `"Put it online" offers the address ${address}`);
    await page.locator('.modal button.primary').click();
    await page.locator('.overlay').waitFor({ state: 'detached', timeout: 60000 });
  }
  await page.waitForSelector('[data-offline]');
  const ownAddress = (await row.locator('a', { hasText: 'Open' }).first().getAttribute('href'))!;
  const own = await context.request.get(ownAddress, { headers: { accept: 'text/html,application/xhtml+xml' } }).then((r) => r.text());
  const through = await askAt(app.port, address);
  check(through.status === 200 && samePage(through.body, own) && (handover || !samePage(through.body, before.body)), `it answers at http://${address}:${app.port}/ with its own page (title "${title(through.body) ?? 'none'}", the same as its own port gives)`);
  check(!samePage((await askAt(app.port, 'localhost')).body, own), "Coolimac's own page is still what its own name gives");

  // Its program is killed from outside: it is started again by itself.
  // The program is found by the port it listens on.
  const pids = execFileSync('/bin/sh', ['-c', `lsof -nP -tiTCP:${new URL(ownAddress).port} -sTCP:LISTEN || true`], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  for (const pid of pids) { try { process.kill(Number(pid), 'SIGKILL'); } catch { /* already gone */ } }
  const down = await until(async () => (await askAt(app.port, address)).status !== 200, 15);
  check(down, `after its program was killed (${pids.length} processes), its address stops answering with its page`);
  const back = await until(async () => { const r = await askAt(app.port, address); return r.status === 200 && samePage(r.body, own); }, 240);
  check(back, 'it was started again by itself and answers at its address again');

  // Coolimac itself is stopped and started: what is online comes back with it.
  app.server.kill('SIGTERM');
  await sleep(3000);
  app = await startApp(app.port);
  const again = await until(async () => { const r = await askAt(app.port, address); return r.status === 200 && samePage(r.body, own); }, 300);
  check(again, 'after Coolimac was stopped and started, it came back online at the same address by itself');

  await page.goto(app.base + '/');
  // Coolimac was restarted, so the page may ask to sign in again.
  await page.waitForSelector('#try input[name=url], #auth input[name=email]');
  if (await page.locator('#auth input[name=email]').count()) { await page.fill('#auth input[name=email]', 'owner@example.com'); await page.fill('#auth input[name=password]', 'a-proof-password'); await page.click('#auth button'); await page.waitForSelector('#try input[name=url]'); }
  await page.locator('[data-offline]').first().click();
  await page.waitForSelector('[data-online]');
  check(!samePage((await askAt(app.port, address)).body, own), '"Take offline" closes the address');
} catch (e) {
  failures++; console.log(`FAIL the check stopped: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
} finally {
  await browser.close();
  app.server.kill('SIGTERM');
}
console.log(failures ? `\n${failures} step(s) failed` : '\nevery step passed');
process.exit(failures ? 1 : 0);
