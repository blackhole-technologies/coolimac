// Real repositories from the real GitHub, through the web app's real page in WebKit:
//   node scripts/prove-real.ts <owner/repo> [<owner/repo>…]
// It starts a fresh copy of the web app (a new data folder, a port the Mac chooses, no Linux machine), creates
// the first account, pastes each address, waits, and for each one that runs opens its page and saves a picture
// in docs/proof/. Every repository's program runs inside the seal. Nothing is assumed: it prints what happened.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, type Page } from 'playwright';

const repos = process.argv.slice(2);
if (!repos.length) { console.error('usage: node scripts/prove-real.ts <owner/repo> [<owner/repo>…]'); process.exit(2); }
const root = fileURLToPath(new URL('..', import.meta.url));
const shots = join(root, 'docs', 'proof');
mkdirSync(shots, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const env = { ...process.env, COOLIFY_DATA: mkdtempSync(join(tmpdir(), 'coolimac real ')) } as NodeJS.ProcessEnv;
delete env.PORT; delete env.COOLIFY_ENGINE; delete env.COOLIMAC_GITHUB_API; delete env.COOLIMAC_GITHUB_DOWNLOADS;
const server: ChildProcess = spawn(process.execPath, [join(root, 'server.ts')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let base = '';
let log = '';
server.stdout!.on('data', (b: Buffer) => { log += b.toString(); const m = /listening on (http:\/\/\S+?)\/? /.exec(log); if (m && !base) base = m[1]!; });
for (let i = 0; i < 100 && !base; i++) await sleep(100);
if (!base) { console.error('the web app did not start'); process.exit(1); }

const browser = await webkit.launch();
const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await context.newPage();
let ran = 0; let turnedAway = 0; let failed = 0;
try {
  await page.goto(base + '/');
  await page.waitForSelector('#auth input[name=name]');
  await page.fill('#auth input[name=name]', 'Owner');
  await page.fill('#auth input[name=email]', 'owner@example.com');
  await page.fill('#auth input[name=password]', 'a-proof-password');
  await page.click('#auth button');
  await page.waitForSelector('#try input[name=url]');

  for (const repo of repos) {
    const name = repo.replace(/^https:\/\/github\.com\//, '').split('/tree/')[0]!;
    const t0 = Date.now();
    await page.fill('#try input[name=url]', repo);
    await page.click('#try button');
    const row = page.locator('tr', { hasText: name }).first();
    try { await row.waitFor({ timeout: 20000 }); } catch { console.log(`${repo}\n   refused before starting: ${((await page.textContent('.toast')) ?? 'no message').trim()}`); failed++; continue; }
    let text = '';
    for (let i = 0; i < 1500; i++) { text = ((await row.textContent()) ?? '').replace(/\s+/g, ' '); if (!text.includes('Working')) break; await sleep(1000); }
    const secs = Math.round((Date.now() - t0) / 1000);
    const state = ['Running', 'Ready: type to it', 'Cannot run here', 'Failed', 'Ran and stopped', 'Working'].find((s) => text.includes(s)) ?? 'unknown';
    console.log(`${repo}\n   ${state} after ${secs}s. ${text.replace(/ (Open|Output|Terminal|Keep a copy|Remove)\b/g, '').trim().slice(0, 420)}`);
    const file = name.replace(/[^A-Za-z0-9]+/g, '-');
    if (state === 'Running') {
      const [opened]: [Page, unknown] = await Promise.all([context.waitForEvent('page'), row.locator('a', { hasText: 'Open' }).first().click()]);
      await opened.waitForLoadState('load').catch(() => undefined);
      await sleep(2500);
      const title = await opened.title().catch(() => '');
      const body = ((await opened.textContent('body').catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
      console.log(`   opened ${opened.url()}: title "${title}", ${body.length} characters of text, starting "${body.slice(0, 90)}"`);
      await opened.screenshot({ path: join(shots, `real-${file}.png`) });
      await opened.close();
      if (body.length > 0 || title) ran++; else failed++;
    } else if (state === 'Ready: type to it') ran++;
    else if (state === 'Cannot run here') turnedAway++;
    else failed++;
  }
  await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
  await page.screenshot({ path: join(shots, 'real-00-list.png'), fullPage: true });
  // Put it online, with no server added yet: the page should say what is needed, not fail.
  const online = page.locator('[data-online]').first();
  if (await online.count()) {
    await online.click();
    await page.waitForSelector('.modal');
    console.log(`   "Put it online" with no server added says: ${((await page.textContent('.modal')) ?? '').replace(/\s+/g, ' ').trim().slice(0, 260)}`);
    // The address the Mac app hands a repository over with.
    await page.goto(base + '/?online=rodrigozr/ProjectForecaster&branch=master&dir=/&stack=node');
    await page.waitForSelector('.modal');
    console.log(`   opened at the Mac app's hand-over address, the page says: ${((await page.textContent('.modal')) ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)} (address bar now ${page.url().replace(base, '')})`);
    console.log(`   the menu now offers: ${(await page.locator('.sidebar a, nav a').allTextContents()).map((t) => t.trim()).filter(Boolean).join(', ').slice(0, 300)}`);
  }
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
console.log(`\n${repos.length} real repositories: ${ran} ran, ${turnedAway} turned away with a reason, ${failed} failed`);
