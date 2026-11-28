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
/** Puts text into an editor on the page through the editor's own interface (typing would trigger its auto-indent). */
const setEditor = (p: Page, selector: string, text: string): Promise<void> => p.evaluate(([sel, value]) => {
  const area = document.querySelector(sel!) as HTMLTextAreaElement;
  const editor = (area.nextElementSibling as unknown as { editor?: { setValue: (v: string) => void } } | null)?.editor;
  if (editor) editor.setValue(value!); else { area.value = value!; }
}, [selector, text]);
/** What the editor on the page looks like: whether Monaco is there and how many colours its text is drawn in. */
const editorLook = (p: Page, selector: string): Promise<string> => p.evaluate((sel) => {
  const holder = (document.querySelector(sel) as HTMLElement).nextElementSibling as HTMLElement | null;
  if (!holder?.querySelector('.monaco-editor')) return 'a plain text box';
  const colours = new Set([...holder.querySelectorAll('.view-line span span')].map((e) => getComputedStyle(e).color));
  return `the Monaco editor, its text drawn in ${colours.size} colours`;
}, selector);

// PROVE_DATA names a data folder that is kept between runs, so that the run records made here build up; without
// it each run starts from nothing in a folder of its own.
const kept = process.env.PROVE_DATA;
if (kept) mkdirSync(kept, { recursive: true });
const env = { ...process.env, COOLIFY_DATA: kept ?? mkdtempSync(join(tmpdir(), 'coolimac real ')) } as NodeJS.ProcessEnv;
delete env.PORT; delete env.COOLIFY_ENGINE; delete env.COOLIMAC_GITHUB_API; delete env.COOLIMAC_GITHUB_DOWNLOADS;
const server: ChildProcess = spawn(process.execPath, [join(root, 'server.ts')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let base = '';
let log = '';
server.stdout!.on('data', (b: Buffer) => { log += b.toString(); const m = /listening on (http:\/\/\S+?)\/? /.exec(log); if (m && !base) base = m[1]!; });
let errors = '';
server.stderr!.on('data', (b: Buffer) => { errors += b.toString(); });
for (let i = 0; i < 100 && !base; i++) await sleep(100);
if (!base) { console.error('the web app did not start'); process.exit(1); }

const browser = await webkit.launch();
const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await context.newPage();
let ran = 0; let turnedAway = 0; let failed = 0;
try {
  await page.goto(base + '/');
  // A kept data folder already has its account: sign in instead of making one.
  await page.waitForSelector('#auth input[name=email]');
  if (await page.locator('#auth input[name=name]').count()) await page.fill('#auth input[name=name]', 'Owner');
  await page.fill('#auth input[name=email]', 'owner@example.com');
  await page.fill('#auth input[name=password]', 'a-proof-password');
  await page.click('#auth button');
  await page.waitForSelector('#try input[name=url]');

  for (const repo of repos) {
    const name = repo.replace(/^https:\/\/github\.com\//, '').split('/tree/')[0]!;
    // With a kept data folder, an earlier try of the same repository may still be in the list: it is removed first,
    // so that what is read below is this try and not the old one.
    await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
    for (let n = 0; n < 5; n++) {
      const old = page.locator('.card', { hasText: 'Tried repos' }).first().locator('tr', { hasText: name }).first();
      if (!(await old.count()) || !(await old.locator('[data-remove]').count())) break;
      await old.locator('[data-remove]').click(); await page.locator('.modal button.primary').click(); await page.locator('.overlay').waitFor({ state: 'detached' }); await sleep(800);
    }
    const t0 = Date.now();
    await page.fill('#try input[name=url]', repo);
    await page.click('#try button');
    // The row in the list of tries, not the Catalog's row for the same repository.
    const row = page.locator('.card', { hasText: 'Tried repos' }).first().locator('tr', { hasText: name }).first();
    try { await row.waitFor({ timeout: 20000 }); } catch { console.log(`${repo}\n   refused before starting: ${((await page.textContent('.toast')) ?? 'no message').trim()}`); failed++; continue; }
    let text = '';
    for (let i = 0; i < Number(process.env.PROVE_WAIT ?? 1500); i++) { text = ((await row.textContent()) ?? '').replace(/\s+/g, ' '); if (!text.includes('Working')) break; await sleep(1000); }
    const secs = Math.round((Date.now() - t0) / 1000);
    // A row may hold more than one state word (its reason can quote an earlier state): a failure is believed first.
    const state = ['Failed', 'Cannot run here', 'Running', 'Ready: type to it', 'Ran and stopped', 'Working'].find((s) => text.includes(s)) ?? 'unknown';
    console.log(`${repo}\n   ${state} after ${secs}s. ${text.replace(/ (Open|Output|Terminal|Keep a copy|Remove)\b/g, '').trim().slice(0, 420)}`);
    const file = name.replace(/[^A-Za-z0-9]+/g, '-');
    if (state === 'Running') {
      // What the page's own scripts report: an empty page usually says why here.
      const said: string[] = [];
      const listen = (p: Page): void => { p.on('pageerror', (e) => said.push(`error: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error') said.push(`console: ${m.text()}`); }); p.on('requestfailed', (r) => said.push(`failed to load: ${r.url()}`)); };
      context.once('page', listen);
      const got = await Promise.all([context.waitForEvent('page', { timeout: 30000 }), row.locator('a', { hasText: 'Open' }).first().click({ timeout: 30000 })]).catch(() => null);
      if (!got) { console.log('   its page did not open'); failed++; continue; }
      const [opened]: [Page, unknown] = got;
      await opened.waitForLoadState('load').catch(() => undefined);
      // PROVE_SHOT_WAIT: seconds to give a page that loads a large program (WebAssembly) before it is read and pictured.
      await sleep(Number(process.env.PROVE_SHOT_WAIT ?? 2.5) * 1000);
      const title = await opened.title().catch(() => '');
      const body = ((await opened.textContent('body').catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
      console.log(`   opened ${opened.url()}: title "${title}", ${body.length} characters of text, starting "${body.slice(0, 90)}"`);
      if (said.length) console.log(`   the page reported: ${[...new Set(said)].slice(0, 6).map((t) => t.slice(0, 220)).join(' || ')}`);
      await opened.screenshot({ path: join(shots, `real-${file}.png`) });
      // PROVE_SAFARI=1: the same page opened in Safari itself (what the owner uses), and Safari's window pictured.
      if (process.env.PROVE_SAFARI) {
        const { execFileSync } = await import('node:child_process');
        execFileSync('/usr/bin/open', ['-a', 'Safari', opened.url()]);
        await sleep(Number(process.env.PROVE_SHOT_WAIT ?? 15) * 1000 + 5000);
        const id = execFileSync('/usr/bin/swift', ['-e', 'import CoreGraphics; let l = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]; if let w = l.first(where: { ($0["kCGWindowOwnerName"] as? String) == "Safari" && ($0["kCGWindowLayer"] as? Int) == 0 }) { print(w["kCGWindowNumber"]!) }'], { encoding: 'utf8' }).trim();
        // Safari's window shows the owner's own tabs and bookmarks, so its picture is kept outside the project.
        const where = join(tmpdir(), `coolimac-safari-${file}.png`);
        if (id) { execFileSync('/usr/sbin/screencapture', ['-x', '-l', id, where]); console.log(`   opened in Safari and pictured (kept outside the project): ${where}`); }
      }
      await opened.close();
      if (body.length > 0 || title) ran++; else failed++;
    } else if (state === 'Ready: type to it') ran++;
    else if (state === 'Cannot run here') turnedAway++;
    else failed++;
  }
  await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
  await page.screenshot({ path: join(shots, 'real-00-list.png'), fullPage: true });
  // The Videos page: today's picks and every video, with a player.
  if (process.env.PROVE_VIDEOS_PAGE) {
    await page.locator('a', { hasText: 'Videos' }).first().click();
    await page.waitForSelector('[data-player]', { state: 'attached' });
    const cards = await page.locator('.card').evaluateAll((els) => els.map((c) => `${c.querySelector('h2')?.textContent ?? ''}: ${c.querySelectorAll('[data-play]').length}`));
    console.log(`   the Videos page shows: ${cards.join('; ')}`);
    const picks = page.locator('.card', { hasText: "Today's picks" }).locator('[data-play]');
    console.log(`   today's picks: ${(await picks.allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim().slice(0, 70)).join(' || ').slice(0, 700)}`);
    const titles = async (): Promise<string[]> => (await page.locator('[data-play] span span:first-child, [data-play] > span:nth-of-type(1)').allTextContents()).map((t) => t.trim());
    const hidden = await titles();
    await page.locator('[data-other-systems]').check(); await sleep(2500); await page.waitForSelector('[data-other-systems]', { state: 'attached' });
    const shown = await titles();
    console.log(`   with the setting off the page lists ${hidden.length} videos, ${hidden.filter((t) => /windows|linux|android|ubuntu/i.test(t)).length} of them naming Windows, Linux or Android; with it on, ${shown.length}, of which: ${shown.filter((t) => !hidden.includes(t)).map((t) => t.slice(0, 60)).join(' || ').slice(0, 400)}`);
    await page.locator('[data-other-systems]').uncheck(); await sleep(2000);
    if (await picks.count()) { await picks.first().click(); await sleep(6000); const box = await page.locator('[data-player] iframe').boundingBox(); console.log(`   pressing the first pick opens a player ${Math.round(box?.width ?? 0)} by ${Math.round(box?.height ?? 0)}`); await page.screenshot({ path: join(shots, 'real-videos-page.png') }); }
    await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
  }
  // Videos its README points to.
  const vids = page.locator('[data-videos]').first();
  if (await vids.count()) {
    await vids.click(); await page.waitForSelector('.modal');
    const plays = page.locator('.modal [data-play]');
    console.log(`   Videos: ${(await plays.allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim()).join(' || ').slice(0, 520)}`);
    const note = page.locator('.modal [data-note]').first();
    if (await note.count()) {
      await note.fill('Watch this one first.'); await note.dispatchEvent('change'); await sleep(800);
      const kept = await page.evaluate(async () => ((await (await fetch('/ui/catalog')).json()) as Array<{ repo: string; notes?: Record<string, string> }>).map((c) => `${c.repo}: ${JSON.stringify(c.notes ?? {})}`).join('; '));
      console.log(`   a note written under the first video is kept in the Catalog as: ${kept.slice(0, 200)}`);
    }
    const shortsListed = page.locator('.modal [data-play][data-short="1"]');
    if (await shortsListed.count()) {
      console.log(`   Shorts listed: ${await shortsListed.count()}; first: ${((await shortsListed.first().textContent()) ?? '').replace(/\s+/g, ' ').trim().slice(0, 140)}`);
      await shortsListed.first().click(); await sleep(7000);
      const box = await page.locator('.modal [data-player] iframe').boundingBox();
      console.log(`   the Short's player is ${Math.round(box?.width ?? 0)} wide by ${Math.round(box?.height ?? 0)} tall`);
      await page.locator('.modal [data-player]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, 'real-short-player.png') });
    }
    await plays.first().click(); await sleep(6000);
    const frame = page.frameLocator('.modal [data-player] iframe');
    const title = await frame.locator('.ytp-title-link, .ytp-title-text').first().textContent({ timeout: 15000 }).catch(() => '');
    const error = await frame.locator('.ytp-error').first().textContent({ timeout: 1000 }).catch(() => '');
    console.log(`   the player, after pressing the first: ${title ? `shows "${title.trim().slice(0, 80)}"` : 'no title read'}${error ? `; it reports: ${error.trim().slice(0, 120)}` : ''}`);
    await page.screenshot({ path: join(shots, 'real-video-player.png') });
    if (false) console.log(`${(await page.locator('.modal a').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim()).join(' || ').slice(0, 420)}`);
    await page.locator('.modal button').first().click().catch(() => undefined); await page.keyboard.press('Escape').catch(() => undefined);
    await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
  }
  // The files editor: change the page's title, save, and reload the running page.
  if (process.env.PROVE_FILES && (await page.locator('[data-edit-files]').count())) {
    await page.locator('[data-edit-files]').first().click();
    await page.waitForSelector('[data-file-list]');
    const names = await page.locator('[data-file-list] option').allTextContents();
    const html = names.find((n) => /(^|\/)index\.html$/.test(n));
    console.log(`   Files lists ${names.length} files (${names.slice(0, 6).join(', ')}…); none from node_modules: ${!names.some((n) => n.includes('node_modules'))}`);
    if (html) {
      await page.selectOption('[data-file-list]', html);
      await page.waitForFunction(() => (document.querySelector('[data-file-text]') as HTMLTextAreaElement).value.length > 0);
      const before = await page.inputValue('[data-file-text]');
      await sleep(1500);
      console.log(`   the file opens in: ${await editorLook(page, '[data-file-text]')}`);
      await page.screenshot({ path: join(shots, 'real-files-editor.png') });
      await setEditor(page, '[data-file-text]', before.replace(/<title>[^<]*<\/title>/, '<title>Changed in Coolimac</title>'));
      await page.locator('[data-file-save]').click();
      await sleep(1500);
      const href = await page.locator('a', { hasText: 'Open' }).first().getAttribute('href');
      const served = href ? await (await context.request.get(href)).text() : '';
      console.log(`   after changing <title> in ${html} and saving (${((await page.textContent('[data-file-note]')) ?? '').trim()}), its running page's title is: ${/<title>([^<]*)<\/title>/.exec(served)?.[1] ?? 'not found'} (it was: ${/<title>([^<]*)<\/title>/.exec(before)?.[1] ?? 'none'})`);
    }
    await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
  }
  // PROVE_TERM="<command>": open the repository's Terminal in the page, type the command and Enter as a person would,
  // wait PROVE_TERM_WAIT seconds (default 60), then read what the terminal shows and picture it.
  if (process.env.PROVE_TERM && (await page.locator('[data-terminal]').count())) {
    await page.locator('[data-terminal]').first().click();
    await page.waitForSelector('[data-term] .xterm', { timeout: 30000 });
    await sleep(3000);
    await page.locator('[data-term] .xterm').click();
    await page.keyboard.type(process.env.PROVE_TERM, { delay: 20 });
    await page.keyboard.press('Enter');
    await sleep(Number(process.env.PROVE_TERM_WAIT ?? 60) * 1000);
    const shown = ((await page.locator('[data-term] .xterm-rows').textContent()) ?? '').replace(/\s+/g, ' ').trim();
    console.log(`   the Terminal, after typing "${process.env.PROVE_TERM}", shows: ${shown.slice(-700)}`);
    await page.locator('[data-term]').screenshot({ path: join(shots, `real-terminal-${repos[0]!.replace(/[^A-Za-z0-9]+/g, '-')}.png`) });
    await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
  }
  // PROVE_EDIT="<file>|<text>": in the page's Files, every line of <file> that contains <text> is taken out and the
  // file saved, as a person would; the change goes into the repository's run record and is put back on its next try.
  if (process.env.PROVE_EDIT && (await page.locator('[data-edit-files]').count())) {
    const [want, text] = process.env.PROVE_EDIT.split('|') as [string, string];
    await page.locator('[data-edit-files]').first().click();
    await page.waitForSelector('[data-file-list]');
    const name = (await page.locator('[data-file-list] option').allTextContents()).find((n) => n === want);
    if (name) {
      await page.selectOption('[data-file-list]', name);
      await page.waitForFunction(() => (document.querySelector('[data-file-text]') as HTMLTextAreaElement).value.length > 0);
      const before = await page.inputValue('[data-file-text]');
      const after = before.split('\n').filter((l) => !l.includes(text)).join('\n');
      await setEditor(page, '[data-file-text]', after);
      await page.locator('[data-file-save]').click();
      await sleep(1500);
      console.log(`   in Files, ${before.split('\n').length - after.split('\n').length} line(s) of ${name} containing "${text}" were taken out and saved: ${((await page.textContent('[data-file-note]')) ?? '').trim().slice(0, 160)}`);
    } else console.log(`   Files has no ${want}`);
    await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
  }
  // Start it with a command of the person's own.
  // PROVE_START_LAST=1 gives it after the database and the commands (a program that needs its database set up first).
  const startWith = async (): Promise<void> => {
  if (process.env.PROVE_START && (await page.locator('[data-start-with]').count())) {
    await page.locator('[data-start-with]').first().click(); await page.waitForSelector('.modal input[name=command]');
    await page.fill('.modal input[name=command]', process.env.PROVE_START);
    await page.locator('.modal button.primary').click();
    let text = '';
    for (let i = 0; i < 120; i++) { await sleep(1000); text = ((await page.locator('tbody tr').first().textContent()) ?? '').replace(/\s+/g, ' '); if (!text.includes('Working')) break; }
    const href = await page.locator('a', { hasText: 'Open' }).first().getAttribute('href').catch(() => null);
    const res = href ? await context.request.get(href).catch(() => null) : null;
    console.log(`   "Start with a command" (${process.env.PROVE_START}): ${text.slice(0, 150)}; its page answers ${res ? `${res.status()}, title "${/<title>([^<]*)<\/title>/.exec(await res.text())?.[1] ?? ''}"` : 'nothing'}`);
    await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
  }
  };
  if (!process.env.PROVE_START_LAST) await startWith();
  // Write code and run it, in the page.
  if (process.env.PROVE_CODE) {
    const names = await page.locator('#code select option').allTextContents();
    console.log(`   "Write code and run it" offers: ${names.join(', ')}`);
    for (const lang of ['python', 'swift', 'cpp', ...(names.some((n) => n.includes('(in Docker)')) ? ['php', 'kotlin', 'haskell'] : [])]) {
      await page.selectOption('#code select', lang);
      await page.locator('#code button.primary').click();
      let out = '';
      for (let i = 0; i < 90; i++) { await sleep(1000); out = ((await page.textContent('[data-code-out]')) ?? '').trim(); if (out && out !== 'Running.') break; }
      console.log(`   ${lang} starter, run from the page: ${out.replace(/\s+/g, ' ').slice(0, 120)}`);
    }
    await page.selectOption('#code select', 'python');
    console.log(`   the code box is: ${await editorLook(page, '#code textarea')}`);
    await setEditor(page, '#code textarea', 'import os\nprint(sum(range(1, 101)))\ntry:\n    print(os.listdir(os.path.expanduser("~")))\nexcept Exception as e:\n    print("home folder:", type(e).__name__)');
    await page.locator('#code button.primary').click();
    let typed = '';
    for (let i = 0; i < 60; i++) { await sleep(1000); typed = ((await page.textContent('[data-code-out]')) ?? '').trim(); if (typed && typed !== 'Running.') break; }
    console.log(`   Python typed into the page (a sum, then an attempt to list the home folder): ${typed.replace(/\s+/g, ' ').slice(0, 160)}`);
    await page.screenshot({ path: join(shots, 'real-write-code.png'), fullPage: true });
  }
  // A database of its own.
  // PROVE_DB=sqlite | postgres | mysql: give the tried repository that kind of database through the page, and use it.
  if (process.env.PROVE_DB && (await page.locator('[data-db]').count())) {
    const kind = ['postgres', 'mysql'].includes(process.env.PROVE_DB) ? process.env.PROVE_DB : 'sqlite';
    await page.locator('[data-db]').first().click(); await page.waitForSelector('.modal select[name=kind]');
    await page.selectOption('.modal select[name=kind]', kind);
    await page.locator('.modal button.primary').click();
    await page.locator('.overlay').waitFor({ state: 'detached', timeout: 600000 });
    await page.waitForSelector(`[data-db][data-has="${kind}"]`);
    console.log(`   the Database button now reads: ${((await page.locator('[data-db]').first().textContent()) ?? '').trim()}`);
    if (kind !== 'sqlite') {
      await page.locator('[data-db]').first().click(); await page.waitForSelector('.modal [data-sql]');
      // A database kept for the program is left empty: only its version is asked (paperclip's migration refuses a database that already has tables).
      await page.fill('.modal [data-sql]', process.env.PROVE_DB_KEEP ? 'select version();' : "create table notes(t text); insert into notes values ('kept in its own database'); select t from notes; select version();");
      await page.locator('.modal [data-sql-run]').click();
      let answer = '';
      for (let i = 0; i < 60; i++) { await sleep(1000); answer = ((await page.textContent('.modal [data-sql-out]')) ?? '').trim(); if (answer && answer !== 'Asking.') break; }
      console.log(`   asked in the page, the database answered: ${answer.replace(/\s+/g, ' ').slice(0, 260)}`);
      await page.screenshot({ path: join(shots, `real-database-${kind}.png`) });
      await page.keyboard.press('Escape'); await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
    }
    await page.locator('[data-once]').first().click(); await page.waitForSelector('.modal input[name=command]');
    await page.fill('.modal input[name=command]', kind === 'sqlite'
      ? 'sqlite3 "$SQLITE_PATH" "create table notes(t); insert into notes values (\'kept in its own file\'); select t from notes;" && echo "DATABASE_URL=$DATABASE_URL" | sed "s|/.*/native/[a-z0-9]*|<its folder>|"'
      : `python3 -c "import os, socket; socket.create_connection(('127.0.0.1', int(os.environ['${kind === 'postgres' ? 'PGPORT' : 'MYSQL_PORT'}'])), 5); print('told:', os.environ['DATABASE_URL'].split(':')[0], '- database reached from inside the seal')"`);
    await page.locator('.modal button.primary').click();
    let out = '';
    for (let i = 0; i < 60; i++) { await sleep(1000); out = ((await page.textContent('[data-once-out]')) ?? '').trim(); if (out && out !== 'Running.') break; }
    console.log(`   a command run in it used the database: ${out.replace(/\s+/g, ' ').slice(0, 200)}`);
    await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
    // PROVE_DB_KEEP=1 leaves the database in place for the steps after it.
    if (kind !== 'sqlite' && !process.env.PROVE_DB_KEEP) {
      const { execFileSync } = await import('node:child_process');
      const left = (): string => execFileSync('docker', ['ps', '-aq', '--filter', 'label=coolimac=database'], { encoding: 'utf8' }).trim();
      console.log(`   database containers while it has one: ${left().split('\n').filter(Boolean).length}`);
      await page.locator('[data-db]').first().click(); await page.waitForSelector('.modal button.primary');
      await page.locator('.modal button.primary').click(); await page.locator('.overlay').waitFor({ state: 'detached', timeout: 60000 });
      console.log(`   after "Take it away": the button reads "${((await page.locator('[data-db]').first().textContent()) ?? '').trim()}", database containers left: ${left().split('\n').filter(Boolean).length}`);
    }
  }
  // One command, run once with limits.
  if (process.env.PROVE_COMMAND && (await page.locator('[data-once]').count())) {
    for (const command of process.env.PROVE_COMMAND.split(';;')) {
      await page.locator('[data-once]').first().click(); await page.waitForSelector('.modal input[name=command]');
      await page.fill('.modal input[name=command]', command);
      await page.locator('.modal button.primary').click();
      let out = '';
      for (let i = 0; i < 120; i++) { await sleep(1000); out = ((await page.textContent('[data-once-out]')) ?? '').trim(); if (out && out !== 'Running.') break; }
      console.log(`   "Run a command" with \`${command}\` printed: ${out.replace(/\s+/g, ' ').slice(0, 260)}`);
      await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
    }
  }
  // Sleeping and waking (the app is started with a short sleep time for this check).
  if (process.env.COOLIMAC_SLEEP_MINUTES && (await page.locator('a', { hasText: 'Open' }).count())) {
    let text = '';
    for (let i = 0; i < 90; i++) { await sleep(2000); await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]'); text = ((await page.locator('tbody tr').first().textContent()) ?? '').replace(/\s+/g, ' '); if (text.includes('Asleep')) break; }
    console.log(`   left alone: ${text.includes('Asleep') ? text.slice(text.indexOf('Asleep'), text.indexOf('Asleep') + 170) : 'it did not go to sleep'}`);
    if (await page.locator('[data-wake]').count()) {
      await page.locator('[data-wake]').first().click();
      for (let i = 0; i < 120; i++) { await sleep(1000); text = ((await page.locator('tbody tr').first().textContent()) ?? '').replace(/\s+/g, ' '); if (text.includes('Running') && (await page.locator('a', { hasText: 'Open' }).count())) break; }
      const href = await page.locator('a', { hasText: 'Open' }).first().getAttribute('href').catch(() => null);
      const answer = href ? await context.request.get(href).then((r) => r.status()).catch(() => 0) : 0;
      console.log(`   after Wake: ${text.includes('Running') ? 'Running' : text.slice(0, 160)}; its page answers ${answer}`);
    }
  }
  // "Run on the Mac instead" on a repository that ran in the browser tab, then Remove, and what is left on disk.
  const onMac = page.locator('[data-on-mac]').first();
  if (await onMac.count()) {
    await onMac.click();
    await sleep(3000);
    let text = '';
    for (let i = 0; i < 600; i++) { text = ((await page.locator('tbody tr').first().textContent()) ?? '').replace(/\s+/g, ' '); if (!text.includes('Working')) break; await sleep(1000); }
    console.log(`   "Run on the Mac instead": ${(await page.locator('tbody tr').count())} row(s); ${text.slice(0, 200)}`);
  }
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
  await page.keyboard.press('Escape').catch(() => undefined);
  await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
  const { readdirSync, existsSync } = await import('node:fs');
  const left = (): number => (existsSync(join(env.COOLIFY_DATA!, 'native')) ? readdirSync(join(env.COOLIFY_DATA!, 'native')).length : 0);
  const before = left();
  if (process.env.PROVE_START_LAST) await startWith();
  if (process.env.PROVE_DIRECT) {
    const shown = await page.locator('[data-remove]').evaluateAll((els) => els.map((e) => `${(e as HTMLElement).dataset.remove} in <${e.closest('tr') ? 'a table row' : e.parentElement?.className}>`));
    const held = await page.evaluate(async () => ((await (await fetch('/ui/trials')).json()) as Array<{ uuid: string; repo: string; state: string }>).map((t) => `${t.uuid} ${t.repo} ${t.state}`));
    console.log(`   the page's Remove buttons: ${shown.join('; ')}\n   the web app holds: ${held.join('; ')}`);
  }
  while (await page.locator('[data-remove]').count() > 0) { await page.locator('[data-remove]').first().click(); await page.locator('.modal button.primary').click(); await Promise.race([page.locator('.overlay').waitFor({ state: 'detached', timeout: 120000 }), page.waitForSelector('.toast', { timeout: 120000 }).then(async (t) => { console.log(`   after pressing Remove the page said: ${((await t.textContent()) ?? '').trim().slice(0, 300)}`); })]).catch(() => undefined); await page.locator('.overlay').waitFor({ state: 'detached', timeout: 15000 }); await sleep(3000); console.log(`   three seconds after Remove the page lists ${await page.locator('[data-remove]').count()} row(s), and the disk holds ${left()} folder(s)`); await page.locator('.overlay').waitFor({ state: 'detached', timeout: 1000 }).catch(async () => { console.log(`   Remove did not finish in two minutes; the page says: ${((await page.textContent('.overlay')) ?? '').replace(/\s+/g, ' ').slice(0, 200)} ${((await page.textContent('.toast').catch(() => '')) ?? '').slice(0, 200)}`); console.log(`   the web app printed: ${errors.split('\n').filter((l) => !/Warning|trace-warnings/.test(l)).join(' | ').slice(-700)}`); throw new Error('remove'); }); await sleep(800); }
  console.log(`   trial folders on disk: ${before} before pressing Remove on each, ${left()} after`);
  await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]');
  console.log(`   the Catalog still lists: ${(await page.locator('.card', { hasText: 'Every repository you have tried' }).locator('tbody tr').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim().slice(0, 230)).join(' || ')}`);
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
console.log(`\n${repos.length} real repositories: ${ran} ran, ${turnedAway} turned away with a reason, ${failed} failed`);
