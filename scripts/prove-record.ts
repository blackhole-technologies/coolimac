// The run record, with a real repository, through the web app's real page in WebKit:
//   node scripts/prove-record.ts <owner/repo> <an older commit of it>
// A fresh copy of the web app is taken through what the owner asked for on 28 November 2026:
//   1. run a repository once, write down how it went, delete its files, keep the record;
//   2. run it again: the same version is run the way the record says;
//   3. a file changed here to alter how it runs is kept in the record and put back on the next run;
//   4. when the repository has moved on from the version that worked, that version is run, and the newer one gets
//      a scan of its own that makes a new entry in the record.
// For 4, the record is first made for an older commit (run by its version), so that today's newest counts as "newer".
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, type Page } from 'playwright';

const [repo, older] = process.argv.slice(2);
if (!repo || !/^[0-9a-f]{40}$/.test(older ?? '')) { console.error('usage: node scripts/prove-record.ts <owner/repo> <an older commit, 40 characters>'); process.exit(2); }
const root = fileURLToPath(new URL('..', import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok: unknown, what: string): void => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failures++; };

const data = mkdtempSync(join(tmpdir(), 'coolimac record '));
const env = { ...process.env, COOLIFY_DATA: data } as NodeJS.ProcessEnv;
delete env.PORT; delete env.COOLIFY_ENGINE; delete env.COOLIMAC_GITHUB_API; delete env.COOLIMAC_GITHUB_DOWNLOADS;
const server: ChildProcess = spawn(process.execPath, [join(root, 'server.ts')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let base = ''; let log = '';
server.stdout!.on('data', (b: Buffer) => { log += b.toString(); const m = /listening on (http:\/\/\S+?)\/? /.exec(log); if (m && !base) base = m[1]!; });
for (let i = 0; i < 100 && !base; i++) await sleep(100);
if (!base) { console.error('the web app did not start'); process.exit(1); }

interface Version { version: string; worked: boolean; outcome: string; runs: number; page: { status: number; title: string | null } | null; edits: Array<{ path: string }>; plan: { why: string } | null; log: string }
const record = (): Version[] => { try { return (JSON.parse(readFileSync(join(data, 'records.json'), 'utf8')) as Array<{ repo: string; versions: Version[] }>).find((r) => r.repo === repo)?.versions ?? []; } catch { return []; } };
const folders = (): number => (existsSync(join(data, 'native')) ? readdirSync(join(data, 'native')).length : 0);
const browser = await webkit.launch();
const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page: Page = await context.newPage();
const home = async (): Promise<void> => { await page.goto(base + '/'); await page.waitForSelector('#try input[name=url]'); };
const row = () => page.locator('.card', { hasText: 'Tried repos' }).locator('tr', { hasText: repo }).first();
/** Waits until the first try in the list is no longer working, and gives its words. */
async function settled(seconds = 600): Promise<string> {
  await row().waitFor({ timeout: 30000 });
  let text = '';
  for (let i = 0; i < seconds; i++) { text = ((await row().textContent()) ?? '').replace(/\s+/g, ' '); if (!text.includes('Working')) return text; await sleep(1000); }
  return text;
}
const titleOf = async (): Promise<string> => { const href = await row().locator('a', { hasText: 'Open' }).first().getAttribute('href'); return /<title>([^<]*)<\/title>/i.exec(await (await context.request.get(href!)).text())?.[1] ?? ''; };
const removeAll = async (): Promise<void> => { await home(); while (await page.locator('[data-remove]').count()) { await page.locator('[data-remove]').first().click(); await page.locator('.modal button.primary').click(); await page.locator('.overlay').waitFor({ state: 'detached' }); await sleep(600); } };

try {
  await page.goto(base + '/');
  await page.waitForSelector('#auth input[name=name]');
  await page.fill('#auth input[name=name]', 'Owner'); await page.fill('#auth input[name=email]', 'owner@example.com'); await page.fill('#auth input[name=password]', 'a-proof-password');
  await page.click('#auth button');
  await page.waitForSelector('#try input[name=url]');

  // The record is first made for an older commit, run by its version, once.
  const started = await page.evaluate(async ([r, v]) => (await fetch('/ui/trials', { method: 'POST', headers: { 'content-type': 'application/json', 'x-coolify-ui': '1' }, body: JSON.stringify({ url: r, version: v, run_once: true }) })).status, [repo, older]);
  check(started === 201, `an older version (${older!.slice(0, 7)}) was asked to run once`);
  for (let i = 0; i < 600 && !(record().some((v) => v.version === older && v.runs > 0) && folders() === 0); i++) await sleep(1000);
  let rec = record();
  const first = rec.find((v) => v.version === older);
  check(first?.worked && first.runs === 1, `1. run once: the record has version ${older!.slice(0, 7)}: ${first ? `${first.worked ? 'worked' : 'did not work'}, ended "${first.outcome}", page ${first.page ? `${first.page.status} titled "${first.page.title}"` : 'not recorded'}, ${first.log.length} characters of its output kept` : 'nothing'}`);
  check(folders() === 0, `1. run once: its files were deleted afterwards (${folders()} trial folders on disk), and the record is kept (${rec.length} version)`);
  await home();
  check((await page.locator('.card', { hasText: 'Tried repos' }).locator('tr', { hasText: repo }).count()) === 0, '1. run once: it is no longer in the list of tries');

  // Tried again in the ordinary way: the repository has moved on, so the version that worked is run.
  await page.fill('#try input[name=url]', repo); await page.click('#try button');
  let text = await settled();
  check(text.includes('Running') && text.includes(`Run the way its record says this version (${older!.slice(0, 7)})`), `4. tried again: the recorded version is run: "${text.slice(text.indexOf('Run the way'), text.indexOf('Run the way') + 80)}"`);
  const newer = await row().locator('[data-fresh]').count();
  check(newer === 1, `4. the page says a newer version exists and offers: ${newer ? ((await row().locator('[data-fresh]').textContent()) ?? '').trim() : 'nothing'}`);
  const titleBefore = await titleOf();

  // A file is changed here to alter it; that goes into the record.
  await row().locator('[data-edit-files]').click();
  await page.waitForSelector('[data-file-list]');
  const html = (await page.locator('[data-file-list] option').allTextContents()).find((n) => /(^|\/)index\.html$/.test(n))!;
  await page.selectOption('[data-file-list]', html);
  await page.waitForFunction(() => (document.querySelector('[data-file-text]') as HTMLTextAreaElement).value.length > 0);
  const original = await page.inputValue('[data-file-text]');
  await page.evaluate(([sel, value]) => { const area = document.querySelector(sel!) as HTMLTextAreaElement; const ed = (area.nextElementSibling as unknown as { editor?: { setValue: (v: string) => void } } | null)?.editor; if (ed) ed.setValue(value!); else area.value = value!; }, ['[data-file-text]', original.replace(/<title>[^<]*<\/title>/, '<title>Altered for Coolimac</title>')]);
  await page.locator('[data-file-save]').click(); await sleep(1500);
  check(record().find((v) => v.version === older)?.edits.some((e) => e.path === html), `3. a file changed here (${html}) is written into the record of that version`);
  await removeAll();
  check(folders() === 0, '3. its files were removed again');
  await page.fill('#try input[name=url]', repo); await page.click('#try button');
  text = await settled();
  const titleAfter = await titleOf();
  check(text.includes('Running') && titleAfter === 'Altered for Coolimac', `3. run again from the record: the change was put back (its page title was "${titleBefore}", is now "${titleAfter}")`);

  // The newer version gets a scan of its own.
  await row().locator('[data-fresh]').click();
  await sleep(4000);
  for (let i = 0; i < 600; i++) { rec = record(); if (rec.some((v) => v.version !== older && v.runs > 0)) break; await sleep(1000); }
  const second = rec.find((v) => v.version !== older);
  check(second && second.version !== older, `4. "Scan the new version" made a second entry in the record: ${second ? `${second.version.slice(0, 7)}, ${second.worked ? 'worked' : 'did not work'}, ended "${second.outcome}", run from ${second.plan?.why.startsWith('Run the way') ? 'the record' : 'a new scan'}` : 'none'}`);
  check(second && second.edits.length === 0, '4. the change made to the older version was not carried into the newer one');
  await home();
  await page.locator('[data-record]').first().click();
  await page.waitForSelector('.modal');
  console.log(`   the Record shown in the page: ${((await page.textContent('.modal')) ?? '').replace(/\s+/g, ' ').slice(0, 420)}`);
  await page.screenshot({ path: join(root, 'docs', 'proof', 'real-run-record.png') });

  // 2. the same version again, with nothing newer in the way: ask for the newest one, which now has a record.
  await page.keyboard.press('Escape').catch(() => undefined);
  await removeAll();
  await page.fill('#try input[name=url]', repo); await page.click('#try button');
  text = await settled();
  check(second && text.includes(`Run the way its record says this version (${second.version.slice(0, 7)})`) && (await row().locator('[data-fresh]').count()) === 0, `2. tried again with the newest version on record: it is run the way the record says, and no newer version is offered`);
  check((record().find((v) => v.version === second?.version)?.runs ?? 0) >= 2, `2. the record counts its runs: ${record().map((v) => `${v.version.slice(0, 7)} run ${v.runs} time(s)`).join(', ')}`);
} catch (e) {
  failures++; console.log(`FAIL the check stopped: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
console.log(failures ? `\n${failures} step(s) failed` : '\nevery step passed');
process.exit(failures ? 1 : 0);
