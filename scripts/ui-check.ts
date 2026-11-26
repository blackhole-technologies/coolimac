// WebKit walkthrough of the UI (R-29…R-32): node scripts/ui-check.ts <base-url> <email> <password>
import { webkit } from 'playwright';
import { mkdirSync } from 'node:fs';

const [base = '', email = '', password = ''] = process.argv.slice(2);
const out = new URL('../.state/shots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
let failures = 0;
const check = (c: unknown, what: string) => { console.log(`${c ? 'PASS' : 'FAIL'} ${what}`); if (!c) failures++; };

const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, colorScheme: 'dark' });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('401')) errors.push(m.text()); });

await page.goto(base);
await page.waitForSelector('#auth');
await page.fill('input[name=email]', email);
await page.fill('input[name=password]', password);
await page.click('#auth button');
await page.waitForSelector('.sidebar');
const nav = await page.$$eval('.sidebar .nav span:not(.tile)', (els) => els.map((e) => e.textContent));
check(nav[0] === 'Search' && nav[1] === 'Dashboard', `sidebar starts with Search, Dashboard (${nav.slice(0, 3).join(', ')}) (R-30)`);
const heads = await page.$$eval('.card .head h2', (els) => els.map((e) => e.textContent));
check(heads[0] === 'Active deployments' && heads[1] === 'Projects' && heads[2] === 'Servers', `dashboard order: ${heads.join(', ')} (R-31)`);
const sizes = await page.evaluate(() => ({ top: document.querySelector('.topbar')!.getBoundingClientRect().height, side: document.querySelector('.sidebar')!.getBoundingClientRect().width, row: document.querySelector('.nav')!.getBoundingClientRect().height, tile: document.querySelector('.tile')!.getBoundingClientRect().width, canvas: getComputedStyle(document.body).backgroundColor }));
check(sizes.top === 48 && sizes.side === 224 && sizes.row === 36 && sizes.tile === 30, `shell sizes top ${sizes.top} sidebar ${sizes.side} row ${sizes.row} tile ${sizes.tile} (R-30)`);
check(sizes.canvas === 'rgb(10, 10, 10)', `dark canvas ${sizes.canvas} (R-30)`);
await page.screenshot({ path: `${out}01-dashboard.png` });

for (const [path, name] of [['/projects', 'projects'], ['/servers', 'servers'], ['/security/private-key', 'keys'], ['/security/api-tokens', 'tokens'], ['/settings', 'settings'], ['/team', 'team'], ['/notifications', 'notifications'], ['/deployments', 'deployments'], ['/terminal', 'terminal']] as const) {
  await page.goto(base + path);
  await page.waitForSelector('.content .card, .content .empty');
  const title = await page.textContent('.topbar .title').catch(() => '');
  check(!(await page.$('text=This page does not exist')) && !(await page.textContent('.topbar')).includes('Error'), `${path} renders (${title})`);
  await page.screenshot({ path: `${out}02-${name}.png` });
}

// Try a repo (sealed-engine plan, step E)
await page.goto(`${base}/try`);
await page.waitForSelector('#try input[name=url]');
{
  const text = (await page.textContent('.content'))!;
  check(text.includes('Paste the address of a public GitHub repository') && text.includes('Tried repos'), 'the Try a repo page has the address box and the list (step E)');
  check(/Running|Failed|Cannot run here|Nothing is being tried/.test(text), 'each tried repo shows its state, or the list says it is empty (step E)');
  await page.screenshot({ path: `${out}02-try.png` });
}

// Server page and validation
await page.goto(`${base}/servers`);
await page.click('tr.link');
await page.waitForSelector('[data-validate]');
check((await page.textContent('.content'))!.includes('Docker Engine'), 'server page shows validation (R-31)');
{
  const text = (await page.textContent('.content'))!;
  check(text.includes('sealed machine') && text.includes('Ports on this Mac'), 'localhost server page says the engine is a sealed machine and lists the ports on this Mac (sealed-engine steps A, B)');
  check(/127\.0\.0\.1:80\s*open/.test(text), 'the proxy port shows as open at 127.0.0.1:80 (step B)');
  check(text.includes('Network seal') && text.includes('no route to the internet or your local network') && text.includes('listen on every address'), 'the server page shows the network seal and what this Mac exposes (step D)');
}
await page.screenshot({ path: `${out}03-server.png` });
await page.click('.sidebar a[href$="/metrics"]');
await page.waitForSelector('[data-metrics] svg.chart', { timeout: 75000 }).catch(() => undefined);
await page.waitForTimeout(800);
check(await page.$('[data-metrics] svg.chart') !== null, 'server metrics chart rendered (R-32)');
const chartH = await page.evaluate(() => document.querySelector('svg.chart')?.getBoundingClientRect().height);
check(chartH === 240, `chart height ${chartH}px (R-32)`);
await page.screenshot({ path: `${out}04-metrics.png` });

