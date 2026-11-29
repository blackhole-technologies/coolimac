// Coolify for macOS UI: shell (R-30) and screens (R-31), logs/terminal/metrics (R-32), live updates (R-29).
import { act, ago, api, areaChart, badge, confirmModal, duration, esc, fields, formData, icon, modal, toast, ui, type Field } from './lib.ts';

import { claudeButton, goOnButton, namesButton, readingHtml, readingSettingsHtml } from './reading.ts';

declare const Terminal: any;
declare const FitAddon: any;

interface Me { machine: boolean; user: { id: number; name: string; email: string }; team: { id: number; name: string }; role: string; teams: Array<{ id: number; name: string; role: string; personal_team: boolean }>; instance_admin: boolean; version: string; settings: { is_api_enabled: boolean } }
let me: Me | null = null;
let cleanup: Array<() => void> = [];
let events: EventSource | null = null;
const listeners = new Set<(name: string, data: any) => void>();
const app = document.getElementById('app')!;

function go(path: string): void { history.pushState({}, '', path); void render(); }
window.addEventListener('popstate', () => void render());
document.addEventListener('click', (e) => {
  const a = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null;
  // A link that downloads a file is left to the browser; every other link inside the app changes the page in place.
  if (a && a.origin === location.origin && !a.target && !a.hasAttribute('download') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); go(a.pathname + a.search); }
});

function onEvent(fn: (name: string, data: any) => void): void { listeners.add(fn); cleanup.push(() => listeners.delete(fn)); }
function connectEvents(): void {
  if (events) return;
  events = new EventSource('/events');
  for (const name of ['ApplicationStatusChanged', 'ServiceStatusChanged', 'DatabaseStatusChanged', 'ProxyStatusChanged', 'ServerReachabilityChanged', 'DeploymentUpdated', 'DeploymentLog', 'BackupUpdated']) {
    events.addEventListener(name, (e) => { const data = JSON.parse((e as MessageEvent).data); for (const l of listeners) l(name, data); });
  }
}

// ---------- shell

interface MenuItem { label: string; href: string; icon: string; group?: string }
const MAIN: MenuItem[] = [
  { label: 'Search', href: '#search', icon: 'search' },
  { label: 'Dashboard', href: '/', icon: 'dashboard' },
  { label: 'Projects', href: '/projects', icon: 'projects', group: 'Resources' },
  { label: 'Try a repo', href: '/try', icon: 'deploy', group: 'Resources' },
  { label: 'Videos', href: '/videos', icon: 'deploy', group: 'Resources' },
  { label: 'Servers', href: '/servers', icon: 'servers', group: 'Resources' },
  { label: 'Deployments', href: '/deployments', icon: 'deploy', group: 'Resources' },
  { label: 'Terminal', href: '/terminal', icon: 'terminal', group: 'Resources' },
  { label: 'Security', href: '/security/private-key', icon: 'security', group: 'Configuration' },
  { label: 'Notifications', href: '/notifications', icon: 'bell', group: 'Configuration' },
  { label: 'Team', href: '/team', icon: 'team', group: 'Configuration' },
  { label: 'Settings', href: '/settings', icon: 'settings', group: 'Configuration' },
];

/** The screens that only work with the Linux machine (Docker): left out of the menu while it is off. */
// Servers, projects and deployments stay: putting something on a server of your own needs no Linux machine on this Mac.
const MACHINE_ONLY = new Set(['/']);

function sidebar(all: MenuItem[], back?: { label: string; href: string }): string {
  const items = all === MAIN && me && !me.machine ? all.filter((i) => !MACHINE_ONLY.has(i.href)) : all;
  let group = '';
  const path = location.pathname;
  const active = (href: string) => href === '/' ? path === '/' : (path === href || path.startsWith(href + '/'));
  const best = items.filter((i) => i.href !== '#search' && active(i.href)).sort((a, b) => b.href.length - a.href.length)[0];
  return `<aside class="sidebar"><div class="logo"><b>Coolimac</b><small>v${esc(me?.version)} · macOS</small></div>
    ${back ? `<a class="nav" href="${esc(back.href)}"><span class="tile">${icon('back')}</span><span>${esc(back.label)}</span></a>` : ''}
    ${items.map((i) => {
      const label = i.group && i.group !== group ? `<div class="navlabel">${esc(i.group)}</div>` : '';
      group = i.group ?? group;
      return `${label}<a class="nav ${best === i ? 'active' : ''}" href="${esc(i.href)}" ${i.href === '#search' ? 'data-search' : ''}><span class="tile">${icon(i.icon)}</span><span>${esc(i.label)}</span></a>`;
    }).join('')}
    <div style="flex:1"></div>
    <a class="nav" href="#theme" data-theme-toggle><span class="tile">${icon('settings')}</span><span>Theme</span></a>
    <div class="navlabel">${esc(me?.team.name)} · ${esc(me?.role)}</div>
  </aside>`;
}

function shell(opts: { title?: string; top?: string; content: string; menu?: MenuItem[]; back?: { label: string; href: string } }): void {
  app.innerHTML = `<div class="shell">${sidebar(opts.menu ?? MAIN, opts.back)}<div class="main"><div class="topbar"><button class="btn small menubtn" data-drawer>${icon('menu')}</button>${opts.title ? `<span class="title">${esc(opts.title)}</span>` : ''}${opts.top ?? ''}<span class="spacer"></span></div><div class="content">${opts.content}</div></div></div>`;
  app.querySelector('[data-search]')?.addEventListener('click', (e) => { e.preventDefault(); palette(); });
  app.querySelector('[data-theme-toggle]')?.addEventListener('click', (e) => { e.preventDefault(); const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; localStorage.setItem('theme', t); });
  app.querySelector('[data-drawer]')?.addEventListener('click', () => app.querySelector('.shell')!.classList.toggle('drawer'));
}

function $(sel: string): HTMLElement { return app.querySelector(sel) as HTMLElement; }
function bindForm(sel: string, fn: (data: Record<string, unknown>, form: HTMLFormElement) => Promise<unknown>, ok = 'Saved.'): void {
  const f = app.querySelector(sel) as HTMLFormElement | null;
  f?.addEventListener('submit', async (e) => { e.preventDefault(); if (await act(() => fn(formData(f), f), ok)) void render(); });
}
function card(title: string, body: string, actions = ''): string {
  return `<div class="card"><div class="head"><h2>${esc(title)}</h2>${actions}</div><div class="well">${body}</div></div>`;
}
function table(head: string[], rows: string[], empty = 'Nothing here yet.'): string {
  if (!rows.length) return `<div class="empty">${esc(empty)}</div>`;
  return `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

// Command palette (Search first in the sidebar; Cmd+K)
async function palette(): Promise<void> {
  const [projects, resources, servers] = await Promise.all([api('GET', '/projects'), api('GET', '/resources'), api('GET', '/servers')]);
  const envs = new Map<number, string>();
  const items: Array<{ label: string; kind: string; href: string }> = [
    ...MAIN.filter((m) => m.href !== '#search').map((m) => ({ label: m.label, kind: 'page', href: m.href })),
    ...projects.map((p: any) => ({ label: p.name, kind: 'project', href: `/project/${p.uuid}` })),
    ...servers.map((s: any) => ({ label: s.name, kind: 'server', href: `/server/${s.uuid}` })),
    ...resources.map((r: any) => ({ label: r.name, kind: r.type, href: `/resource/${r.type.startsWith('standalone') ? 'database' : r.type}/${r.uuid}` })),
  ];
  void envs;
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="palette"><input placeholder="Search projects, resources, servers and pages"><div class="list" style="max-height:50vh;overflow:auto;margin-top:6px"></div></div>`;
  document.body.appendChild(ov);
  const input = ov.querySelector('input')!; const list = ov.querySelector('.list')!;
  let sel = 0; let shown = items;
  const draw = () => { shown = items.filter((i) => i.label.toLowerCase().includes(input.value.toLowerCase())).slice(0, 30); list.innerHTML = shown.map((i, n) => `<div class="item ${n === sel ? 'sel' : ''}" data-n="${n}"><span>${esc(i.label)}</span><span class="pill">${esc(i.kind)}</span></div>`).join(''); };
  const pick = (n: number) => { const it = shown[n]; ov.remove(); if (it) go(it.href); };
  input.addEventListener('input', () => { sel = 0; draw(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, shown.length - 1); draw(); } else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); } else if (e.key === 'Enter') pick(sel); else if (e.key === 'Escape') ov.remove(); });
  list.addEventListener('click', (e) => { const el = (e.target as HTMLElement).closest('[data-n]') as HTMLElement | null; if (el) pick(Number(el.dataset.n)); });
  ov.addEventListener('click', (e) => { if (e.target === ov) ov.remove(); });
  draw(); input.focus();
}
document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'k' && me) { e.preventDefault(); void palette(); } });

// ---------- auth

async function authPage(register: boolean): Promise<void> {
  app.innerHTML = `<div class="auth"><div class="card"><div class="head"><h2>${register ? 'Create the root user' : 'Sign in to Coolimac'}</h2></div><form class="well stack" id="auth">
    ${register ? '<p class="dim" style="margin:0">The first user owns this instance and its root team.</p>' : ''}
    ${fields([...(register ? [{ name: 'name', label: 'Name', value: '' } as Field] : []), { name: 'email', label: 'Email', type: 'email' }, { name: 'password', label: 'Password', type: 'password' }])}
    <button class="btn primary" style="width:100%;justify-content:center">${register ? 'Register' : 'Sign in'}</button></form></div></div>`;
  const f = $('#auth') as HTMLFormElement;
  f.addEventListener('submit', async (e) => { e.preventDefault(); if (await act(() => ui('POST', register ? '/register' : '/login', formData(f)))) { me = null; go('/'); } });
}

// ---------- pages

async function dashboard(): Promise<void> {
  const [deployments, projects, servers] = await Promise.all([api('GET', '/deployments'), api('GET', '/projects'), api('GET', '/servers')]);
  const apps = await api('GET', '/applications');
  const appByUuid = new Map(apps.map((a: any) => [a.uuid, a]));
  shell({ content: `
    ${card('Active deployments', table(['Application', 'Server', 'Status', 'Started'], deployments.map((d: any) => `<tr class="link" data-href="${esc(appLink(appByUuid.get(d.application_uuid)))}/deployment/${esc(d.deployment_uuid)}"><td>${esc(d.application_name)}</td><td>${esc(d.server_name)}</td><td>${badge(d.status)}</td><td class="dim">${ago(d.created_at)}</td></tr>`), 'No deployments are running.'))}
    ${card('Projects', table(['Name', 'Description'], projects.map((p: any) => `<tr class="link" data-href="/project/${esc(p.uuid)}"><td>${esc(p.name)}</td><td class="dim">${esc(p.description ?? '')}</td></tr>`), 'No projects yet. Create one to start deploying.'), '<a class="btn small" href="/projects">View all</a>')}
    ${card('Servers', table(['Name', 'Address', 'Status', 'Proxy'], servers.map((s: any) => `<tr class="link" data-href="/server/${esc(s.uuid)}"><td>${esc(s.name)} ${s.is_localhost ? '<span class="pill">this Mac</span>' : ''}</td><td class="dim mono">${esc(s.is_localhost ? s.docker_host ?? 'local engine' : `${s.user}@${s.ip}:${s.port}`)}</td><td>${badge(s.is_reachable && s.is_usable ? 'running:healthy' : s.is_reachable ? 'degraded' : 'exited')}</td><td>${badge(s.proxy.status)}</td></tr>`)), '<a class="btn small" href="/servers">View all</a>')}` });
  rowLinks();
  onEvent((n) => { if (n === 'DeploymentUpdated' || n.endsWith('StatusChanged')) debounceRender(); });
}

