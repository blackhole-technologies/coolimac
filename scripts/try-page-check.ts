// WebKit check of the home page with the Linux machine off: after signing in through the form, the first page is
// "Try a repo", the menu has no Docker-only screens, and a screenshot is saved.
//   COOLIFY_ROOT_EMAIL=… COOLIFY_ROOT_PASSWORD=… node scripts/try-page-check.ts http://127.0.0.1:<port>
import { webkit } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = (process.argv[2] ?? '').replace(/\/$/, '');
const email = process.env.COOLIFY_ROOT_EMAIL ?? '';
const password = process.env.COOLIFY_ROOT_PASSWORD ?? '';
if (!base || !email || !password) { console.error('usage: COOLIFY_ROOT_EMAIL=… COOLIFY_ROOT_PASSWORD=… node scripts/try-page-check.ts <base-url>'); process.exit(2); }
const out = new URL('../.state/shots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
let failures = 0;
const check = (c: unknown, what: string): void => { console.log(`${c ? 'PASS' : 'FAIL'} ${what}`); if (!c) failures++; };

const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(base + '/');
await page.waitForSelector('#auth');
check((await page.title()) === 'Coolimac' && (await page.textContent('#app'))!.includes('Sign in to Coolimac'), 'the sign-in page is titled Coolimac');
await page.fill('#auth input[name=email]', email);
await page.fill('#auth input[name=password]', password);
await page.click('#auth button');
await page.waitForSelector('#try input[name=url]');
const content = (await page.textContent('.content'))!;
check(content.includes('It runs directly on this Mac, sealed by macOS') && content.includes('Docker is used only for a Postgres or MySQL database'), 'the first page after signing in is Try a repo, and it says how repos run');
const menu = (await page.textContent('.sidebar'))!;
check(menu.includes('Coolimac') && menu.includes('Try a repo') && !menu.includes('Servers') && !menu.includes('Deployments') && !menu.includes('Projects'), `the menu leaves out the Docker-only screens (${menu.replace(/\s+/g, ' ').trim().slice(0, 90)})`);
await page.screenshot({ path: `${out}10-coolimac-try.png` });
check(errors.length === 0, `no page errors (${errors.join('; ')})`);
await browser.close();
process.exit(failures ? 1 : 0);