// Application pages
const apps = await page.evaluate(async () => (await fetch('/api/v1/applications', { headers: { 'x-coolify-ui': '1' } })).json());
const app = (apps as any[])[0];
if (app) {
  const base2 = `${base}/project/${app.project_uuid}/environment/${app.environment_uuid}/application/${app.uuid}`;
  await page.goto(base2);
  await page.waitForSelector('.split');
  check((await page.textContent('.sidebar'))!.includes('Back') && (await page.textContent('.sidebar'))!.includes('Environment variables'), 'resource page swaps the sidebar to its menu with Back (R-30)');
  const badgeText = await page.textContent('.topbar .badge');
  check(!!badgeText, `top bar status badge: ${badgeText} (R-30)`);
  await page.click('[data-caret]');
  const menu = await page.$$eval('.split .menu button', (els) => els.map((e) => [e.textContent, e.className]));
  check(menu.at(-1)![0] === 'Stop' && menu.at(-1)![1] === 'danger', `split menu ends with red Stop (${menu.map((m) => m[0]).join(', ')}) (R-30)`);
  await page.screenshot({ path: `${out}05-app.png` });
  for (const s of ['domains', 'environment-variables', 'persistent-storage', 'source', 'healthcheck', 'resource-limits', 'rollback', 'deployment', 'danger']) {
    await page.goto(`${base2}/${s}`);
    await page.waitForSelector('.content .card');
    check(!(await page.textContent('.topbar')).includes('Error'), `application ${s} renders`);
  }
  await page.screenshot({ path: `${out}06-deployments.png` });
  await page.goto(`${base2}/logs`);
  await page.waitForSelector('[data-log] div', { timeout: 15000 }).catch(() => undefined);
  const lines = await page.$$eval('[data-log] div', (els) => els.length);
  check(lines > 0, `logs view streams container lines (${lines}) (R-32)`);
  await page.screenshot({ path: `${out}07-logs.png` });
  // Deploy from the UI and watch the live log
  await page.goto(base2);
  await page.waitForSelector('.split');
  await page.click('[data-caret]');
  await page.click('.split .menu button[data-action="deploy"]');
  await page.waitForURL(/\/deployment\//, { timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-log] div').length > 3, null, { timeout: 60000 });
  const n1 = await page.$$eval('[data-log] div', (els) => els.length);
  await page.waitForFunction(() => /finished|failed/.test(document.querySelector('[data-dstatus]')?.textContent ?? ''), null, { timeout: 300000 });
  const n2 = await page.$$eval('[data-log] div', (els) => els.length);
  const status = await page.textContent('[data-dstatus]');
  check(n2 > n1 && /finished/.test(status ?? ''), `deployment log grew live ${n1} → ${n2} lines without reload; status ${status} (R-23, R-29)`);
  await page.screenshot({ path: `${out}08-deployment-live.png` });
  await page.goto(`${base2}/terminal`);
  await page.waitForSelector('.xterm', { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  await page.keyboard.type('echo term-$((40+2))\n');
  await page.waitForTimeout(1500);
  const termText = await page.textContent('.xterm-rows').catch(() => '');
  check((termText ?? '').includes('term-42'), 'terminal runs a command in the container (R-32)');
  await page.screenshot({ path: `${out}09-terminal.png` });
}

// New resource page
const projects = await page.evaluate(async () => (await fetch('/api/v1/projects', { headers: { 'x-coolify-ui': '1' } })).json());
const p = await page.evaluate(async (u) => (await fetch(`/api/v1/projects/${u}`, { headers: { 'x-coolify-ui': '1' } })).json(), (projects as any[])[0].uuid);
await page.goto(`${base}/project/${p.uuid}/environment/${p.environments[0].uuid}/new`);
await page.waitForSelector('[data-services]');
const sections = await page.$$eval('.card .head h2', (els) => els.map((e) => e.textContent));
check(sections.join(',') === 'Applications,Databases,Services', `new resource sections: ${sections.join(', ')} (R-31)`);
await page.screenshot({ path: `${out}10-new-resource.png` });
// A service whose last start failed shows the error on its page instead of failing silently (R-33).
const services = await page.evaluate(async () => (await fetch('/api/v1/services', { headers: { 'x-coolify-ui': '1' } })).json()) as any[];
const broken = services.find((s) => s.last_error);
if (broken) {
  await page.goto(`${base}/project/${broken.project_uuid}/environment/${broken.environment_uuid}/service/${broken.uuid}`);
  await page.waitForSelector('[data-service-error]', { timeout: 10000 }).catch(() => undefined);
  const txt = await page.textContent('[data-service-error]').catch(() => '');
  check((txt ?? '').length > 0, `failed service start shown on its page: "${(txt ?? '').split('\n').pop()?.slice(0, 80)}" (R-33)`);
  await page.screenshot({ path: `${out}12-service-error.png` });
}
// light theme
await page.goto(`${base}/project/${p.uuid}/environment/${p.environments[0].uuid}/new`);
await page.waitForSelector('[data-services]');
await page.click('[data-theme-toggle]');
await page.waitForTimeout(200);
check(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'light theme toggle (R-30)');
await page.screenshot({ path: `${out}11-light.png` });

check(errors.length === 0, `no page errors (${errors.slice(0, 3).join(' | ')})`);
await browser.close();
process.exit(failures ? 1 : 0);