function rowLinks(): void { app.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', () => go((tr as HTMLElement).dataset.href!))); }
let renderTimer: ReturnType<typeof setTimeout> | null = null;
function debounceRender(): void { if (renderTimer) clearTimeout(renderTimer); renderTimer = setTimeout(() => void render(true), 600); }

function appLink(a: any): string { return a ? `/project/${a.project_uuid}/environment/${a.environment_uuid}/application/${a.uuid}` : '/'; }

async function projectsPage(): Promise<void> {
  const projects = await api('GET', '/projects');
  shell({ title: 'Projects', top: '<button class="btn primary small" data-new>+ Add</button>', content: card('Projects', table(['Name', 'Description'], projects.map((p: any) => `<tr class="link" data-href="/project/${esc(p.uuid)}"><td>${esc(p.name)}</td><td class="dim">${esc(p.description ?? '')}</td></tr>`), 'No projects yet.')) });
  rowLinks();
  $('[data-new]').addEventListener('click', () => modal('New project', fields([{ name: 'name', label: 'Name', full: true }, { name: 'description', label: 'Description', full: true }]), async (f) => {
    let uuid = '';
    const ok = await act(async () => { uuid = (await api('POST', '/projects', formData(f))).uuid; }, 'Project created.');
    if (ok) go(`/project/${uuid}`);
    return ok;
  }, 'Continue'));
}

// Try a repo (sealed-engine plan, step E): paste a GitHub address, see it run in the engine machine, remove it when done.
// ---------- the editor (Monaco, as in compiler): colouring and the usual editing keys, in place of a plain text box

let monacoLoading: Promise<any> | null = null;
function loadMonaco(): Promise<any> {
  monacoLoading ??= new Promise((done, fail) => {
    const script = document.createElement('script');
    script.src = '/assets/monaco/vs/loader.js';
    script.onload = () => { const w = window as any; w.require.config({ paths: { vs: '/assets/monaco/vs' } }); w.require(['vs/editor/editor.main'], () => done(w.monaco), fail); };
    script.onerror = () => fail(new Error('The editor could not be loaded.'));
    document.head.appendChild(script);
  });
  return monacoLoading;
}
const EDITOR_LANGUAGE: Record<string, string> = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', go: 'go', rs: 'rust', swift: 'swift', c: 'c', h: 'c', cpp: 'cpp', rb: 'ruby', pl: 'perl', php: 'php', sh: 'shell', java: 'java', lua: 'lua', html: 'html', css: 'css', scss: 'scss', json: 'json', md: 'markdown', yml: 'yaml', yaml: 'yaml', toml: 'ini', xml: 'xml', vue: 'html', svelte: 'html', sql: 'sql', bash: 'shell', cplusplus: 'cpp', deno: 'typescript', bun: 'typescript', python: 'python', javascript: 'javascript', typescript: 'typescript', rust: 'rust', ruby: 'ruby', perl: 'perl' };
/**
 * Puts the editor where a text box is. The text box stays underneath, kept in step, so everything that reads its
 * value goes on working; if the editor cannot be loaded the text box is simply left as it is.
 */
async function richEditor(area: HTMLTextAreaElement, kind: string, height = 380): Promise<{ set: (text: string, kind: string) => void }> {
  const plain = { set: (text: string) => { area.value = text; } };
  try {
    const monaco = await loadMonaco();
    const holder = document.createElement('div');
    holder.style.cssText = `height:${height}px;border:1px solid var(--border, #8884);border-radius:6px;overflow:hidden`;
    holder.dataset.editor = area.name || area.dataset.fileText !== undefined ? (area.name || 'file') : 'file';
    area.style.display = 'none';
    area.after(holder);
    const editor = monaco.editor.create(holder, { value: area.value, language: EDITOR_LANGUAGE[kind] ?? 'plaintext', automaticLayout: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, theme: matchMedia('(prefers-color-scheme: dark)').matches || document.documentElement.dataset.theme === 'dark' ? 'vs-dark' : 'vs' });
    editor.onDidChangeModelContent(() => { area.value = editor.getValue(); });
    (holder as any).editor = editor;
    cleanup.push(() => editor.dispose());
    return { set: (text: string, next: string) => { monaco.editor.setModelLanguage(editor.getModel(), EDITOR_LANGUAGE[next] ?? 'plaintext'); editor.setValue(text); area.value = text; } };
  } catch { return plain; }
}

/** The videos page: a few picked for today, and every video of every repository tried, with a player. */
async function videosPage(): Promise<void> {
  const v: { picks: any[]; all: any[]; other_systems: boolean; ask_claude: boolean } = await ui('GET', '/videos');
  const FROM: Record<string, string> = { readme: 'named in its README', search: 'found by search', channel: 'from its own channel' };
  const tile = (x: any): string => `<button type="button" data-play="${esc(x.id)}" data-short="${x.short ? '1' : ''}" style="display:flex;flex-direction:column;gap:6px;text-align:left;background:none;border:0;color:inherit;cursor:pointer;padding:0;width:200px"><img src="https://i.ytimg.com/vi/${esc(x.id)}/mqdefault.jpg" alt="" width="200" height="112" style="border-radius:6px"><span style="display:block">${esc(x.title)}</span><span class="dim">${esc(x.repo)}${x.short ? ' · Short' : ''}${x.from ? ` · ${esc(FROM[x.from] ?? x.from)}` : ''}</span></button>`;
  const grid = (list: any[], none: string): string => (list.length ? `<div style="display:flex;flex-wrap:wrap;gap:18px">${list.map(tile).join('')}</div>` : `<p class="dim" style="margin:0">${none}</p>`);
  const repos = [...new Set(v.all.map((x) => x.repo))];
  shell({ title: 'Videos', content:
    '<div data-player style="max-width:860px;margin:0 auto 16px"></div>'
    + card('Settings', `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-other-systems ${v.other_systems ? 'checked' : ''}> Also show videos made for other systems (Windows, Linux, Android). They are left out unless this is on, because Coolimac is for the Mac.</label><label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" data-ask-claude ${v.ask_claude ? 'checked' : ''}> Ask Claude which found videos are really about each repository, when it is tried. This uses the Claude account on this Mac each time, so it is off unless you switch it on.</label>`)
    + card("Today's picks", '<p class="dim" style="margin:0 0 12px">Chosen once a day from the videos of the repositories you have tried: up to ten videos and eight Shorts, at most three from one repository, and nothing picked in the last thirty days while there is something else.</p>' + grid(v.picks, 'Nothing to pick from yet. Try a repository first; its videos are found while it is set up.'))
    + repos.map((r) => card(r, grid(v.all.filter((x) => x.repo === r), ''))).join('') });
  $('[data-ask-claude]').addEventListener('change', (e) => void act(() => ui('POST', '/videos/settings', { ask_claude: (e.target as HTMLInputElement).checked })));
  $('[data-other-systems]').addEventListener('change', (e) => void act(() => ui('POST', '/videos/settings', { other_systems: (e.target as HTMLInputElement).checked })).then(() => render()));
  for (const p of app.querySelectorAll<HTMLElement>('[data-play]')) p.addEventListener('click', () => {
    $('[data-player]').innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${esc(p.dataset.play!)}?autoplay=1" title="Video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen style="${p.dataset.short ? 'height:520px;aspect-ratio:9/16;display:block;margin:0 auto' : 'width:100%;aspect-ratio:16/9'};border:0;border-radius:8px"></iframe>`;
    $('[data-player]').scrollIntoView();
  });
}

/**
 * Put it online. Coolimac is the server: the repository is kept running on this Mac (started when Coolimac starts,
 * started again if it stops, never put to sleep) and answers at an address of its own through Coolimac's port.
 */
async function putOnline(t: { uuid?: string; repo: string; branch: string; directory: string; stack: string | null }): Promise<void> {
  const port = location.port ? `:${location.port}` : '';
  const name = String(t.repo).split('/')[1]!.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  modal(`Put ${t.repo} online`, `<p class="full" style="margin:0 0 10px">Coolimac is the server. It will be kept running on this Mac: started when Coolimac starts, started again if it stops, never put to sleep. It answers at an address of its own.</p>`
    + fields([{ name: 'address', label: 'Its address', value: `${name}.localhost`, full: true }])
    + `<p class="full dim" style="margin:10px 0 0">On this Mac it is reached at http://&lt;its address&gt;${port}/. For other devices or the internet to reach it, Coolimac has to be started listening beyond this Mac, and the address has to point at this Mac; neither is done for you.</p>`,
  async (f) => {
    const address = String(formData(f).address ?? '');
    const ok = await act(() => (t.uuid ? ui('POST', `/trials/${t.uuid}/online`, { address }) : ui('POST', '/trials', { url: `https://github.com/${t.repo}/tree/${t.branch}${t.directory === '/' ? '' : t.directory}`, online: true })), 'It is online on this Mac.');
    if (ok) void render();
    return ok;
  }, 'Put it online');
}

/** The other way: the repository becomes an application on a separate server of the person's own (Servers), built and kept up there. */
async function putOnServer(t: { repo: string; branch: string; directory: string; stack: string | null }): Promise<void> {
  const [servers, projects] = await Promise.all([api('GET', '/servers'), api('GET', '/projects')]);
  const remote = (servers as any[]).filter((s) => !s.is_localhost);
  if (!remote.length) return modal('Put it online', '<p style="margin:0">Putting it online needs a server of your own: a Linux machine on the internet that this Mac can reach by SSH. Nothing on this Mac is used to run it. Add one under Servers, then come back.</p>', async () => { go('/servers'); return true; }, 'Go to Servers');
  let project = (projects as any[])[0];
  if (!project) project = await api('POST', '/projects', { name: 'Online' });
  const env = (await api('GET', `/projects/${project.uuid}`)).environments?.[0];
  modal(`Put ${t.repo} online`, fields([
    { name: 'name', label: 'Name', value: String(t.repo).split('/')[1] },
    { name: 'server_uuid', label: 'Server', type: 'select', options: remote.map((s) => [s.uuid, s.name]), value: remote[0].uuid, full: true },
    { name: 'build_pack', label: 'How it is built there', type: 'select', options: [['railpack', 'Worked out from its files (Railpack)'], ['static', 'Its files as they are (a plain page)'], ['dockerfile', 'Its own Dockerfile']], value: t.stack === 'page' ? 'static' : 'railpack' },
    { name: 'ports_exposes', label: 'The port it listens on', value: t.stack === 'page' ? '80' : '3000' },
    { name: 'domains', label: 'Web address', placeholder: 'https://app.example.com', full: true },
  ]), async (f) => {
    let uuid = '';
    const ok = await act(async () => { uuid = (await api('POST', '/applications/public', { ...formData(f), git_repository: `https://github.com/${t.repo}`, git_branch: t.branch, base_directory: t.directory, project_uuid: project.uuid, environment_uuid: env?.uuid })).uuid; }, 'Created. Press Deploy on its page to build and start it on the server.');
    if (ok) go(`/project/${project.uuid}/environment/${env?.uuid}/application/${uuid}`);
    return ok;
  }, 'Create');
}

async function tryPage(): Promise<void> {
  const [trials, catalog, langs, records]: [any[], any[], any[], any[]] = await Promise.all([ui('GET', '/trials'), ui('GET', '/catalog'), ui('GET', '/code/languages'), ui('GET', '/records')]);
  const reader = await ui('GET', '/reader');
  const recordFor = (repo: string, directory: string): any => records.find((r) => r.repo === repo && r.directory === directory);
  const STATE: Record<string, string> = { building: 'Working', running: 'Running', ready: 'Ready: type to it in its terminal', exited: 'Ran and stopped', failed: 'Failed', cannot: 'Cannot run here', asleep: 'Asleep', held: 'Stopped for you to decide' };
  const rows = trials.map((t) => `<tr><td><div><a href="https://github.com/${esc(t.repo)}" target="_blank" rel="noreferrer">${esc(t.repo)}</a>${t.directory !== '/' ? ` <span class="dim mono">${esc(t.directory)}</span>` : ''}</div><div class="dim">${esc(t.why ?? '')}${t.licence ? ` Licence: ${esc(t.licence)}.` : ' No licence was found.'}</div></td>
    <td><div>${esc(STATE[t.state] ?? t.state)}</div>${t.note ? `<div class="dim" style="max-width:420px;white-space:normal">${esc(t.note)}</div>` : ''}${readingHtml(t)}</td>
    <td>${goOnButton(t)} ${claudeButton(t)} ${namesButton(t)} ${(t.urls as string[]).map((u) => `<a class="btn small primary" href="${esc(u)}" target="_blank" rel="noreferrer">Open</a>`).join(' ')} ${t.output ? `<a class="btn small" href="/ui/trials/${esc(t.uuid)}/output" target="_blank" rel="noreferrer">Output</a>` : ''} ${(t.state === 'asleep' || (t.state === 'exited' && (t.kind === 'server' || t.kind === 'tab'))) ? `<button class="btn small primary" data-wake="${esc(t.uuid)}">Wake</button>` : ''} ${t.videos?.length ? `<button class="btn small" data-videos="${esc(t.uuid)}">Videos (${t.videos.length})</button>` : ''} ${t.terminal && t.state !== 'running' ? `<button class="btn small" data-start-with="${esc(t.uuid)}" data-hint="${esc(t.hint ?? '')}">Start with a command</button>` : ''} ${t.terminal ? `<button class="btn small" data-db="${esc(t.uuid)}" data-has="${esc(t.database ?? '')}">${t.database ? `Database: ${({ sqlite: 'SQLite', postgres: 'Postgres', mysql: 'MySQL' } as Record<string, string>)[t.database] ?? t.database}` : 'Database'}</button>` : ''} ${t.terminal ? `<button class="btn small" data-once="${esc(t.uuid)}" data-hint="${esc(t.hint ?? '')}">Run a command</button>` : ''} ${t.terminal ? `<button class="btn small" data-terminal="${esc(t.uuid)}" data-name="${esc(t.repo)}">Terminal</button>` : ''} ${t.newer ? `<button class="btn small" data-fresh="${esc(`https://github.com/${t.repo}/tree/${t.branch}${t.directory === '/' ? '' : t.directory}`)}" title="The repository has changed since the version that is recorded as working. This runs the newest version from a new scan and makes a record for it.">Scan the new version (${esc(String(t.newer).slice(0, 7))})</button>` : ''} ${t.kind === 'tab' && t.state !== 'building' ? `<button class="btn small" data-on-mac="${esc(`https://github.com/${t.repo}/tree/${t.branch}${t.directory === '/' ? '' : t.directory}`)}" data-old="${esc(t.uuid)}">Run on the Mac instead</button>` : ''} ${t.files && t.state !== 'building' ? `<button class="btn small" data-edit-files="${esc(t.uuid)}" data-name="${esc(t.repo)}" data-tab="${t.kind === 'tab' ? '1' : ''}">Files</button>` : ''} ${t.files ? `<a class="btn small" href="/ui/trials/${esc(t.uuid)}/download" download>Keep a copy</a>` : ''} ${t.online ? `<a class="btn small primary" href="http://${esc(t.address)}${location.port ? `:${location.port}` : ''}/" target="_blank" rel="noreferrer">Online: ${esc(t.address)}</a> <button class="btn small" data-offline="${esc(t.uuid)}">Take offline</button>` : (t.kind === 'server' || t.kind === 'tab') && t.state !== 'building' && t.state !== 'cannot' && t.state !== 'held' ? `<button class="btn small" data-online="${esc(t.uuid)}">Put it online</button>` : ''} <button class="btn small danger" data-remove="${esc(t.uuid)}">Remove</button></td></tr>`);
  shell({ title: 'Try a repo', content:
    card('Try a repo', `<form id="try" class="stack"><p class="dim" style="margin:0">Paste the address of a public GitHub repository. It runs directly on this Mac, sealed by macOS so it cannot reach your files. Docker is used only for a Postgres or MySQL database you give it, and for languages this Mac has no tool for. Respecting its licence is up to you.</p><div class="row" style="gap:8px"><input name="url" placeholder="https://github.com/owner/name" style="flex:1" autocomplete="off" required><button class="btn primary">Try it</button></div><label class="dim" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="run_once"> Run it once: write down how it went in its record, then delete its files. The record is kept and is used the next time.</label></form>`)
    + card('Reading the code before it runs', readingSettingsHtml(reader))
    + card('Tried repos', table(['Repository', 'State', ''], rows, 'Nothing is being tried.'))
    + card('Catalog', '<p class="dim" style="margin:0 0 10px">Every repository you have tried, with what it turned out to be and how its last try ended. Removing a try does not take it out of here.</p>' + table(['Repository', 'What it is', 'Last try', ''], catalog.map((c) => `<tr><td><div><a href="https://github.com/${esc(c.repo)}" target="_blank" rel="noreferrer">${esc(c.repo)}</a>${c.directory !== '/' ? ` <span class="dim mono">${esc(c.directory)}</span>` : ''}</div><div class="dim" style="max-width:360px;white-space:normal">${esc(c.description ?? '')}</div></td>
      <td><div class="dim" style="max-width:360px;white-space:normal">${esc(c.why ?? 'Not worked out')}${c.licence ? ` Licence: ${esc(c.licence)}.` : ''}</div></td>
      <td><div>${esc(STATE[c.last_state] ?? c.last_state)}</div><div class="dim">${ago(c.tried_at)}, tried ${c.times} time${c.times === 1 ? '' : 's'}</div></td>
      <td><button class="btn small primary" data-again="${esc(`https://github.com/${c.repo}/tree/${c.branch}${c.directory === '/' ? '' : c.directory}`)}">Try again</button> ${recordFor(c.repo, c.directory) ? `<button class="btn small" data-record="${esc(c.key)}">Record (${recordFor(c.repo, c.directory).versions.length})</button>` : ''} ${c.videos?.length ? `<button class="btn small" data-cat-videos="${esc(c.key)}">Videos (${c.videos.length})</button>` : ''} <button class="btn small" data-forget="${esc(c.key)}">Forget</button></td></tr>`), 'Nothing has been tried yet.'))
    + card('Write code and run it', `<form id="code" class="stack"><p class="dim" style="margin:0">Write a piece of code and run it once. It runs on this Mac inside the same seal, with a time and memory limit, in a folder that is removed afterwards. The languages are the ones this Mac has.</p><div class="row" style="gap:8px"><select name="language" style="width:180px">${langs.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}</select><button class="btn primary">Run</button></div><textarea name="code" class="mono" rows="10" spellcheck="false" style="width:100%">${esc(langs[0]?.sample ?? '')}</textarea><pre class="mono" data-code-out style="max-height:320px;overflow:auto;white-space:pre-wrap;margin:0"></pre></form>`)
    + '<div data-session></div>' });
  const codeForm = $('#code') as HTMLFormElement;
  const codeArea = codeForm.querySelector('textarea')!;
  // Changing the language swaps in its starter, unless the code has been changed from the last starter.
  const codeEditor = await richEditor(codeArea, langs[0]?.id ?? 'txt', 260);
  codeForm.querySelector('select')!.addEventListener('change', (e) => { const next = langs.find((l) => l.id === (e.target as HTMLSelectElement).value); if (next) codeEditor.set(langs.some((l) => l.sample === codeArea.value) ? next.sample : codeArea.value, next.id === 'cpp' ? 'cpp' : next.id); });
  codeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const out = codeForm.querySelector<HTMLElement>('[data-code-out]')!;
    out.textContent = 'Running.';
    void act(async () => { const r = await ui('POST', '/code/run', formData(codeForm)); out.textContent = `${r.output}${r.stopped ? `\n${r.stopped}` : r.code ? `\n[exit code ${r.code}]` : ''}` || '(it printed nothing)'; });
  });
  for (const b of app.querySelectorAll<HTMLElement>('[data-terminal]')) b.addEventListener('click', () => {
    for (const c of cleanup.splice(0)) c();
    $('[data-session]').innerHTML = `<div class="card"><div class="head"><h2>Terminal</h2><span class="dim">${esc(b.dataset.name ?? '')}, sealed: it cannot reach your files</span></div><div class="term" data-term></div></div>`;
    void openTerminal('', null, b.dataset.terminal);
  });
  const f = $('#try') as HTMLFormElement;
  f.addEventListener('submit', (e) => { e.preventDefault(); void act(() => ui('POST', '/trials', formData(f))).then(() => render()); });
  for (const b of app.querySelectorAll<HTMLElement>('[data-online]')) b.addEventListener('click', () => void putOnline(trials.find((x) => x.uuid === b.dataset.online)));
  for (const b of app.querySelectorAll<HTMLElement>('[data-offline]')) b.addEventListener('click', () => void act(() => ui('POST', `/trials/${b.dataset.offline}/offline`, {})).then(() => render()));
  // The Mac app hands a repository over with `?online=owner/name`: go straight to putting it online.
  const asked = new URLSearchParams(location.search);
  if (asked.get('online')) {
    const t = { repo: asked.get('online')!, branch: asked.get('branch') ?? 'main', directory: asked.get('dir') ?? '/', stack: asked.get('stack') };
    history.replaceState(null, '', location.pathname);
    void putOnline(t);
  }
  // One command, run once inside the seal with a time and memory limit, and what it printed.
  for (const b of app.querySelectorAll<HTMLElement>('[data-once]')) b.addEventListener('click', () => modal('Run a command', fields([{ name: 'command', label: 'Command (it runs once, inside the seal, in the repository\'s folder)', value: b.dataset.hint ?? '', full: true }]) + '<pre class="full mono" data-once-out style="max-height:320px;overflow:auto;white-space:pre-wrap;margin:0"></pre>', async (f) => {
    const out = f.querySelector<HTMLElement>('[data-once-out]')!;
    out.textContent = 'Running.';
    await act(async () => { const r = await ui('POST', `/trials/${b.dataset.once}/run`, formData(f)); out.textContent = `${r.output}${r.stopped ? `\n${r.stopped}` : r.code ? `\n[exit code ${r.code}]` : ''}` || '(it printed nothing)'; });
    return false;
  }, 'Run'));
  // The repository's files, to read and change here.
  for (const b of app.querySelectorAll<HTMLElement>('[data-edit-files]')) b.addEventListener('click', async () => {
    const uuid = b.dataset.editFiles!;
    const files: string[] = await ui('GET', `/trials/${uuid}/files`);
    for (const c of cleanup.splice(0)) c();
    $('[data-session]').innerHTML = `<div class="card"><div class="head"><h2>Files</h2><span class="dim">${esc(b.dataset.name ?? '')}: ${files.length} text files. ${b.dataset.tab ? 'It runs in the browser tab, so a change shows when its page is reloaded.' : 'A running program has to be stopped and woken (or tried again) to pick up a change.'}</span></div><div class="row" style="gap:12px;align-items:stretch"><select data-file-list size="18" class="mono" style="width:320px;flex:none;height:460px">${files.map((f) => `<option>${esc(f)}</option>`).join('')}</select><div class="stack" style="flex:1"><textarea data-file-text class="mono" rows="18" spellcheck="false" style="width:100%" placeholder="Choose a file."></textarea><div class="row" style="gap:8px"><button class="btn primary" data-file-save disabled>Save</button><span class="dim" data-file-note></span></div></div></div></div>`;
    const list = $('[data-file-list]') as HTMLSelectElement; const area = $('[data-file-text]') as HTMLTextAreaElement; const save = $('[data-file-save]') as HTMLButtonElement; const note = $('[data-file-note]');
    const fileEditor = await richEditor(area, 'txt', 420);
    list.addEventListener('change', () => void act(async () => { const f = await ui('POST', `/trials/${uuid}/file/read`, { path: list.value }); fileEditor.set(f.content, list.value.split('.').pop() ?? ''); save.disabled = false; note.textContent = f.path; }));
    save.addEventListener('click', () => void act(async () => { const r = await ui('POST', `/trials/${uuid}/file/write`, { path: list.value, content: area.value }); note.textContent = `Saved ${r.path} (${r.bytes} bytes).`; }));
    $('[data-session]').scrollIntoView();
  });
  // Start it with a command of the person's own, as a page: for a program that needs an argument or a settings file.
  for (const b of app.querySelectorAll<HTMLElement>('[data-start-with]')) b.addEventListener('click', () => modal('Start with a command', fields([{ name: 'command', label: 'The command that starts it (it is given $PORT and $HOST, and runs inside the seal)', value: (b.dataset.hint ?? '').replace(/ --help$/, ''), full: true }]), async (f) => { const ok = await act(() => ui('POST', `/trials/${b.dataset.startWith}/wake`, formData(f))); if (ok) void render(); return ok; }, 'Start'));
  // A database of its own: SQLite (a file in its folder), or Postgres or MySQL (each in Docker beside it).
  for (const b of app.querySelectorAll<HTMLElement>('[data-db]')) b.addEventListener('click', () => {
    const has = b.dataset.has ?? '';
    const NAME: Record<string, string> = { sqlite: 'SQLite', postgres: 'Postgres', mysql: 'MySQL' };
    if (!has) {
      modal('Database', `<p class="full" style="margin:0 0 10px">Give this repository a database of its own. Its program is told where it is through DATABASE_URL (and the usual names for that kind) from its next start; a running program is started again. If the repository has a db/seed.sql, it is run into the database once. It is deleted with the repository.</p>`
        + fields([{ name: 'kind', label: 'Kind', type: 'select', value: 'sqlite', full: true, options: [['sqlite', 'SQLite: a file in its folder; needs nothing'], ['postgres', 'Postgres: runs in Docker on this Mac'], ['mysql', 'MySQL: runs in Docker on this Mac']] }])
        + `<p class="full dim" style="margin:10px 0 0">Postgres and MySQL need Docker to be running. The first time, Docker downloads the database itself, which can take a few minutes.</p>`,
      async (f) => { const ok = await act(() => ui('POST', `/trials/${b.dataset.db}/database`, { kind: formData(f).kind }), 'It has a database now.'); if (ok) void render(); return ok; }, 'Give it a database');
      return;
    }
    modal(`Database: ${NAME[has] ?? has}`, `<p class="full" style="margin:0 0 10px">${has === 'sqlite'
      ? 'This repository has a SQLite database of its own: a file in its folder. You can look into it with "Run a command": <span class="mono">sqlite3 -header -column "$SQLITE_PATH" ".tables"</span>.'
      : `This repository has a ${NAME[has]} database of its own, running in Docker on this Mac. It has one database and one user, both called <span class="mono">pen</span>. Ask it something here:`}</p>`
      + (has === 'sqlite' ? '' : `<textarea class="full mono" data-sql rows="3" spellcheck="false" style="width:100%">${has === 'postgres' ? 'select version();' : 'select version();'}</textarea><div class="full"><button type="button" class="btn small" data-sql-run>Ask</button></div><pre class="full mono" data-sql-out style="max-height:220px;overflow:auto;white-space:pre-wrap;margin:0"></pre>`)
      + `<p class="full dim" style="margin:10px 0 0">Taking it away deletes it and what is in it.</p>`,
    async () => { const ok = await act(() => ui('POST', `/trials/${b.dataset.db}/database`, { kind: 'none' }), 'The database was taken away.'); if (ok) void render(); return ok; }, 'Take it away');
    document.querySelector<HTMLElement>('.modal [data-sql-run]')?.addEventListener('click', () => void act(async () => {
      const out = document.querySelector<HTMLElement>('.modal [data-sql-out]')!;
      out.textContent = 'Asking.';
      const r = await ui('POST', `/trials/${b.dataset.db}/database/query`, { sql: (document.querySelector('.modal [data-sql]') as HTMLTextAreaElement).value });
      out.textContent = r.output || '(nothing came back)';
    }));
  });
  // The newest version, from a new scan, whatever the record says.
  for (const b of app.querySelectorAll<HTMLElement>('[data-fresh]')) b.addEventListener('click', () => void act(() => ui('POST', '/trials', { url: b.dataset.fresh, fresh: true })).then(() => render()));
  // The run record of a repository: every version that was run, how, what was changed, and how it ended.
  for (const b of app.querySelectorAll<HTMLElement>('[data-record]')) b.addEventListener('click', () => {
    const c = catalog.find((x) => x.key === b.dataset.record);
    const r = recordFor(c.repo, c.directory);
    const one = (v: any): string => `<div class="full" style="border-top:1px solid var(--border, #8884);padding-top:10px;margin-top:10px">
      <div><strong class="mono">${esc(String(v.version).slice(0, 7))}</strong> · ${v.worked ? 'worked' : 'did not work'} · ${esc(STATE[v.outcome] ?? v.outcome)} · ${ago(v.at)} · run ${v.runs} time${v.runs === 1 ? '' : 's'}${v.seconds != null ? ` · ${v.seconds}s` : ''}</div>
      ${v.plan ? `<div class="dim">${esc(v.plan.why)}</div>${v.plan.install ? `<div class="mono dim" style="white-space:pre-wrap">set up: ${esc(v.plan.install)}</div>` : ''}${(v.start_with ?? v.plan.start) ? `<div class="mono dim" style="white-space:pre-wrap">started: ${esc(v.start_with ?? v.plan.start)}</div>` : ''}` : ''}
      ${v.start_with || v.database || v.edits.length ? `<div>Changed to make it run: ${[v.start_with ? 'a start command of your own' : '', v.database ? `a ${({ sqlite: 'SQLite', postgres: 'Postgres', mysql: 'MySQL' } as Record<string, string>)[v.database_kind ?? 'sqlite']} database` : '', v.edits.length ? `${v.edits.length} file${v.edits.length === 1 ? '' : 's'} (${v.edits.map((e: any) => esc(e.path)).join(', ')})` : ''].filter(Boolean).join('; ')}</div>` : ''}
      ${v.page ? `<div>Its page answered ${v.page.status}${v.page.title ? `, titled "${esc(v.page.title)}"` : ''}.</div>` : ''}
      ${v.note ? `<div class="dim" style="white-space:normal">${esc(v.note)}</div>` : ''}
      ${v.log ? `<details><summary class="dim">The end of what it printed</summary><pre class="mono" style="max-height:180px;overflow:auto;white-space:pre-wrap;margin:6px 0 0">${esc(String(v.log).slice(-2500))}</pre></details>` : ''}
      <div style="margin-top:8px"><button type="button" class="btn small" data-run-version="${esc(v.version)}">Run this version</button></div></div>`;
    modal(`Record of ${c.repo}`, `<p class="full dim" style="margin:0">What is known about running this repository, kept when its files are deleted. A version that worked is run the same way again; a newer version gets a scan of its own.</p>` + [...r.versions].sort((a: any, b: any) => String(b.at).localeCompare(String(a.at))).map(one).join(''), async () => true, 'Close');
    for (const v of document.querySelectorAll<HTMLElement>('.modal [data-run-version]')) v.addEventListener('click', () => void act(() => ui('POST', '/trials', { url: `https://github.com/${c.repo}/tree/${c.branch}${c.directory === '/' ? '' : c.directory}`, version: v.dataset.runVersion })).then(() => { document.querySelector('.overlay')?.remove(); void render(); }));
  });
  // Wake a sleeping run: its program is started again from the files already there.
  for (const b of app.querySelectorAll<HTMLElement>('[data-claude]')) b.addEventListener('click', () => confirmModal('Let it use your Claude', 'It asked for an AI key of its own. Instead, it can send its AI requests to your Claude, through a door made only for it. It still runs inside the seal. Each request uses some of your Claude allowance, and one run may make only a limited number. Start it again this way?', 'Let it use your Claude', async () => { await ui('POST', `/trials/${b.dataset.claude}/claude`, { on: true }); void render(); }));
  for (const b of app.querySelectorAll<HTMLElement>('[data-allow-names]')) b.addEventListener('click', () => confirmModal('Allow these names', `It tried to reach ${b.dataset.names ?? ''}, which its setup does not name, and was refused. If you allow them, it is run again with them let through, and they stay allowed for this repository. It still runs inside the seal.`, 'Allow and run again', () => act(() => ui('POST', `/trials/${b.dataset.allowNames}/allow-names`, {})).then(() => render())));
  for (const b of app.querySelectorAll<HTMLElement>('[data-go-on]')) b.addEventListener('click', () => confirmModal('Run it anyway', 'The reading of its code said to stop, for the reasons on its row. If you go on it still runs inside the seal, which keeps it from your files; what it can still do is use the internet and this Mac\'s processor. Run it?', 'Run it anyway', async () => { await ui('POST', `/trials/${b.dataset.goOn}/go-on`, {}); void render(); }));
  app.querySelector<HTMLInputElement>('[data-reader-ai]')?.addEventListener('change', (e) => void act(() => ui('POST', '/reader', { ai: (e.target as HTMLInputElement).checked })).then(() => render()));
  app.querySelector<HTMLInputElement>('[data-reader-hold]')?.addEventListener('change', (e) => void act(() => ui('POST', '/reader', { hold: (e.target as HTMLInputElement).checked })).then(() => render()));
  for (const b of app.querySelectorAll<HTMLElement>('[data-wake]')) b.addEventListener('click', () => void act(() => ui('POST', `/trials/${b.dataset.wake}/wake`, {})).then(() => render()));
  // Videos the repository's own README points to, each checked with YouTube before it is listed.
  const FROM: Record<string, string> = { readme: 'named in its README', search: 'found by search', channel: 'from its own channel' };
  const showVideos = (name: string, videos: Array<{ id: string; title: string; author: string; short?: boolean; from?: string }>, entry?: any): void => {
    modal(`Videos for ${name}`, `<p class="full dim" style="margin:0 0 10px">Videos this repository's README points to, videos YouTube's search finds that are about it, and the newest from its own channel. Each was checked with YouTube and can be played. Press one to play it here. A note you write under a video is kept with the repository in the Catalog.</p><div class="full" data-player></div>` + videos.map((v) => `<div class="full" style="margin-bottom:12px"><button type="button" data-play="${esc(v.id)}" data-short="${v.short ? '1' : ''}" style="display:flex;gap:12px;align-items:center;text-align:left;background:none;border:0;color:inherit;cursor:pointer;padding:0;width:100%"><img src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg" alt="" width="160" height="90" style="border-radius:6px;flex:none"><span><span style="display:block">${esc(v.title)}</span><span class="dim">${esc(v.author)}${v.short ? ' · Short' : ''}${v.from ? ` · ${esc(FROM[v.from] ?? v.from)}` : ''}</span></span></button>${entry ? `<input data-note="${esc(v.id)}" placeholder="Your note on this video" value="${esc(entry.notes?.[v.id] ?? '')}" style="width:100%;margin-top:6px">` : ''}</div>`).join(''), async () => true, 'Close');
    // The player: YouTube's own, shown in the page (GitTube's player does the same). A Short plays upright.
    for (const p of document.querySelectorAll<HTMLElement>('.modal [data-play]')) p.addEventListener('click', () => {
      document.querySelector<HTMLElement>('.modal [data-player]')!.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${esc(p.dataset.play!)}?autoplay=1" title="Video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen style="${p.dataset.short ? 'height:480px;aspect-ratio:9/16;display:block;margin:0 auto 12px' : 'width:100%;aspect-ratio:16/9;margin-bottom:12px'};border:0;border-radius:8px"></iframe>`;
    });
    for (const n of document.querySelectorAll<HTMLInputElement>('.modal [data-note]')) n.addEventListener('change', () => void act(async () => { await ui('POST', `/catalog/${entry.key}/note`, { id: n.dataset.note, text: n.value }); entry.notes = { ...(entry.notes ?? {}), [n.dataset.note!]: n.value }; }));
  };
  const entryOf = (t: any): any => catalog.find((c) => c.repo === t.repo && c.directory === t.directory);
  for (const b of app.querySelectorAll<HTMLElement>('[data-videos]')) b.addEventListener('click', () => { const t = trials.find((x) => x.uuid === b.dataset.videos); showVideos(t.repo, t.videos, entryOf(t)); });
  for (const b of app.querySelectorAll<HTMLElement>('[data-cat-videos]')) b.addEventListener('click', () => { const c = catalog.find((x) => x.key === b.dataset.catVideos); showVideos(c.repo, c.videos, c); });
  for (const b of app.querySelectorAll<HTMLElement>('[data-again]')) b.addEventListener('click', () => void act(() => ui('POST', '/trials', { url: b.dataset.again })).then(() => render()));
  for (const b of app.querySelectorAll<HTMLElement>('[data-forget]')) b.addEventListener('click', () => void act(() => ui('DELETE', `/catalog/${b.dataset.forget}`)).then(() => render()));
  // The same repository again, installed and started on the Mac inside the seal; the browser-tab try is removed.
  for (const b of app.querySelectorAll<HTMLElement>('[data-on-mac]')) b.addEventListener('click', () => void act(async () => { await ui('POST', '/trials', { url: b.dataset.onMac, on_mac: true }); await ui('DELETE', `/trials/${b.dataset.old}`); }).then(() => render()));
  for (const b of app.querySelectorAll<HTMLElement>('[data-remove]')) b.addEventListener('click', () => confirmModal('Remove', 'Stop it and remove its files from this Mac?', 'Remove', async () => { await ui('DELETE', `/trials/${b.dataset.remove}`); void render(); }));
  // The page keeps itself fresh while something is being worked on, and for a short while after anything last
  // changed: what was tried and where a program connected are written onto a row a little after it starts running.
  if (trials.some((t) => t.state === 'building' || Date.now() - Date.parse(t.updated_at ?? '') < 45000)) { const timer = setTimeout(() => { if ((location.pathname === '/try' || location.pathname === '/') && !document.querySelector('[data-term]') && !document.querySelector('[data-file-list]') && !(document.activeElement instanceof HTMLInputElement && document.activeElement.value) && !(document.activeElement instanceof HTMLTextAreaElement) && !(document.activeElement instanceof HTMLSelectElement)) void render(true); }, 4000); cleanup.push(() => clearTimeout(timer)); }
}

async function projectPage(uuid: string): Promise<void> {
  const p = await api('GET', `/projects/${uuid}`);
  shell({ title: p.name, top: '<button class="btn small" data-env>+ Add environment</button><button class="btn small" data-edit>Edit</button><button class="btn small danger" data-del>Delete</button>', content: card('Environments', table(['Name', 'Description'], p.environments.map((e: any) => `<tr class="link" data-href="/project/${esc(uuid)}/environment/${esc(e.uuid)}"><td>${esc(e.name)}</td><td class="dim">${esc(e.description ?? '')}</td></tr>`))) });
  rowLinks();
  $('[data-env]').addEventListener('click', () => modal('New environment', fields([{ name: 'name', label: 'Name', full: true }]), async (f) => { const ok = await act(() => api('POST', `/projects/${uuid}/environments`, formData(f)), 'Environment created.'); if (ok) void render(); return ok; }));
  $('[data-edit]').addEventListener('click', () => modal('Edit project', fields([{ name: 'name', label: 'Name', value: p.name, full: true }, { name: 'description', label: 'Description', value: p.description, full: true }]), async (f) => { const ok = await act(() => api('PATCH', `/projects/${uuid}`, formData(f)), 'Saved.'); if (ok) void render(); return ok; }));
  $('[data-del]').addEventListener('click', () => confirmModal('Delete project', `Delete ${p.name} and its environments? Projects with resources cannot be deleted.`, 'Delete', async () => { await api('DELETE', `/projects/${uuid}`); go('/projects'); }));
}

async function environmentPage(projectUuid: string, envUuid: string): Promise<void> {
  const env = await api('GET', `/projects/${projectUuid}/${envUuid}`);
  const project = await api('GET', `/projects/${projectUuid}`);
  const base = `/project/${projectUuid}/environment/${envUuid}`;
  const rows = [
    ...env.applications.map((a: any) => `<tr class="link" data-href="${base}/application/${a.uuid}"><td><span class="row" style="gap:8px">${icon('app').replace('<svg', '<svg width="16" height="16" style="stroke:currentColor;fill:none;stroke-width:1.7"')}${esc(a.name)}</span></td><td class="dim">Application · ${esc(a.build_pack)}</td><td class="dim mono">${esc(a.fqdn ?? '')}</td><td>${badge(a.status)}</td></tr>`),
    ...env.databases.map((d: any) => `<tr class="link" data-href="${base}/database/${d.uuid}"><td>${esc(d.name)}</td><td class="dim">Database · ${esc(d.engine)}</td><td></td><td>${badge(d.status)}</td></tr>`),
    ...env.services.map((s: any) => `<tr class="link" data-href="${base}/service/${s.uuid}"><td>${esc(s.name)}</td><td class="dim">Service · ${esc(s.service_type ?? 'compose')}</td><td class="dim mono">${esc(s.applications.map((x: any) => x.fqdn).filter(Boolean).join(', '))}</td><td>${badge(s.status)}</td></tr>`),
  ];
  shell({ title: `${project.name} / ${env.name}`, top: `<a class="btn primary small" href="${base}/new">+ New resource</a>`, back: { label: project.name, href: `/project/${projectUuid}` }, content: card('Resources', table(['Name', 'Type', 'Domains', 'Status'], rows, 'No resources in this environment yet.')) });
  rowLinks();
  onEvent((n) => { if (n.endsWith('StatusChanged')) debounceRender(); });
}

async function newResourcePage(projectUuid: string, envUuid: string): Promise<void> {
  const [servers, templates] = await Promise.all([api('GET', '/servers'), ui('GET', '/templates')]);
  const base = `/project/${projectUuid}/environment/${envUuid}`;
  const serverOpts: Array<[string, string]> = servers.map((s: any) => [s.uuid, `${s.name}${s.is_reachable && s.is_usable ? '' : ' (not validated)'}`]);
  const tile = (key: string, title: string, text: string, ic: string) => `<button class="well" style="text-align:left;cursor:pointer;color:inherit;font:inherit" data-kind="${esc(key)}"><div class="row" style="gap:8px"><span class="tile">${icon(ic)}</span><b>${esc(title)}</b></div><div class="dim" style="margin-top:6px">${esc(text)}</div></button>`;
  const engines = ['postgresql', 'mysql', 'mariadb', 'mongodb', 'redis', 'keydb', 'dragonfly', 'clickhouse', 'sqlite'];
  shell({ title: 'New resource', back: { label: 'Back', href: base }, content: `
    ${card('Applications', `<div class="grid">${tile('public', 'Public repository', 'Deploy any public Git repository.', 'git')}${tile('private-deploy-key', 'Private repository (deploy key)', 'Deploy a private repository with an SSH deploy key.', 'key')}${tile('dockerfile', 'Dockerfile', 'Deploy a Dockerfile without a repository.', 'app')}${tile('dockerimage', 'Docker image', 'Deploy an existing image from a registry.', 'deploy')}${tile('dockercompose', 'Docker Compose', 'Deploy a Compose file from a repository or pasted text.', 'service')}</div>`)}
    ${card('Databases', `<div class="grid">${engines.map((e) => tile(`db:${e}`, e === 'postgresql' ? 'PostgreSQL' : e === 'mongodb' ? 'MongoDB' : e === 'mysql' ? 'MySQL' : e === 'mariadb' ? 'MariaDB' : e === 'keydb' ? 'KeyDB' : e === 'clickhouse' ? 'ClickHouse' : e[0]!.toUpperCase() + e.slice(1), `Standalone ${e} database.`, 'db')).join('')}</div>`)}
    ${card('Services', `<input placeholder="Filter services" data-filter style="margin-bottom:10px"><div class="grid" data-services>${templates.map((t: any) => `<div data-tags="${esc([t.id, t.category, ...t.tags].join(' '))}">${tile(`svc:${t.id}`, t.id, t.slogan ?? '', 'service')}</div>`).join('')}</div>`)}` });
  $('[data-filter]').addEventListener('input', (e) => { const v = (e.target as HTMLInputElement).value.toLowerCase(); app.querySelectorAll('[data-tags]').forEach((el) => { (el as HTMLElement).style.display = (el as HTMLElement).dataset.tags!.includes(v) ? '' : 'none'; }); });
  const common: Field[] = [{ name: 'server_uuid', label: 'Server', type: 'select', options: serverOpts, value: servers[0]?.uuid, full: true }];
  const place = (d: Record<string, unknown>): Record<string, unknown> => ({ ...d, project_uuid: projectUuid, environment_uuid: envUuid });
  app.querySelectorAll('[data-kind]').forEach((el) => el.addEventListener('click', async () => {
    const kind = (el as HTMLElement).dataset.kind!;
    if (kind.startsWith('db:')) {
      const engine = kind.slice(3);
      return modal(`New ${engine} database`, fields([{ name: 'name', label: 'Name', value: `${engine}-database` }, ...common, { name: 'instant_deploy', label: 'Start after creation', type: 'checkbox', value: true }]), async (f) => {
        let uuid = ''; const ok = await act(async () => { uuid = (await api('POST', `/databases/${engine}`, place(formData(f)))).uuid; }, 'Database created.'); if (ok) go(`${base}/database/${uuid}`); return ok;
      }, 'Create');
    }
    if (kind.startsWith('svc:')) {
      const type = kind.slice(4);
      return modal(`New ${type} service`, fields([{ name: 'name', label: 'Name', value: type }, ...common, { name: 'instant_deploy', label: 'Start after creation', type: 'checkbox', value: true }]), async (f) => {
        let uuid = ''; const ok = await act(async () => { uuid = (await api('POST', '/services', { ...place(formData(f)), type })).uuid; }, 'Service created.'); if (ok) go(`${base}/service/${uuid}`); return ok;
      }, 'Create');
    }
    let spec: Field[] = [];
    let endpoint = `/applications/${kind}`;
    if (kind === 'public' || kind === 'private-deploy-key') {
      const keys = kind === 'private-deploy-key' ? await api('GET', '/security/keys') : [];
      spec = [{ name: 'git_repository', label: 'Repository URL', placeholder: 'https://github.com/owner/repo', full: true }, { name: 'git_branch', label: 'Branch', value: 'main' }, { name: 'build_pack', label: 'Build pack', type: 'select', options: [['dockerfile', 'Dockerfile'], ['static', 'Static'], ['dockercompose', 'Docker Compose'], ['railpack', 'Railpack']], value: 'dockerfile' }, { name: 'ports_exposes', label: 'Ports exposes', value: '3000' }, { name: 'base_directory', label: 'Base directory', value: '/' }, { name: 'publish_directory', label: 'Publish directory (static)', value: '' },
        ...(kind === 'private-deploy-key' ? [{ name: 'private_key_uuid', label: 'Deploy key', type: 'select', options: keys.map((k: any) => [k.uuid, k.name]), full: true } as Field] : [])];
    } else if (kind === 'dockerfile') spec = [{ name: 'dockerfile', label: 'Dockerfile', type: 'textarea', value: 'FROM nginx:alpine\n', full: true }, { name: 'ports_exposes', label: 'Ports exposes', value: '80' }];
    else if (kind === 'dockerimage') spec = [{ name: 'docker_registry_image_name', label: 'Image', placeholder: 'nginx', full: true }, { name: 'docker_registry_image_tag', label: 'Tag', value: 'latest' }, { name: 'ports_exposes', label: 'Ports exposes', value: '80' }];
    else if (kind === 'dockercompose') { endpoint = '/applications/dockercompose'; spec = [{ name: 'git_repository', label: 'Repository URL (optional)', full: true }, { name: 'git_branch', label: 'Branch', value: 'main' }, { name: 'docker_compose_location', label: 'Compose file location', value: '/docker-compose.yaml' }, { name: 'docker_compose_raw', label: 'Or paste a Compose file', type: 'textarea', full: true }, { name: 'ports_exposes', label: 'Ports exposes', value: '80' }]; }
    modal('New application', fields([{ name: 'name', label: 'Name' }, ...spec, { name: 'domains', label: 'Domains', placeholder: 'https://app.example.com', full: true }, ...common]), async (f) => {
      const d = place(formData(f));
      if (kind === 'dockercompose' && !d.git_repository) { d.source_type = 'public'; }
      let uuid = ''; const ok = await act(async () => { uuid = (await api('POST', endpoint, d)).uuid; }, 'Application created.'); if (ok) go(`${base}/application/${uuid}`); return ok;
    }, 'Continue');
  }));
}

// ---------- resource pages

const APP_MENU = [['configuration', 'Configuration', 'settings', 'General'], ['domains', 'Domains', 'globe', 'General'], ['environment-variables', 'Environment variables', 'vars', 'General'], ['persistent-storage', 'Persistent storage', 'disk', 'General'], ['source', 'Source', 'git', 'General'], ['healthcheck', 'Health check', 'heart', 'Advanced'], ['resource-limits', 'Resource limits', 'cpu', 'Advanced'], ['rollback', 'Rollback', 'undo', 'Advanced'], ['deployment', 'Deployments', 'deploy', 'Observe'], ['logs', 'Logs', 'logs', 'Observe'], ['metrics', 'Metrics', 'chart', 'Observe'], ['terminal', 'Terminal', 'terminal', 'Observe'], ['danger', 'Danger zone', 'danger', 'Advanced']] as const;
const DB_MENU = [['configuration', 'Configuration', 'settings', 'General'], ['environment-variables', 'Environment variables', 'vars', 'General'], ['persistent-storage', 'Persistent storage', 'disk', 'General'], ['backups', 'Backups', 'backup', 'General'], ['logs', 'Logs', 'logs', 'Observe'], ['metrics', 'Metrics', 'chart', 'Observe'], ['terminal', 'Terminal', 'terminal', 'Observe'], ['danger', 'Danger zone', 'danger', 'Advanced']] as const;
const SVC_MENU = [['configuration', 'Configuration', 'settings', 'General'], ['domains', 'Domains', 'globe', 'General'], ['environment-variables', 'Environment variables', 'vars', 'General'], ['storages', 'Storages', 'disk', 'General'], ['logs', 'Logs', 'logs', 'Observe'], ['metrics', 'Metrics', 'chart', 'Observe'], ['terminal', 'Terminal', 'terminal', 'Observe'], ['danger', 'Danger zone', 'danger', 'Advanced']] as const;

function resourceMenu(base: string, menu: ReadonlyArray<readonly [string, string, string, string]>): MenuItem[] {
  return menu.map(([k, l, i, g]) => ({ label: l, href: `${base}/${k}`, icon: i, group: g }));
}

function splitButton(primary: [string, string], items: Array<[string, string, boolean?]>): string {
  return `<div class="split"><button class="btn primary small" data-action="${esc(primary[0])}">${esc(primary[1])}</button><button class="btn primary small caret" data-caret>▾</button><div class="menu" hidden>${items.map(([a, l, danger]) => `<button data-action="${esc(a)}" class="${danger ? 'danger' : ''}">${esc(l)}</button>`).join('')}</div></div>`;
}
function bindActions(handlers: Record<string, () => Promise<unknown>>): void {
  const caret = app.querySelector('[data-caret]'); const menu = app.querySelector('.split .menu') as HTMLElement | null;
  caret?.addEventListener('click', (e) => { e.stopPropagation(); if (menu) menu.hidden = !menu.hidden; });
  document.addEventListener('click', () => { if (menu) menu.hidden = true; }, { once: true });
  app.querySelectorAll('[data-action]').forEach((b) => b.addEventListener('click', () => { const h = handlers[(b as HTMLElement).dataset.action!]; if (h) void act(h); }));
}

async function envVarsCard(path: string): Promise<string> {
  const vars = await api('GET', `${path}/envs`);
  const rows = vars.map((v: any) => `<tr><td class="mono">${esc(v.key)}</td><td class="mono dim">${v.is_shown_once ? '<span class="pill">locked</span>' : v.value === null ? '<span class="faint">hidden</span>' : esc(v.value)}</td><td class="dim">${[v.is_buildtime ? 'build' : '', v.is_runtime ? 'runtime' : '', v.is_literal ? 'literal' : '', v.is_preview ? 'preview' : ''].filter(Boolean).join(', ')}</td><td><button class="btn small" data-edit-env="${esc(v.key)}" data-preview="${v.is_preview ? 1 : 0}">Edit</button> <button class="btn small danger" data-del-env="${esc(v.uuid)}">Delete</button></td></tr>`);
  setTimeout(() => {
    app.querySelector('[data-add-env]')?.addEventListener('click', () => envModal(path, null));
    app.querySelector('[data-bulk-env]')?.addEventListener('click', () => modal('Developer view', fields([{ name: 'bulk', label: 'KEY=value, one per line', type: 'textarea', full: true, value: vars.filter((v: any) => v.value !== null && !v.is_preview).map((v: any) => `${v.key}=${v.value}`).join('\n') }]), async (f) => {
      const data = String(formData(f).bulk).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && l.includes('=')).map((l) => ({ key: l.slice(0, l.indexOf('=')), value: l.slice(l.indexOf('=') + 1) }));
      const ok = await act(() => api('PATCH', `${path}/envs/bulk`, { data }), 'Variables saved.'); if (ok) void render(); return ok;
    }));
    app.querySelectorAll('[data-edit-env]').forEach((b) => b.addEventListener('click', () => envModal(path, vars.find((v: any) => v.key === (b as HTMLElement).dataset.editEnv && String(v.is_preview ? 1 : 0) === (b as HTMLElement).dataset.preview))));
    app.querySelectorAll('[data-del-env]').forEach((b) => b.addEventListener('click', () => confirmModal('Delete variable', 'Delete this environment variable?', 'Delete', async () => { await api('DELETE', `${path}/envs/${(b as HTMLElement).dataset.delEnv}`); void render(); })));
  });
  return card('Environment variables', table(['Key', 'Value', 'Available at', ''], rows, 'No environment variables.'), '<button class="btn small" data-bulk-env>Developer view</button><button class="btn small primary" data-add-env>+ Add</button>');
}

function envModal(path: string, v: any): void {
  modal(v ? `Edit ${v.key}` : 'New environment variable', fields([
    { name: 'key', label: 'Key', value: v?.key ?? '', readonly: !!v }, { name: 'value', label: v?.is_shown_once ? 'New value (the current one is locked)' : 'Value', value: v && !v.is_shown_once ? v.value ?? '' : '', type: 'textarea', full: true },
    { name: 'comment', label: 'Comment', value: v?.comment ?? '', full: true },
    { name: 'is_buildtime', label: 'Available at build time', type: 'checkbox', value: v ? v.is_buildtime : true }, { name: 'is_runtime', label: 'Available at runtime', type: 'checkbox', value: v ? v.is_runtime : true },
    { name: 'is_literal', label: 'Literal (no variable expansion)', type: 'checkbox', value: v?.is_literal }, { name: 'is_multiline', label: 'Multiline', type: 'checkbox', value: v?.is_multiline },
    { name: 'is_preview', label: 'Preview deployments only', type: 'checkbox', value: v?.is_preview, readonly: !!v }, { name: 'is_shown_once', label: 'Lock: never show the value again', type: 'checkbox', value: v?.is_shown_once, readonly: v?.is_shown_once },
  ]), async (f) => {
    const d = formData(f);
    if (v && !d.value && v.is_shown_once) delete d.value;
    if (v) { d.key = v.key; d.is_preview = v.is_preview; }
    const ok = await act(() => api(v ? 'PATCH' : 'POST', `${path}/envs`, d), 'Saved.'); if (ok) void render(); return ok;
  });
}

function logsCard(type: string, uuid: string, extra = ''): string {
  setTimeout(() => startLogs(type, uuid, extra));
  return `<div class="card"><div class="logbar"><h2 style="margin:0 8px 0 2px">Logs</h2><select data-container></select><input data-search placeholder="Search"><select data-lines><option>100</option><option>500</option><option>1000</option><option>10000</option></select><label class="c"><input type="checkbox" data-follow checked> Follow</label><button class="btn small" data-full>Fullscreen</button></div><div class="logview" data-log></div></div>`;
}

function startLogs(type: string, uuid: string, extra: string, container = ''): void {
  const view = $('[data-log]'); if (!view) return;
  const lines = ($('[data-lines]') as HTMLSelectElement).value;
  const follow = ($('[data-follow]') as HTMLInputElement).checked;
  view.textContent = '';
  const es = new EventSource(`/ui/logs/stream?type=${type}&uuid=${uuid}&lines=${lines}&follow=${follow}${container ? `&container=${encodeURIComponent(container)}` : ''}${extra}`);
  cleanup.push(() => es.close());
  const search = $('[data-search]') as HTMLInputElement;
  es.addEventListener('containers', (e) => { const sel = $('[data-container]') as HTMLSelectElement; const names = JSON.parse((e as MessageEvent).data) as string[]; sel.innerHTML = names.map((n) => `<option ${n === container ? 'selected' : ''}>${esc(n)}</option>`).join(''); sel.style.display = names.length > 1 ? '' : 'none'; });
  es.addEventListener('line', (e) => {
    const line = JSON.parse((e as MessageEvent).data) as string;
    const div = document.createElement('div');
    const m = /^(\S+Z) (.*)$/.exec(line);
    div.innerHTML = m ? `<span class="ts">${esc(m[1]!.slice(0, 19).replace('T', ' '))}</span>${esc(m[2])}` : esc(line);
    if (search.value && !line.toLowerCase().includes(search.value.toLowerCase())) div.style.display = 'none';
    view.appendChild(div);
    if (($('[data-follow]') as HTMLInputElement)?.checked) view.scrollTop = view.scrollHeight;
  });
  es.addEventListener('end', () => es.close());
  search.oninput = () => { view.querySelectorAll('div').forEach((d) => { (d as HTMLElement).style.display = !search.value || d.textContent!.toLowerCase().includes(search.value.toLowerCase()) ? '' : 'none'; }); };
  ($('[data-lines]') as HTMLSelectElement).onchange = () => { es.close(); startLogs(type, uuid, extra, container); };
  ($('[data-follow]') as HTMLInputElement).onchange = () => { es.close(); startLogs(type, uuid, extra, container); };
  ($('[data-container]') as HTMLSelectElement).onchange = (e) => { es.close(); startLogs(type, uuid, extra, (e.target as HTMLSelectElement).value); };
  ($('[data-full]') as HTMLElement).onclick = () => view.classList.toggle('full');
}

function terminalCard(serverUuid: string, container: string | null): string {
  setTimeout(() => void openTerminal(serverUuid, container));
  return `<div class="card"><div class="head"><h2>Terminal</h2><span class="dim">${esc(container ?? 'server shell')}</span></div><div class="term" data-term></div></div>`;
}

async function openTerminal(serverUuid: string, container: string | null, trialUuid?: string): Promise<void> {
  const el = $('[data-term]'); if (!el) return;
  const term = new Terminal({ fontFamily: 'Geist Mono, ui-monospace, Menlo, monospace', fontSize: 12.5, cursorBlink: true, theme: { background: '#0a0a0a' } });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit); term.open(el); fit.fit();
  const { id } = await ui('POST', '/terminal', trialUuid ? { trial_uuid: trialUuid, cols: term.cols, rows: term.rows } : { server_uuid: serverUuid, container, cols: term.cols, rows: term.rows });
  const es = new EventSource(`/ui/terminal/${id}/stream`);
  es.addEventListener('data', (e) => term.write(JSON.parse((e as MessageEvent).data)));
  // Keystrokes are sent in order: each POST waits for the previous one.
  let chain: Promise<unknown> = Promise.resolve();
  term.onData((d: string) => { chain = chain.then(() => ui('POST', `/terminal/${id}/input`, { data: d })).catch(() => undefined); });
  const onResize = () => { fit.fit(); void ui('POST', `/terminal/${id}/resize`, { cols: term.cols, rows: term.rows }).catch(() => undefined); };
  window.addEventListener('resize', onResize);
  term.focus();
  cleanup.push(() => { window.removeEventListener('resize', onResize); es.close(); term.dispose(); });
}

function metricsCard(kind: string, uuid: string): string {
  const load = async () => {
    const box = $('[data-metrics]'); if (!box) return;
    const minutes = ($('[data-minutes]') as HTMLSelectElement)?.value ?? '60';
    const { samples, scope } = await ui('GET', `/metrics/${kind}/${uuid}?minutes=${minutes}`);
    box.innerHTML = `<p class="dim" style="margin:0 0 8px">Scope: ${esc(scope)}. Sampled every 30 seconds by this app over the server shell.</p><h3>CPU</h3>${areaChart(samples.map((s: any) => ({ t: s.t, v: s.cpu })), '%')}<h3 style="margin-top:12px">Memory</h3>${areaChart(samples.map((s: any) => ({ t: s.t, v: s.memUsed / 1048576 })), ' MB')}`;
  };
  setTimeout(() => { void load(); ($('[data-minutes]') as HTMLSelectElement).onchange = () => void load(); const t = setInterval(() => void load(), 30000); cleanup.push(() => clearInterval(t)); });
  return card('Metrics', '<div data-metrics><div class="empty">Loading</div></div>', '<select data-minutes style="width:130px"><option value="60">Last hour</option><option value="360">Last 6 hours</option><option value="1440">Last 24 hours</option></select>');
}

function storageCard(items: any[], onSave: ((list: any[]) => Promise<unknown>) | null): string {
  setTimeout(() => {
    app.querySelector('[data-add-storage]')?.addEventListener('click', () => modal('New storage', fields([{ name: 'name', label: 'Volume name' }, { name: 'mount_path', label: 'Destination path in the container' }, { name: 'host_path', label: 'Source path on the server (optional, makes it a bind mount)', full: true }]), async (f) => {
      const d = formData(f); const ok = await act(() => onSave!([...items, { uuid: crypto.randomUUID(), name: d.name, mount_path: d.mount_path, host_path: d.host_path || null }]), 'Storage added. Redeploy to apply.'); if (ok) void render(); return ok;
    }));
    app.querySelectorAll('[data-del-storage]').forEach((b) => b.addEventListener('click', () => void act(() => onSave!(items.filter((s) => s.uuid !== (b as HTMLElement).dataset.delStorage)), 'Removed.').then(() => render())));
  });
  return card('Persistent storage', table(['Name', 'Mount path', 'Source', ''], items.map((s) => `<tr><td>${esc(s.name)}</td><td class="mono">${esc(s.mount_path)}</td><td class="mono dim">${esc(s.host_path ?? 'Docker volume')}</td><td>${onSave ? `<button class="btn small danger" data-del-storage="${esc(s.uuid)}">Remove</button>` : ''}</td></tr>`), 'No persistent storage. Data written in the container is lost on redeploy.'), onSave ? '<button class="btn small primary" data-add-storage>+ Add</button>' : '');
}

async function applicationPage(p: string, e: string, uuid: string, section: string, sub?: string): Promise<void> {
  const a = await api('GET', `/applications/${uuid}`);
  const base = `/project/${p}/environment/${e}/application/${uuid}`;
  const save = (d: Record<string, unknown>) => api('PATCH', `/applications/${uuid}`, d);
  let content = '';
  const f = (list: Field[], id = 'cfg') => `<form id="${id}" class="stack"><div class="form">${fields(list)}</div><div><button class="btn primary">Save</button></div></form>`;
  if (section === 'configuration') {
    content = card('General', f([{ name: 'name', label: 'Name', value: a.name }, { name: 'description', label: 'Description', value: a.description }, { name: 'build_pack', label: 'Build pack', type: 'select', value: a.build_pack, options: [['dockerfile', 'Dockerfile'], ['dockerimage', 'Docker image'], ['dockercompose', 'Docker Compose'], ['static', 'Static'], ['railpack', 'Railpack']] }, { name: 'ports_exposes', label: 'Ports exposes', value: a.ports_exposes }, { name: 'ports_mappings', label: 'Ports mappings (host:container)', value: a.ports_mappings ?? '', hint: 'Mapping host ports disables rolling updates.' },
      ...(a.build_pack === 'dockerimage' ? [{ name: 'docker_registry_image_name', label: 'Image', value: a.docker_registry_image_name }, { name: 'docker_registry_image_tag', label: 'Tag', value: a.docker_registry_image_tag }] as Field[] : [{ name: 'base_directory', label: 'Base directory', value: a.base_directory }, { name: 'dockerfile_location', label: 'Dockerfile location', value: a.dockerfile_location }, { name: 'publish_directory', label: 'Publish directory', value: a.publish_directory ?? '' }, { name: 'docker_registry_image_name', label: 'Push to registry image (optional)', value: a.docker_registry_image_name ?? '' }] as Field[]),
      ...(a.dockerfile !== null ? [{ name: 'dockerfile', label: 'Dockerfile', type: 'textarea', value: a.dockerfile }] as Field[] : []),
      ...(a.build_pack === 'dockercompose' ? [{ name: 'docker_compose_raw', label: 'Docker Compose', type: 'textarea', value: a.docker_compose_raw ?? '' }] as Field[] : []),
      { name: 'start_command', label: 'Start command (optional)', value: a.start_command ?? '' }, { name: 'post_deployment_command', label: 'Post-deployment command', value: a.post_deployment_command ?? '' }, { name: 'custom_docker_run_options', label: 'Custom Docker options', value: a.custom_docker_run_options ?? '', full: true, placeholder: '--cap-add SYS_ADMIN --init' },
      { name: 'custom_container_prefix', label: 'Container name prefix', value: a.custom_container_prefix ?? '' }, { name: 'is_consistent_container_name_enabled', label: 'Consistent container name (disables rolling updates)', type: 'checkbox', value: a.settings.is_consistent_container_name_enabled }, { name: 'custom_internal_name', label: 'Custom internal name', value: a.settings.custom_internal_name ?? '' },
      { name: 'is_build_cache_disabled', label: 'Disable build cache', type: 'checkbox', value: a.settings.is_build_cache_disabled }, { name: 'auto_cancel_queued', label: 'Auto-cancel queued webhook deployments', type: 'checkbox', value: a.settings.auto_cancel_queued }, { name: 'auto_cancel_building', label: 'Auto-cancel building webhook deployments', type: 'checkbox', value: a.settings.auto_cancel_building }, { name: 'is_debug_enabled', label: 'Debug logs in deployments', type: 'checkbox', value: a.settings.is_debug_enabled }]));
  } else if (section === 'domains') {
    content = card('Domains', f([{ name: 'fqdn', label: 'Domains (comma separated URLs)', value: a.fqdn ?? '', full: true, hint: 'https:// domains get a Let’s Encrypt certificate through the proxy.' }, { name: 'redirect', label: 'Redirect', type: 'select', value: a.redirect, options: [['both', 'Allow www and non-www'], ['www', 'Redirect to www'], ['non-www', 'Redirect to non-www']] }, { name: 'is_force_https_enabled', label: 'Force https', type: 'checkbox', value: a.settings.is_force_https_enabled }, { name: 'is_gzip_enabled', label: 'Gzip compression', type: 'checkbox', value: a.settings.is_gzip_enabled }, { name: 'is_stripprefix_enabled', label: 'Strip path prefix', type: 'checkbox', value: a.settings.is_stripprefix_enabled }, { name: 'noindex', label: 'Ask search engines not to index (X-Robots-Tag)', type: 'checkbox', value: a.settings.noindex }, { name: 'is_http_basic_auth_enabled', label: 'HTTP basic authentication', type: 'checkbox', value: a.settings.is_http_basic_auth_enabled }, { name: 'http_basic_auth_username', label: 'Username', value: a.settings.http_basic_auth_username ?? '' }, { name: 'http_basic_auth_password', label: 'Password', type: 'password', value: a.settings.http_basic_auth_password ?? '' }]));
  } else if (section === 'environment-variables') content = await envVarsCard(`/applications/${uuid}`);
  else if (section === 'persistent-storage') content = storageCard(a.persistent_storages, (list) => save({ persistent_storages: list }));
  else if (section === 'source') content = card('Source', f([{ name: 'git_repository', label: 'Repository', value: a.git_repository ?? '', full: true }, { name: 'git_branch', label: 'Branch', value: a.git_branch ?? '' }, { name: 'git_commit_sha', label: 'Commit (HEAD for latest)', value: a.git_commit_sha ?? 'HEAD' }]));
  else if (section === 'healthcheck') content = card('Health check', `<p class="dim" style="margin-top:0">The new container replaces the old one only after Docker reports it healthy.</p>` + f([{ name: 'health_check_enabled', label: 'Enabled', type: 'checkbox', value: a.health_check_enabled, full: true }, { name: 'health_check_method', label: 'Method', value: a.health_check_method }, { name: 'health_check_scheme', label: 'Scheme', value: a.health_check_scheme }, { name: 'health_check_host', label: 'Host', value: a.health_check_host }, { name: 'health_check_port', label: 'Port', value: a.health_check_port ?? '' }, { name: 'health_check_path', label: 'Path', value: a.health_check_path }, { name: 'health_check_command', label: 'Or a command', value: a.health_check_command ?? '' }, { name: 'health_check_interval', label: 'Interval (s)', type: 'number', value: a.health_check_interval }, { name: 'health_check_timeout', label: 'Timeout (s)', type: 'number', value: a.health_check_timeout }, { name: 'health_check_retries', label: 'Retries', type: 'number', value: a.health_check_retries }, { name: 'health_check_start_period', label: 'Start period (s)', type: 'number', value: a.health_check_start_period }]));
  else if (section === 'resource-limits') content = card('Resource limits', f([{ name: 'limits_cpus', label: 'CPUs (0 = no limit)', value: a.limits_cpus }, { name: 'limits_cpuset', label: 'CPU set', value: a.limits_cpuset ?? '' }, { name: 'limits_cpu_shares', label: 'CPU weight', type: 'number', value: a.limits_cpu_shares }, { name: 'limits_memory', label: 'Memory limit (e.g. 512m)', value: a.limits_memory }, { name: 'limits_memory_swap', label: 'Memory + swap', value: a.limits_memory_swap }, { name: 'limits_memory_reservation', label: 'Soft memory limit', value: a.limits_memory_reservation }, { name: 'limits_memory_swappiness', label: 'Swappiness', type: 'number', value: a.limits_memory_swappiness }]));
  else if (section === 'rollback') {
    const images = await api('GET', `/applications/${uuid}/rollback-images`).catch(() => []);
    content = card('Rollback', table(['Image tag', 'Built', ''], images.map((i: any) => `<tr><td class="mono">${esc(i.tag)}</td><td class="dim">${esc(i.created_at)}</td><td><button class="btn small" data-rollback="${esc(i.tag)}">Roll back</button></td></tr>`), 'No earlier images on the server.'));
    setTimeout(() => app.querySelectorAll('[data-rollback]').forEach((b) => b.addEventListener('click', () => void act(async () => { const r = await api('POST', `/applications/${uuid}/rollback`, { commit: (b as HTMLElement).dataset.rollback }); go(`${base}/deployment/${r.deployment_uuid}`); }))));
  } else if (section === 'deployment' && sub) content = await deploymentDetail(uuid, sub);
  else if (section === 'deployment') {
    const { deployments, count } = await api('GET', `/deployments/applications/${uuid}?take=50`);
    content = card(`Deployments (${count})`, table(['Commit', 'Status', 'Started', 'Duration', 'Trigger'], deployments.map((d: any) => `<tr class="link" data-href="${base}/deployment/${esc(d.deployment_uuid)}"><td class="mono">${esc(String(d.commit).slice(0, 8))} <span class="dim">${esc(d.commit_message ?? '')}</span></td><td>${badge(d.status)}</td><td class="dim">${ago(d.created_at)}</td><td class="dim">${duration(d.created_at, d.finished_at)}</td><td class="dim">${d.rollback ? 'rollback' : d.restart_only ? 'restart' : d.is_webhook ? 'webhook' : d.is_api ? 'manual' : ''}</td></tr>`), 'No deployments yet. Press Deploy.'));
    onEvent((n, d) => { if (n === 'DeploymentUpdated' && d.application_uuid === uuid) debounceRender(); });
  } else if (section === 'logs') content = logsCard('application', uuid);
  else if (section === 'metrics') content = metricsCard('application', uuid);
  else if (section === 'terminal') {
    const r = await ui('GET', '/terminal/targets');
    const c = r.containers.find((x: any) => x.name.startsWith(a.uuid) || x.name.startsWith(a.custom_container_prefix ?? '\u0000') || x.name === a.settings.custom_internal_name);
    content = c ? terminalCard(c.server_uuid, c.name) : card('Terminal', '<div class="empty">The application is not running.</div>');
  } else if (section === 'danger') {
    content = card('Danger zone', `<p class="dim" style="margin-top:0">Deleting stops and removes the containers, volumes and configuration of ${esc(a.name)} on the server.</p><button class="btn danger" data-delete>Delete application</button>`);
    setTimeout(() => $('[data-delete]').addEventListener('click', () => confirmModal('Delete application', `Delete ${a.name}? This cannot be undone.`, 'Delete', async () => { await api('DELETE', `/applications/${uuid}`); go(`/project/${p}/environment/${e}`); })));
  }
  const running = String(a.status).startsWith('running') || String(a.status).startsWith('degraded');
  shell({ menu: resourceMenu(base, APP_MENU), back: { label: 'Back', href: `/project/${p}/environment/${e}` }, title: a.name, top: `${badge(a.status)}${a.fqdn ? `<a class="dim mono" href="${esc(a.fqdn.split(',')[0])}" target="_blank" rel="noreferrer">${esc(a.fqdn.split(',')[0])}</a>` : ''}<span class="spacer"></span>${splitButton(running ? ['restart', 'Restart'] : ['deploy', 'Deploy'], [['deploy', running ? 'Redeploy' : 'Deploy'], ['force', 'Deploy without cache'], ['restart', 'Restart'], ['stop', 'Stop', true]])}`, content });
  bindForm('#cfg', (d) => save(d));
  rowLinks();
  const deploy = async (q: string) => { const r = await api('POST', `/applications/${uuid}/${q}`); if (r.deployment_uuid) go(`${base}/deployment/${r.deployment_uuid}`); else toast(r.message, 'ok'); };
  bindActions({ deploy: () => deploy('start'), force: () => deploy('start?force=true'), restart: () => deploy('restart'), stop: async () => { await api('POST', `/applications/${uuid}/stop`); toast('Stopping.', 'ok'); } });
  onEvent((n, d) => { if (n === 'ApplicationStatusChanged' && d.uuid === uuid && !['logs', 'terminal', 'environment-variables', 'configuration'].includes(section)) debounceRender(); });
}

async function deploymentDetail(appUuid: string, depUuid: string): Promise<string> {
  const d = await api('GET', `/deployments/${depUuid}?debug=true`);
  const showDebug = localStorage.getItem('deploy-debug') === '1';
  const line = (l: any) => l.hidden && !showDebug ? '' : `<div class="${l.type === 'stderr' ? 'stderr' : ''}"><span class="ts">${esc(String(l.timestamp).slice(11, 19))}</span>${l.command ? `<span class="cmd">$ ${esc(l.command)}</span>${l.output ? '\n' : ''}` : ''}${esc(l.output)}</div>`;
  setTimeout(() => {
    const view = $('[data-log]'); if (!view) return;
    view.scrollTop = view.scrollHeight;
    onEvent((n, data) => {
      if (n === 'DeploymentLog' && data.deployment_uuid === depUuid) { view.insertAdjacentHTML('beforeend', line(data.entry)); view.scrollTop = view.scrollHeight; }
      if (n === 'DeploymentUpdated' && data.deployment_uuid === depUuid) { const b = $('[data-dstatus]'); if (b) b.innerHTML = badge(data.status); $('[data-cancel]')?.toggleAttribute('hidden', !['queued', 'in_progress'].includes(data.status)); }
    });
    $('[data-debug]').addEventListener('change', (e) => { localStorage.setItem('deploy-debug', (e.target as HTMLInputElement).checked ? '1' : '0'); void render(); });
    $('[data-cancel]')?.addEventListener('click', () => void act(() => api('POST', `/deployments/${depUuid}/cancel`), 'Deployment cancelled.'));
    $('[data-full]').addEventListener('click', () => view.classList.toggle('full'));
  });
  void appUuid;
  return `<div class="card"><div class="logbar"><h2 style="margin:0 6px 0 2px">Deployment</h2><span data-dstatus>${badge(d.status)}</span><span class="mono dim">${esc(d.deployment_uuid)} · commit ${esc(String(d.commit).slice(0, 12))}</span><span class="spacer" style="flex:1"></span><label class="c"><input type="checkbox" data-debug ${showDebug ? 'checked' : ''}> Show debug logs</label><button class="btn small" data-full>Fullscreen</button><button class="btn small danger" data-cancel ${['queued', 'in_progress'].includes(d.status) ? '' : 'hidden'}>Cancel</button></div><div class="logview" data-log>${d.logs.map(line).join('')}</div></div>`;
}

async function databasePage(p: string, e: string, uuid: string, section: string): Promise<void> {
  const d = await api('GET', `/databases/${uuid}`);
  const base = `/project/${p}/environment/${e}/database/${uuid}`;
  let content = '';
  if (section === 'configuration') {
    const credKeys = Object.keys(d).filter((k) => /^(postgres|mysql|mariadb|mongo|redis|keydb|dragonfly|clickhouse|sqlite)_/.test(k));
    content = card('General', `<form id="cfg" class="stack"><div class="form">${fields([{ name: 'name', label: 'Name', value: d.name }, { name: 'description', label: 'Description', value: d.description ?? '' }, { name: 'image', label: 'Image', value: d.image }, ...credKeys.map((k) => ({ name: k, label: k.replace(/_/g, ' '), value: d[k] ?? '', type: k.includes('password') ? 'password' : 'text' } as Field)), { name: 'is_public', label: 'Make it publicly available on the server', type: 'checkbox', value: d.is_public }, { name: 'public_port', label: 'Public port', type: 'number', value: d.public_port ?? '' }, { name: 'limits_memory', label: 'Memory limit', value: d.limits_memory }, { name: 'limits_cpus', label: 'CPUs', value: d.limits_cpus }])}</div><div><button class="btn primary">Save</button></div></form>`)
      + card('Connection', `<div class="kv"><div>Internal URL</div><div class="mono">${esc(d.internal_db_url ?? 'hidden')}</div><div>Public URL</div><div class="mono">${esc(d.external_db_url ?? (d.is_public ? 'set a public port' : 'not public'))}</div></div><p class="hint">Restart the database after changing credentials, image or ports.</p>`);
  } else if (section === 'environment-variables') content = await envVarsCard(`/databases/${uuid}`);
  else if (section === 'persistent-storage') content = storageCard(d.persistent_storages, null);
  else if (section === 'backups') {
    content = card('Scheduled backups', table(['Frequency', 'Keep', 'Last run', ''], d.backups.map((b: any) => `<tr><td class="mono">${esc(b.frequency)}</td><td>${esc(b.number_of_backups_locally)}</td><td>${b.executions[0] ? `${badge(b.executions[0].status)} <span class="dim">${ago(b.executions[0].created_at)}</span>` : '<span class="dim">never</span>'}</td><td><button class="btn small" data-run="${esc(b.uuid)}">Backup now</button></td></tr>`), 'No backups scheduled.'), '<button class="btn small primary" data-add-backup>+ Add</button>')
      + card('Executions', table(['File', 'Size', 'Status', 'When'], d.backups.flatMap((b: any) => b.executions).map((x: any) => `<tr><td class="mono dim">${esc(x.filename ?? x.message ?? '')}</td><td>${x.size ? `${(x.size / 1024).toFixed(1)} KB` : ''}</td><td>${badge(x.status)}</td><td class="dim">${ago(x.created_at)}</td></tr>`), 'No backups yet.'));
    setTimeout(() => {
      $('[data-add-backup]').addEventListener('click', () => modal('New scheduled backup', fields([{ name: 'frequency', label: 'Frequency (cron or every_minute, hourly, daily, weekly, monthly, yearly)', value: 'daily', full: true }, { name: 'number_of_backups_locally', label: 'Backups to keep', type: 'number', value: 7 }]), async (f) => { const ok = await act(() => api('POST', `/databases/${uuid}/backups`, formData(f)), 'Backup scheduled.'); if (ok) void render(); return ok; }));
      app.querySelectorAll('[data-run]').forEach((b) => b.addEventListener('click', () => void act(() => api('POST', `/databases/${uuid}/backups/${(b as HTMLElement).dataset.run}/run`), 'Backup finished.').then(() => render())));
    });
  } else if (section === 'logs') content = logsCard('database', uuid);
  else if (section === 'metrics') content = metricsCard('database', uuid);
  else if (section === 'terminal') {
    const servers = await api('GET', '/servers');
    const s = servers.find((x: any) => x.uuid === (d.server_uuid ?? '')) ?? servers[0];
    content = String(d.status).startsWith('running') ? terminalCard(s.uuid, d.uuid) : card('Terminal', '<div class="empty">The database is not running.</div>');
  } else if (section === 'danger') {
    content = card('Danger zone', `<button class="btn danger" data-delete>Delete database</button>`);
    setTimeout(() => $('[data-delete]').addEventListener('click', () => confirmModal('Delete database', `Delete ${d.name} and its volumes? This cannot be undone.`, 'Delete', async () => { await api('DELETE', `/databases/${uuid}`); go(`/project/${p}/environment/${e}`); })));
  }
  const running = String(d.status).startsWith('running');
  shell({ menu: resourceMenu(base, DB_MENU), back: { label: 'Back', href: `/project/${p}/environment/${e}` }, title: d.name, top: `${badge(d.status)}<span class="pill">${esc(d.engine)}</span><span class="spacer"></span>${splitButton(running ? ['restart', 'Restart'] : ['start', 'Start'], [['start', 'Start'], ['restart', 'Restart'], ['stop', 'Stop', true]])}`, content });
  bindForm('#cfg', (data) => api('PATCH', `/databases/${uuid}`, data));
  bindActions({ start: () => api('POST', `/databases/${uuid}/start`), restart: () => api('POST', `/databases/${uuid}/restart`), stop: () => api('POST', `/databases/${uuid}/stop`) });
  onEvent((n, data) => { if ((n === 'DatabaseStatusChanged' && data.uuid === uuid) || (n === 'BackupUpdated' && data.database_uuid === uuid)) { if (!['logs', 'terminal', 'configuration'].includes(section)) debounceRender(); else { const b = app.querySelector('.topbar .badge'); if (b && data.status) b.outerHTML = badge(data.status); } } });
}

async function servicePage(p: string, e: string, uuid: string, section: string): Promise<void> {
  const s = await api('GET', `/services/${uuid}`);
  const base = `/project/${p}/environment/${e}/service/${uuid}`;
  let content = '';
  if (section === 'configuration') {
    content = (s.last_error ? card('Last start failed', `<pre class="logview err" data-service-error style="height:auto;max-height:220px">${esc(s.last_error)}</pre>`) : '')
      + card('Services', table(['Name', 'Image', 'URL', 'Status'], s.applications.map((a: any) => `<tr><td>${esc(a.name)} ${a.is_database ? '<span class="pill">database</span>' : ''}</td><td class="mono dim">${esc(a.image ?? '')}</td><td class="mono">${a.fqdn ? `<a href="${esc(a.fqdn)}" target="_blank" rel="noreferrer">${esc(a.fqdn)}</a>` : ''}</td><td>${badge(a.status)}</td></tr>`)))
      + card('General', `<form id="cfg" class="stack"><div class="form">${fields([{ name: 'name', label: 'Name', value: s.name }, { name: 'description', label: 'Description', value: s.description ?? '' }, { name: 'docker_compose_raw', label: 'Docker Compose (template)', type: 'textarea', value: s.docker_compose_raw }])}</div><div><button class="btn primary">Save</button></div></form>`)
      + card('Deployed Compose file', `<pre class="logview" style="height:300px">${esc(s.docker_compose ?? '')}</pre>`);
  } else if (section === 'domains') {
    content = card('Domains', `<form id="domains" class="stack"><div class="form">${fields(s.applications.filter((a: any) => !a.is_database).map((a: any) => ({ name: a.uuid, label: `${a.name}${a.port ? ` (port ${a.port})` : ''}`, value: a.fqdn ?? '', full: true } as Field)))}</div><div><button class="btn primary">Save</button></div></form><p class="hint">Restart the service to apply new domains.</p>`);
    setTimeout(() => bindForm('#domains', (d) => api('PATCH', `/services/${uuid}`, { applications: Object.entries(d).map(([k, v]) => ({ uuid: k, fqdn: v || null })) })));
  } else if (section === 'environment-variables') content = await envVarsCard(`/services/${uuid}`);
  else if (section === 'storages') {
    const vols = Object.keys((s.docker_compose && JSON.parse(s.docker_compose).volumes) || {});
    content = card('Storages', table(['Volume'], vols.map((v) => `<tr><td class="mono">${esc(v)}</td></tr>`), 'This service declares no named volumes.'));
  } else if (section === 'logs') content = logsCard('service', uuid);
  else if (section === 'metrics') content = metricsCard('service', uuid);
  else if (section === 'terminal') content = String(s.status).startsWith('running') ? terminalCard(s.server_uuid, `${s.applications[0].name}-${s.uuid}`) : card('Terminal', '<div class="empty">The service is not running.</div>');
  else if (section === 'danger') {
    content = card('Danger zone', '<button class="btn danger" data-delete>Delete service</button>');
    setTimeout(() => $('[data-delete]').addEventListener('click', () => confirmModal('Delete service', `Delete ${s.name} and its volumes?`, 'Delete', async () => { await api('DELETE', `/services/${uuid}`); go(`/project/${p}/environment/${e}`); })));
  }
  const running = String(s.status).startsWith('running');
  shell({ menu: resourceMenu(base, SVC_MENU), back: { label: 'Back', href: `/project/${p}/environment/${e}` }, title: s.name, top: `${badge(s.status)}<span class="spacer"></span>${splitButton(running ? ['restart', 'Restart'] : ['start', 'Deploy'], [['start', 'Deploy'], ['restart', 'Restart'], ['stop', 'Stop', true]])}`, content });
  bindForm('#cfg', (d) => api('PATCH', `/services/${uuid}`, d));
  bindActions({ start: () => api('POST', `/services/${uuid}/start`), restart: () => api('POST', `/services/${uuid}/restart`), stop: () => api('POST', `/services/${uuid}/stop`) });
  onEvent((n, data) => { if (n === 'ServiceStatusChanged' && data.uuid === uuid && !['logs', 'terminal'].includes(section)) debounceRender(); });
}

// ---------- servers

async function serversPage(): Promise<void> {
  const servers = await api('GET', '/servers');
  shell({ title: 'Servers', top: '<a class="btn primary small" href="/servers/new">+ Add</a>', content: card('Servers', table(['Name', 'Address', 'Reachable', 'Usable', 'Proxy'], servers.map((s: any) => `<tr class="link" data-href="/server/${esc(s.uuid)}"><td>${esc(s.name)} ${s.is_localhost ? '<span class="pill">this Mac</span>' : ''}${s.settings.is_build_server ? ' <span class="pill">build server</span>' : ''}</td><td class="mono dim">${esc(s.is_localhost ? s.docker_host : `${s.user}@${s.ip}:${s.port}`)}</td><td>${badge(s.is_reachable ? 'running' : 'exited').replace('running', 'yes').replace('exited', 'no')}</td><td>${s.is_usable ? 'yes' : 'no'}</td><td>${badge(s.proxy.status)}</td></tr>`))) });
  rowLinks();
}

async function newServerPage(): Promise<void> {
  const keys = await api('GET', '/security/keys');
  shell({ title: 'New server', back: { label: 'Servers', href: '/servers' }, content: card('Connect a server over SSH', keys.length ? `<form id="new" class="stack"><div class="form">${fields([{ name: 'name', label: 'Name' }, { name: 'description', label: 'Description' }, { name: 'ip', label: 'IP address or host' }, { name: 'port', label: 'Port', type: 'number', value: 22 }, { name: 'user', label: 'User', value: 'root' }, { name: 'private_key_uuid', label: 'Private key', type: 'select', options: keys.map((k: any) => [k.uuid, k.name]) }, { name: 'is_build_server', label: 'Use it as a build server', type: 'checkbox' }])}</div><p class="hint">Add the key's public part to ~/.ssh/authorized_keys on the server. The server needs Docker Engine 24+ and Docker Compose.</p><div><button class="btn primary">Continue</button></div></form>` : `<div class="empty"><div>You need a private key first.<br><br><a class="btn primary" href="/security/private-key">Add a private key</a></div></div>`) });
  const f = app.querySelector('#new') as HTMLFormElement | null;
  f?.addEventListener('submit', async (e) => { e.preventDefault(); let uuid = ''; if (await act(async () => { uuid = (await api('POST', '/servers', { ...formData(f), instant_validate: true })).uuid; }, 'Server added. Validating.')) go(`/server/${uuid}`); });
}

const SERVER_MENU = [['general', 'General', 'settings', 'General'], ['private-key', 'Private key', 'key', 'General'], ['destinations', 'Destinations', 'network', 'General'], ['proxy', 'Proxy', 'proxy', 'General'], ['resources', 'Resources', 'list', 'Observe'], ['metrics', 'Metrics', 'chart', 'Observe'], ['terminal', 'Terminal', 'terminal', 'Observe'], ['danger', 'Danger zone', 'danger', 'Advanced']] as const;

async function serverPage(uuid: string, section: string): Promise<void> {
  const s = await api('GET', `/servers/${uuid}`);
  const base = `/server/${uuid}`;
  let content = '';
  const st = s.settings;
  const doors: Array<{ port: number; local: number; state: string; error: string | null }> = s.is_localhost && section === 'general' ? await ui('GET', '/doors').catch(() => []) : [];
  const seal = s.is_localhost && section === 'general' ? await ui('GET', '/seal').catch(() => null) : null;
  if (section === 'general') {
    content = (s.is_localhost && me && !me.machine ? `<div class="notice" style="margin-bottom:16px">Not in use. This entry stands for a Docker engine on this Mac, which needs a Linux machine, and this app runs without one. To put something online, add a server of your own under Servers: a Linux machine on the internet that this Mac reaches by SSH.</div>` : '')
      + (s.is_localhost && me?.machine ? `<div class="notice" style="margin-bottom:16px">This is a Docker Engine inside its own sealed machine on this Mac (${esc(s.docker_host ?? 'not found')}). No folder of the Mac is attached to it; its files live inside the machine in <span class="mono">${esc(s.data_root)}</span>. A port an app or the proxy publishes also answers on this Mac at 127.0.0.1, and only there.</div>` : '')
      + (s.is_localhost ? card('Ports on this Mac', table(['Address', 'State'], doors.map((d) => `<tr><td class="mono">127.0.0.1:${d.local}</td><td>${d.state === 'open' ? (d.local === d.port ? 'open' : `open (port ${d.port} in the machine; ${d.port} is taken on this Mac)`) : esc(d.error ?? 'failed')}</td></tr>`), 'No app or proxy publishes a port yet.')) : '')
      + (seal ? card('Network seal', (seal.sealed
        ? `<p style="margin:0 0 10px">The machine has no route to the internet or your local network. Its one way out is a relay on this Mac that passes HTTPS and HTTP to public internet addresses only${seal.relay ? '' : ' (the relay is not running yet)'}. Passed: ${Number(seal.passed)}. Refused: ${Number(seal.refused)}.</p>`
        : '<p style="margin:0 0 10px">The seal is off (COOLIFY_ENGINE_NETWORK=open): the machine reaches the internet and your local network directly.</p>')
        + ((seal.recent as Array<{ host: string; kind: string; ok: boolean; reason: string | null }>).some((e) => !e.ok) ? table(['Refused', 'Why'], (seal.recent as Array<{ host: string; kind: string; ok: boolean; reason: string | null }>).filter((e, i, all) => !e.ok && all.findIndex((x) => !x.ok && x.host === e.host && x.reason === e.reason) === i).slice(0, 8).map((e) => `<tr><td class="mono">${esc(e.kind)}://${esc(e.host)}</td><td>${esc(e.reason ?? '')}</td></tr>`)) : '')
        + `<p style="margin:12px 0 6px">Services on this Mac that listen on every address. Apple’s container tool cannot hide these from the machine. A rule inside the machine refuses them, but a program that took over the machine could remove that rule and reach them:</p>`
        + table(['Port', 'Program'], (seal.exposed as Array<{ port: number; process: string }>).map((e) => `<tr><td class="mono">${e.port}</td><td>${esc(e.process)}</td></tr>`), 'Nothing on this Mac listens on every address.')) : '')
      + card('Server', `<form id="cfg" class="stack"><div class="form">${fields([{ name: 'name', label: 'Name', value: s.name }, { name: 'description', label: 'Description', value: s.description ?? '' }, ...(s.is_localhost ? [] : [{ name: 'ip', label: 'IP address or host', value: s.ip }, { name: 'port', label: 'Port', type: 'number', value: s.port }, { name: 'user', label: 'User', value: s.user }] as Field[]), { name: 'concurrent_builds', label: 'Concurrent builds', type: 'number', value: st.concurrent_builds }, { name: 'deployment_queue_limit', label: 'Deployment queue limit (empty = 25)', type: 'number', value: st.deployment_queue_limit ?? '' }, { name: 'dynamic_timeout', label: 'Deployment timeout (s)', type: 'number', value: st.dynamic_timeout }, { name: 'wildcard_domain', label: 'Wildcard domain', value: st.wildcard_domain ?? '', placeholder: 'https://example.com' }, { name: 'is_build_server', label: 'Build server', type: 'checkbox', value: st.is_build_server }, { name: 'force_disabled', label: 'Disabled', type: 'checkbox', value: st.force_disabled }])}</div><div><button class="btn primary">Save</button></div></form>`)
      + card('Validation', `<div class="kv"><div>Reachable</div><div>${st.is_reachable ? 'yes' : 'no'}</div><div>Usable</div><div>${st.is_usable ? 'yes' : 'no'}</div><div>Docker Engine</div><div>${esc(st.docker_version ?? 'unknown')}</div><div>Docker Compose</div><div>${esc(st.docker_compose_version ?? 'unknown')}</div>${s.is_localhost ? '' : `<div>Host key</div><div class="mono">${esc(st.ssh_host_key_fingerprint ?? 'not pinned yet')}</div>`}</div>${st.ssh_host_key_pending ? `<div class="notice" style="margin-top:10px">The server presented a different host key (${esc(st.ssh_host_key_pending_fingerprint)}). <button class="btn small" data-trust>Trust the new key</button></div>` : ''}<pre class="logview" style="height:auto;max-height:200px;margin-top:10px">${esc(s.validation_logs ?? 'Not validated yet.')}</pre>`, '<button class="btn small primary" data-validate>Validate server</button>');
    setTimeout(() => {
      $('[data-validate]').addEventListener('click', () => void act(async () => { const r = await api('POST', `/servers/${uuid}/validate`, { wait: true }); toast(r.uptime && r.is_usable ? 'Server is reachable and usable.' : `Validation failed: ${r.error ?? 'not usable'}`, r.uptime && r.is_usable ? 'ok' : 'err'); void render(); }));
      app.querySelector('[data-trust]')?.addEventListener('click', () => void act(() => api('POST', `/servers/${uuid}/host-key/trust`), 'Host key trusted.').then(() => render()));
    });
  } else if (section === 'private-key') {
    const keys = await api('GET', '/security/keys');
    content = s.is_localhost ? card('Private key', '<div class="empty">The localhost server uses the Docker socket on this Mac, not SSH.</div>') : card('Private key', `<form id="cfg" class="stack"><div class="form">${fields([{ name: 'private_key_uuid', label: 'Key', type: 'select', value: s.private_key_uuid, options: keys.map((k: any) => [k.uuid, `${k.name} (${k.fingerprint})`]), full: true }])}</div><div><button class="btn primary">Save</button></div></form>`);
  } else if (section === 'destinations') {
    const dests = await api('GET', `/servers/${uuid}/destinations`);
    content = card('Destinations', table(['Name', 'Docker network'], dests.map((d: any) => `<tr><td>${esc(d.name)}</td><td class="mono">${esc(d.network)}</td></tr>`)), '<button class="btn small primary" data-add-dest>+ Add</button>');
    setTimeout(() => $('[data-add-dest]').addEventListener('click', () => modal('New destination', fields([{ name: 'name', label: 'Name' }, { name: 'network', label: 'Docker network' }]), async (f) => { const ok = await act(() => api('POST', `/servers/${uuid}/destinations`, formData(f)), 'Destination added.'); if (ok) void render(); return ok; })));
  } else if (section === 'proxy') {
    const proxy = await api('GET', `/servers/${uuid}/proxy`);
    content = card('Proxy', `<form id="proxy" class="stack"><div class="form">${fields([{ name: 'proxy_type', label: 'Proxy', type: 'select', value: proxy.type, options: [['TRAEFIK', 'Traefik'], ['CADDY', 'Caddy'], ['NONE', 'None']] }, { name: 'redirect_enabled', label: 'Redirect unknown domains', type: 'checkbox', value: proxy.redirect_enabled }])}</div><div class="row"><button class="btn primary">Save</button><button type="button" class="btn" data-pstart>Start proxy</button><button type="button" class="btn" data-prestart>Restart proxy</button><button type="button" class="btn danger" data-pstop>Stop proxy</button></div></form>`, badge(proxy.status))
      + card('Configuration', `<pre class="logview" style="height:300px">${esc(JSON.stringify(proxy.configuration, null, 2))}</pre>`) + logsCard('proxy', uuid);
    setTimeout(() => {
      bindForm('#proxy', (d) => api('PATCH', `/servers/${uuid}/proxy`, d));
      $('[data-pstart]').addEventListener('click', () => void act(async () => { const r = await api('POST', `/servers/${uuid}/proxy/start`); if (!r.ok) throw new Error(r.output); }, 'Proxy started.').then(() => render()));
      $('[data-prestart]').addEventListener('click', () => void act(() => api('POST', `/servers/${uuid}/proxy/restart`), 'Proxy restarting.'));
      $('[data-pstop]').addEventListener('click', () => void act(() => api('POST', `/servers/${uuid}/proxy/stop`), 'Proxy stopped.').then(() => render()));
    });
  } else if (section === 'resources') {
    const res = await api('GET', `/servers/${uuid}/resources`);
    content = card('Resources', table(['Name', 'Type', 'Status'], res.map((r: any) => `<tr class="link" data-href="/resource/${r.type.startsWith('standalone') ? 'database' : r.type}/${esc(r.uuid)}"><td>${esc(r.name)}</td><td class="dim">${esc(r.type)}</td><td>${badge(r.status)}</td></tr>`)));
  } else if (section === 'metrics') content = metricsCard('server', uuid);
  else if (section === 'terminal') content = terminalCard(uuid, null);
  else if (section === 'danger') {
    content = card('Danger zone', s.is_localhost ? '<p class="dim">The localhost server cannot be deleted.</p>' : '<button class="btn danger" data-delete>Delete server</button>');
    setTimeout(() => app.querySelector('[data-delete]')?.addEventListener('click', () => confirmModal('Delete server', `Delete ${s.name}? Running resources on it keep running.`, 'Delete', async () => { await api('DELETE', `/servers/${uuid}`); go('/servers'); })));
  }
  shell({ menu: resourceMenu(base, SERVER_MENU), back: { label: 'Servers', href: '/servers' }, title: s.name, top: `${badge(st.is_reachable && st.is_usable ? 'running:healthy' : st.is_reachable ? 'degraded' : 'exited')}<span class="spacer"></span>${section === 'proxy' ? '' : splitButton(['restart-proxy', 'Restart proxy'], [['validate', 'Validate'], ['start-proxy', 'Start proxy'], ['stop-proxy', 'Stop proxy', true]])}`, content });
  bindForm('#cfg', (d) => api('PATCH', `/servers/${uuid}`, d));
  rowLinks();
  bindActions({ 'restart-proxy': () => api('POST', `/servers/${uuid}/proxy/restart`), validate: async () => { await api('POST', `/servers/${uuid}/validate`, { wait: true }); void render(); }, 'start-proxy': () => api('POST', `/servers/${uuid}/proxy/start`), 'stop-proxy': () => api('POST', `/servers/${uuid}/proxy/stop`) });
  onEvent((n, d) => { if ((n === 'ServerReachabilityChanged' || n === 'ProxyStatusChanged') && d.server_uuid === uuid && !['terminal', 'metrics'].includes(section)) debounceRender(); });
}

// ---------- other pages

async function deploymentsPage(): Promise<void> {
  const [deps, apps] = await Promise.all([api('GET', '/deployments'), api('GET', '/applications')]);
  const byUuid = new Map(apps.map((a: any) => [a.uuid, a]));
  shell({ title: 'Deployments', content: card('Active deployments', table(['Application', 'Server', 'Status', 'Commit', 'Started'], deps.map((d: any) => `<tr class="link" data-href="${esc(appLink(byUuid.get(d.application_uuid)))}/deployment/${esc(d.deployment_uuid)}"><td>${esc(d.application_name)}</td><td>${esc(d.server_name)}</td><td>${badge(d.status)}</td><td class="mono">${esc(String(d.commit).slice(0, 8))}</td><td class="dim">${ago(d.created_at)}</td></tr>`), 'No deployments are queued or running.')) });
  rowLinks();
  onEvent((n) => { if (n === 'DeploymentUpdated') debounceRender(); });
}

async function terminalPage(): Promise<void> {
  const t = await ui('GET', '/terminal/targets');
  shell({ title: 'Terminal', content: card('Start a terminal session', `<div class="form"><label class="f full"><span>Target</span><select data-target><optgroup label="Servers">${t.servers.filter((s: any) => s.functional).map((s: any) => `<option value="${esc(s.uuid)}|">${esc(s.name)}</option>`).join('')}</optgroup><optgroup label="Containers">${t.containers.map((c: any) => `<option value="${esc(c.server_uuid)}|${esc(c.name)}">${esc(c.name)} (${esc(c.server)})</option>`).join('')}</optgroup></select></label></div><div style="margin-top:10px"><button class="btn primary" data-connect>Connect</button></div><div data-session style="margin-top:12px"></div>`) });
  $('[data-connect]').addEventListener('click', () => {
    const [server, container] = ($('[data-target]') as HTMLSelectElement).value.split('|');
    for (const c of cleanup.splice(0)) c();
    $('[data-session]').innerHTML = terminalCard(server!, container || null);
  });
}

async function securityPage(section: string): Promise<void> {
  const menu: MenuItem[] = [{ label: 'Private keys', href: '/security/private-key', icon: 'key', group: 'Security' }, { label: 'API tokens', href: '/security/api-tokens', icon: 'security', group: 'Security' }];
  let content = '';
  if (section === 'api-tokens') {
    const [tokens, settings] = await Promise.all([ui('GET', '/tokens').catch(() => []), ui('GET', '/settings')]);
    content = (settings.is_api_enabled ? '' : '<div class="notice" style="margin-bottom:12px">The API is disabled in Settings.</div>') + card('API tokens', table(['Name', 'Abilities', 'Last used', ''], tokens.map((t: any) => `<tr><td>${esc(t.name)}</td><td class="mono dim">${esc(t.abilities.join(', '))}</td><td class="dim">${t.last_used_at ? ago(t.last_used_at) : 'never'}</td><td><button class="btn small danger" data-revoke="${esc(t.uuid)}">Revoke</button></td></tr>`), 'No tokens.'), '<button class="btn small primary" data-new-token>+ New token</button>');
    setTimeout(() => {
      $('[data-new-token]').addEventListener('click', () => modal('New API token', fields([{ name: 'name', label: 'Description', full: true }, ...['read', 'read:sensitive', 'write', 'write:sensitive', 'deploy', 'delete', 'root'].map((a) => ({ name: `ab:${a}`, label: a, type: 'checkbox', value: a === 'read' } as Field))]), async (f) => {
        const d = formData(f); const abilities = Object.keys(d).filter((k) => k.startsWith('ab:') && d[k]).map((k) => k.slice(3));
        let tok = ''; const ok = await act(async () => { tok = (await ui('POST', '/tokens', { name: d.name, abilities })).token; });
        if (ok) { void render(); setTimeout(() => modal('Copy your token', `<p class="full dim" style="margin:0">It is shown only once.</p><input class="full mono" readonly value="${esc(tok)}">`, async () => true, 'Done'), 100); }
        return ok;
      }, 'Create'));
      app.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', () => confirmModal('Revoke token', 'Revoke this token?', 'Revoke', async () => { await ui('DELETE', `/tokens/${(b as HTMLElement).dataset.revoke}`); void render(); })));
    });
  } else {
    const keys = await api('GET', '/security/keys');
    content = card('Private keys', table(['Name', 'Fingerprint', 'Public key'], keys.map((k: any) => `<tr><td>${esc(k.name)}</td><td class="mono dim">${esc(k.fingerprint)}</td><td class="mono dim" style="max-width:380px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(k.public_key)}</td></tr>`), 'No private keys.'), '<button class="btn small primary" data-new-key>+ Add</button>');
    setTimeout(() => $('[data-new-key]').addEventListener('click', () => modal('New private key', fields([{ name: 'name', label: 'Name' }, { name: 'type', label: 'Generate', type: 'select', options: [['ed25519', 'ED25519 (recommended)'], ['rsa', 'RSA 4096']] }, { name: 'description', label: 'Description', full: true }, { name: 'private_key', label: 'Or paste an existing private key', type: 'textarea', full: true }]), async (f) => { const ok = await act(() => api('POST', '/security/keys', formData(f)), 'Key saved.'); if (ok) void render(); return ok; })));
  }
  shell({ title: 'Security', menu, back: { label: 'Dashboard', href: '/' }, content });
}

async function settingsPage(): Promise<void> {
  const s = await ui('GET', '/settings');
  shell({ title: 'Settings', content: card('Instance', `<form id="cfg" class="stack"><div class="form">${fields([{ name: 'instance_name', label: 'Instance name', value: s.instance_name ?? '' }, { name: 'is_api_enabled', label: 'API access', type: 'checkbox', value: s.is_api_enabled }])}</div><div><button class="btn primary">Save</button></div></form>`) + card('About', `<div class="kv"><div>Version</div><div>${esc(s.version)}</div><div>Data directory</div><div class="mono">${esc(s.data_dir)}</div></div>`) });
  bindForm('#cfg', (d) => ui('PATCH', '/settings', d));
}

async function teamPage(): Promise<void> {
  const members = await ui('GET', '/team/members');
  shell({ title: 'Team', content: card(me!.team.name, `<form id="cfg" class="stack"><div class="form">${fields([{ name: 'name', label: 'Name', value: me!.team.name }])}</div><div><button class="btn primary">Save</button></div></form>`, `<select data-switch style="width:200px">${me!.teams.map((t) => `<option value="${t.id}" ${t.id === me!.team.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select><button class="btn small" data-new-team>+ New team</button>`)
    + card('Members', table(['Name', 'Email', 'Role', ''], members.map((m: any) => `<tr><td>${esc(m.name)}</td><td class="dim">${esc(m.email)}</td><td><select data-role="${m.id}" style="width:120px">${['member', 'admin', 'owner'].map((r) => `<option ${m.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></td><td>${m.id !== me!.user.id ? `<button class="btn small danger" data-remove="${m.id}">Remove</button>` : ''}</td></tr>`)), '<button class="btn small primary" data-add-member>+ Add member</button>') });
  bindForm('#cfg', (d) => ui('PATCH', '/team', d));
  $('[data-switch]').addEventListener('change', (e) => void act(() => ui('POST', '/teams/switch', { team_id: Number((e.target as HTMLSelectElement).value) })).then(() => { me = null; go('/'); }));
  $('[data-new-team]').addEventListener('click', () => modal('New team', fields([{ name: 'name', label: 'Name', full: true }]), async (f) => { const ok = await act(() => ui('POST', '/teams', formData(f)), 'Team created.'); if (ok) { me = null; go('/'); } return ok; }));
  $('[data-add-member]').addEventListener('click', () => modal('Add member', fields([{ name: 'email', label: 'Email', type: 'email' }, { name: 'name', label: 'Name (new users)' }, { name: 'password', label: 'Initial password (new users)', type: 'password' }, { name: 'role', label: 'Role', type: 'select', options: [['member', 'Member'], ['admin', 'Admin'], ['owner', 'Owner']] }]), async (f) => { const ok = await act(() => ui('POST', '/team/members', formData(f)), 'Member added.'); if (ok) void render(); return ok; }));
  app.querySelectorAll('[data-role]').forEach((s) => s.addEventListener('change', () => void act(() => ui('PATCH', `/team/members/${(s as HTMLElement).dataset.role}`, { role: (s as HTMLSelectElement).value }), 'Role changed.')));
  app.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => confirmModal('Remove member', 'Remove this member from the team?', 'Remove', async () => { await ui('DELETE', `/team/members/${(b as HTMLElement).dataset.remove}`); void render(); })));
}

async function notificationsPage(): Promise<void> {
  const n = await ui('GET', '/notifications');
  shell({ title: 'Notifications', content: card('Channels', `<form id="cfg" class="stack"><div class="form">${fields([{ name: 'webhook_enabled', label: 'Webhook', type: 'checkbox', value: n.webhook_enabled }, { name: 'webhook_url', label: 'Webhook URL', value: n.webhook_url ?? '', full: true }, { name: 'discord_enabled', label: 'Discord', type: 'checkbox', value: n.discord_enabled }, { name: 'discord_webhook_url', label: 'Discord webhook URL', value: n.discord_webhook_url ?? '', full: true }, { name: 'slack_enabled', label: 'Slack', type: 'checkbox', value: n.slack_enabled }, { name: 'slack_webhook_url', label: 'Slack webhook URL', value: n.slack_webhook_url ?? '', full: true }])}</div><h3>Events</h3><div class="form">${fields([{ name: 'deployment_success', label: 'Deployment succeeded', type: 'checkbox', value: n.deployment_success }, { name: 'deployment_failure', label: 'Deployment failed', type: 'checkbox', value: n.deployment_failure }, { name: 'status_change', label: 'Container stopped', type: 'checkbox', value: n.status_change }, { name: 'backup_success', label: 'Backup succeeded', type: 'checkbox', value: n.backup_success }, { name: 'backup_failure', label: 'Backup failed', type: 'checkbox', value: n.backup_failure }])}</div><div class="row"><button class="btn primary">Save</button><button type="button" class="btn" data-test>Send test</button></div></form>`) });
  bindForm('#cfg', (d) => ui('PATCH', '/notifications', d));
  $('[data-test]').addEventListener('click', () => void act(async () => { const r = await ui('POST', '/notifications/test'); toast(r.length ? r.map((x: any) => `${x.channel}: ${x.ok ? 'sent' : 'failed'}`).join(', ') : 'No channel enabled.', 'ok'); }));
}

async function resourceRedirect(type: string, uuid: string): Promise<void> {
  const path = type === 'application' ? `/applications/${uuid}` : type === 'database' ? `/databases/${uuid}` : `/services/${uuid}`;
  const r = await api('GET', path);
  const env = r.environment_uuid ? { env: r.environment_uuid, project: r.project_uuid } : null;
  if (env) { history.replaceState({}, '', `/project/${env.project}/environment/${env.env}/${type}/${uuid}`); return render(); }
  const envs = await api('GET', '/projects');
  for (const p of envs) {
    const full = await api('GET', `/projects/${p.uuid}`);
    for (const e of full.environments) {
      const res = await api('GET', `/projects/${p.uuid}/${e.uuid}`);
      if ([...res.databases, ...res.services].some((x: any) => x.uuid === uuid)) { history.replaceState({}, '', `/project/${p.uuid}/environment/${e.uuid}/${type}/${uuid}`); return render(); }
    }
  }
}

// ---------- router

async function render(soft = false): Promise<void> {
  if (!soft) { for (const c of cleanup.splice(0)) c(); } else { for (const c of cleanup.splice(0)) c(); }
  const path = location.pathname.replace(/\/+$/, '') || '/';
  try {
    if (!me) {
      const state = await ui('GET', '/state');
      if (state.needs_registration && state.registration_open === false) {
        app.innerHTML = '<div class="auth"><div class="card"><div class="head"><h2>Coolimac is not set up yet</h2></div><div class="well stack"><p style="margin:0">The first account can only be created from a browser on the Mac that runs Coolimac.</p></div></div></div>';
        return;
      }
      if (state.needs_registration) return authPage(true);
      if (!state.user) return authPage(false);
      me = await ui('GET', '/me');
      connectEvents();
    }
    const seg = path.split('/').filter(Boolean);
    if (path === '/' && me && !me.machine) return await tryPage();
    if (path === '/') return await dashboard();
    if (path === '/projects') return await projectsPage();
    if (path === '/try') return await tryPage();
    if (path === '/videos') return await videosPage();
    if (seg[0] === 'project' && seg.length === 2) return await projectPage(seg[1]!);
    if (seg[0] === 'project' && seg[2] === 'environment' && seg.length === 4) return await environmentPage(seg[1]!, seg[3]!);
    if (seg[0] === 'project' && seg[4] === 'new') return await newResourcePage(seg[1]!, seg[3]!);
    if (seg[0] === 'project' && seg[4] === 'application') return await applicationPage(seg[1]!, seg[3]!, seg[5]!, seg[6] ?? 'configuration', seg[7]);
    if (seg[0] === 'project' && seg[4] === 'database') return await databasePage(seg[1]!, seg[3]!, seg[5]!, seg[6] ?? 'configuration');
    if (seg[0] === 'project' && seg[4] === 'service') return await servicePage(seg[1]!, seg[3]!, seg[5]!, seg[6] ?? 'configuration');
    if (seg[0] === 'resource') return await resourceRedirect(seg[1]!, seg[2]!);
    if (path === '/servers') return await serversPage();
    if (path === '/servers/new') return await newServerPage();
    if (seg[0] === 'server') return await serverPage(seg[1]!, seg[2] ?? 'general');
    if (path === '/deployments') return await deploymentsPage();
    if (path === '/terminal') return await terminalPage();
    if (seg[0] === 'security') return await securityPage(seg[1] ?? 'private-key');
    if (path === '/settings') return await settingsPage();
    if (path === '/team') return await teamPage();
    if (path === '/notifications') return await notificationsPage();
    shell({ title: 'Not found', content: '<div class="empty">This page does not exist.</div>' });
  } catch (e) {
    if ((e as { status?: number }).status === 401) { me = null; return authPage(false); }
    shell({ title: 'Error', content: `<div class="empty">${esc(e instanceof Error ? e.message : String(e))}</div>` });
  }
}

void render();
