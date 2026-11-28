// The web app, end to end, through its real page in WebKit:
//   node scripts/prove-web.ts
// It starts a stand-in for GitHub serving the projects in examples/ and a fresh copy of the web app (a new data
// folder, a port the Mac chooses, no Linux machine), then does what a person would do: creates the first account,
// pastes each example's address, waits, opens what runs, types to the tools in their terminals, keeps a copy,
// and removes everything. Each step is checked and a picture of the page is saved in docs/proof/.
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, type Page } from 'playwright';
import { startFakeGitHub } from './fake-github.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const shots = join(root, 'docs', 'proof');
mkdirSync(shots, { recursive: true });
let failures = 0;
const check = (c: unknown, what: string): void => { console.log(`${c ? 'PASS' : 'FAIL'} ${what}`); if (!c) failures++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const github = await startFakeGitHub();
const dataDir = mkdtempSync(join(tmpdir(), 'coolimac proof '));
const env = { ...process.env, COOLIFY_DATA: dataDir, COOLIMAC_GITHUB_API: `http://127.0.0.1:${github.port}`, COOLIMAC_GITHUB_DOWNLOADS: `http://127.0.0.1:${github.port}` } as NodeJS.ProcessEnv;
delete env.PORT; delete env.COOLIFY_ENGINE;
const server: ChildProcess = spawn(process.execPath, [join(root, 'server.ts')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let base = '';
let serverLog = '';
server.stdout!.on('data', (b: Buffer) => { serverLog += b.toString(); const m = /listening on (http:\/\/\S+?)\/? /.exec(serverLog); if (m && !base) base = m[1]!; });
server.stderr!.on('data', (b: Buffer) => { serverLog += b.toString(); });
for (let i = 0; i < 100 && !base; i++) await sleep(100);
if (!base) { console.error(`the web app did not start:\n${serverLog}`); process.exit(1); }
check(serverLog.includes('No Linux machine'), `a fresh web app started at ${base} and says: "No Linux machine: repos run directly on this Mac, sealed by macOS."`);

const browser = await webkit.launch();
const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = (name: string, p: Page = page) => p.screenshot({ path: join(shots, `web-${name}.png`) });

try {
  // 1. The first account, created through the page.
  await page.goto(base + '/');
  await page.waitForSelector('#auth input[name=name]');
  check((await page.textContent('#app'))!.includes('Create the root user'), 'a fresh app asks for its first account');
  await page.fill('#auth input[name=name]', 'Owner');
  await page.fill('#auth input[name=email]', 'owner@example.com');
  await page.fill('#auth input[name=password]', 'a-proof-password');
  await page.click('#auth button');
  await page.waitForSelector('#try input[name=url]');
  check((await page.textContent('.content'))!.includes('Docker is used only for a Postgres or MySQL database'), 'after creating the account the first page is Try a repo');
  await shot('01-try-a-repo-empty');

  const row = (name: string) => page.locator('tr', { hasText: `examples/${name}` });
  /** Pastes an example's address, presses Try it, and waits until it is no longer working. Returns the row's text. */
  async function tryIt(name: string, address = `https://github.com/examples/${name}`, seconds = 240): Promise<string> {
    await page.fill('#try input[name=url]', address);
    await page.click('#try button');
    await row(name).waitFor({ timeout: 15000 });
    for (let i = 0; i < seconds * 2; i++) {
      const text = (await row(name).textContent()) ?? '';
      if (!text.includes('Working')) return text.replace(/\s+/g, ' ');
      await sleep(500);
    }
    return 'still working';
  }
  /** Presses the row's Open button and returns the page it opens. */
  async function open(name: string): Promise<Page> {
    const [opened] = await Promise.all([context.waitForEvent('page'), row(name).locator('a', { hasText: 'Open' }).click()]);
    await opened.waitForLoadState('load');
    return opened;
  }

  // 2. A plain page.
  let text = await tryIt('plain-page');
  check(text.includes('Running') && text.includes('Licence: MIT'), `plain-page: ${text.slice(0, 110)}`);
  let opened = await open('plain-page');
  let body = (await opened.textContent('body')) ?? '';
  check(body.includes('Plain page example') && body.includes('Its script ran in the browser'), `plain-page: Open shows the page, and its script ran in the browser (${opened.url()})`);
  await shot('02-plain-page-opened', opened); await opened.close();

  // 3. A Node site, a Python site, a Go site, a page that has to be built.
  for (const [name, title, extra] of [['node-site', 'Node site example', ''], ['python-site', 'Python site example', ''], ['go-site', 'Go site example', 'other devices on your network can reach it'], ['built-page', 'Built page example', '']] as const) {
    text = await tryIt(name);
    check(text.includes('Running') && (!extra || text.includes(extra)), `${name}: ${text.slice(0, 170)}`);
    opened = await open(name);
    body = ((await opened.textContent('body')) ?? '').replace(/\s+/g, ' ');
    check(body.includes(title), `${name}: Open shows "${title}" at ${opened.url()}`);
    if (name !== 'built-page') check(/list \/Users\s*refused/.test(body) && /write outside its own folder\s*refused/.test(body) && /write inside its own folder\s*ALLOWED/.test(body), `${name}: the running program reports it could not list /Users or write outside its folder, and could write inside it`);
    await shot(`03-${name}-opened`, opened); await opened.close();
  }
  check(!existsSync('/private/tmp/coolimac-example-outside'), 'no example program managed to write its file outside its folder');

  // 4. Output of a running program.
  const outputHref = await row('node-site').locator('a', { hasText: 'Output' }).getAttribute('href');
  const output = await (await context.request.get(base + outputHref)).text();
  check(output.includes('[installing]') && output.includes('[starting]') && output.includes('node-site started'), 'node-site: Output shows it installing, starting, and its own line "node-site started"');

  // 5. Two command-line tools, typed to in their sealed terminals.
  for (const [name, command, says] of [['node-tool', 'node cli.ts Coolimac', 'Hello, Coolimac, from the Node tool. list /Users: refused'], ['rust-tool', 'cargo run --release -q -- Coolimac', 'Hello, Coolimac, from the Rust tool. list /Users: refused']] as const) {
    text = await tryIt(name, `examples/${name}`, 600);
    check(text.includes('Ready: type to it in its terminal'), `${name}: ${text.slice(0, 150)}`);
    await row(name).locator('button', { hasText: 'Terminal' }).click();
    await page.waitForSelector('[data-term] .xterm');
    await sleep(1500);
    await page.click('[data-term]');
    await page.keyboard.type(command);
    await page.keyboard.press('Enter');
    let screen = '';
    for (let i = 0; i < 240 && !screen.includes(says); i++) { await sleep(500); screen = ((await page.textContent('[data-term] .xterm-rows')) ?? '').replace(/ /g, ' '); }
    check(screen.includes(says), `${name}: typed "${command}" in its terminal and it answered "${says}"`);
    await shot(`05-${name}-terminal`);
    await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
  }

  // 6. A repository that only runs in Docker, and an address that is not a repository.
  text = await tryIt('docker-only');
  check(text.includes('Cannot run here') && text.includes('Docker, which needs a Linux machine'), `docker-only: ${text.slice(0, 150)}`);
  await shot('06-all-tried');

  // 7. Keep a copy.
  const [download] = await Promise.all([page.waitForEvent('download'), row('node-site').locator('a', { hasText: 'Keep a copy' }).click()]);
  const saved = join(dataDir, download.suggestedFilename());
  await download.saveAs(saved);
  const listing = execFileSync('/usr/bin/tar', ['-tzf', saved], { encoding: 'utf8' });
  check(download.suggestedFilename() === 'node-site.tar.gz' && listing.includes('./server.ts') && listing.includes('./package.json'), `node-site: Keep a copy downloaded ${download.suggestedFilename()} holding its files (${listing.trim().split('\n').length} entries)`);

  // 8. Remove everything, through the page.
  const folders = () => existsSync(join(dataDir, 'native')) ? readdirSync(join(dataDir, 'native')) : [];
  check(folders().length === 7, `before removing, the app holds ${folders().length} trial folders (docker-only's was not kept)`);
  for (let i = 0; i < 8; i++) {
    await page.locator('[data-remove]').first().click();
    await page.locator('.modal button.primary').click();
    await page.locator('.overlay').waitFor({ state: 'detached' });
    await sleep(400);
  }
  await page.waitForFunction(() => document.querySelector('.content')?.textContent?.includes('Nothing is being tried.'));
  check(folders().length === 0, 'after pressing Remove on each, no trial folder is left on disk');
  const still = execFileSync('/bin/sh', ['-c', `pgrep -f ${JSON.stringify(dataDir)} | wc -l`], { encoding: 'utf8' }).trim();
  check(still === '0', `after removing, no program started from the trials is still running (${still})`);
  await shot('08-all-removed');
  check(errors.length === 0, `no page errors (${errors.join('; ')})`);
} catch (e) {
  failures++;
  console.log(`FAIL the proof stopped: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
  await shot('stopped-here').catch(() => undefined);
} finally {
  await browser.close();
  server.kill('SIGTERM');
  github.close();
}
console.log(failures ? `\n${failures} step(s) failed` : '\nevery step passed');
process.exit(failures ? 1 : 0);
