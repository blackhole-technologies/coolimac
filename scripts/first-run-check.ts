// First run on a fresh instance, in WebKit (R-3, R-31, R-33): node scripts/first-run-check.ts <base-url>
// Registers the root user through the UI and checks the dashboard lists the localhost server.
import { webkit } from 'playwright';

const [base = ''] = process.argv.slice(2);
let failures = 0;
const check = (c: unknown, what: string) => { console.log(`${c ? 'PASS' : 'FAIL'} ${what}`); if (!c) failures++; };

const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(base);
await page.waitForSelector('#auth');
check(await page.textContent('.auth h2') === 'Create the root user', 'fresh instance asks for the root user (R-3)');
await page.fill('input[name=name]', 'Owner');
await page.fill('input[name=email]', 'first@example.com');
await page.fill('input[name=password]', 'a-long-password');
await page.click('#auth button');
await page.waitForSelector('.sidebar', { timeout: 15000 });
await page.waitForFunction(() => document.body.textContent?.includes('localhost'), null, { timeout: 15000 }).catch(() => undefined);
const text = (await page.textContent('main, #app, body')) ?? '';
check(text.includes('localhost'), 'dashboard lists the localhost server after registration (R-3, R-31)');
const team = await page.evaluate(async () => (await fetch('/ui/me')).json());
check(team.team?.id === 0 && team.role === 'owner', `root user owns the root team (team id ${team.team?.id}, role ${team.role}) (R-3, R-4)`);
await page.screenshot({ path: new URL('../.state/shots/00-first-run.png', import.meta.url).pathname });
check(errors.length === 0, `no page errors (${errors.join(' | ')})`);
await browser.close();
process.exit(failures ? 1 : 0);
