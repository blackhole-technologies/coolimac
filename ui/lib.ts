// UI helpers: escaping, requests, toasts, icons, badges, modals, charts.

export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

export class RequestError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

async function request(method: string, url: string, body?: unknown): Promise<any> {
  const r = await fetch(url, { method, headers: { 'x-coolify-ui': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const text = await r.text();
  let data: any = text;
  try { data = text ? JSON.parse(text) : null; } catch { /* plain text */ }
  if (!r.ok) throw new RequestError(r.status, (data && data.message) || text || `HTTP ${r.status}`);
  return data;
}

export const api = (method: string, path: string, body?: unknown): Promise<any> => request(method, `/api/v1${path}`, body);
export const ui = (method: string, path: string, body?: unknown): Promise<any> => request(method, `/ui${path}`, body);

export function toast(message: string, kind: 'ok' | 'err' | '' = ''): void {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  host.appendChild(el);
  let left = 4000; let last = Date.now(); let paused = false;
  el.addEventListener('mouseenter', () => { paused = true; });
  el.addEventListener('mouseleave', () => { paused = false; last = Date.now(); });
  const t = setInterval(() => {
    if (!paused) { left -= Date.now() - last; }
    last = Date.now();
    if (left <= 0) { clearInterval(t); el.remove(); }
  }, 200);
}

export async function act(fn: () => Promise<unknown>, ok?: string): Promise<boolean> {
  try { await fn(); if (ok) toast(ok, 'ok'); return true; } catch (e) { toast(e instanceof Error ? e.message : String(e), 'err'); return false; }
}

const ICONS: Record<string, string> = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  projects: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  servers: '<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  deploy: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
  security: '<path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3.6 15H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.7 4V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21a2 2 0 0 0 4 0"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  app: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 12h8M12 8v8"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  service: '<path d="M12 2 3 7v10l9 5 9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/>',
  logs: '<path d="M4 6h16M4 10h16M4 14h10M4 18h7"/>',
  chart: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  vars: '<path d="M7 4C5 4 5 6 5 8s-2 4-2 4 2 2 2 4 0 4 2 4M17 4c2 0 2 2 2 4s2 4 2 4-2 2-2 4 0 4-2 4"/>',
  disk: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 16h.01M3 12h18"/>',
  heart: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
  git: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M6 8.5v7M8.5 6H13a3 3 0 0 1 3 3v6.5"/>',
  undo: '<path d="M3 10h11a6 6 0 0 1 0 12h-3"/><path d="m7 6-4 4 4 4"/>',
  cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 1v4M15 1v4M9 19v4M15 19v4M1 9h4M1 15h4M19 9h4M19 15h4"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  danger: '<path d="M12 3 2 21h20zM12 10v5M12 18h.01"/>',
  network: '<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M12 7.5v4M12 11.5 6 17M12 11.5l6 5.5"/>',
  proxy: '<path d="M4 12h16M14 6l6 6-6 6M10 6 4 12l6 6"/>',
  backup: '<path d="M4 4v6h6"/><path d="M4.5 15a8 8 0 1 0 1.5-8.5L4 10"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
};

export function icon(name: string): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ICONS.app}</svg>`;
}

export function badge(status: string | null | undefined): string {
  const s = String(status ?? 'unknown');
  const base = s.split(':')[0]!;
  let cls = '';
  if (['running', 'finished', 'healthy', 'success'].includes(base)) cls = s.includes('unhealthy') ? 'warn' : 'ok';
  else if (['failed', 'exited', 'dead', 'error', 'cancelled-by-user'].includes(base)) cls = 'err';
  else if (['in_progress', 'queued', 'starting', 'restarting', 'removing', 'created', 'running'].includes(base)) cls = 'busy';
  else if (base === 'degraded') cls = 'warn';
  const label = s.replace(/:unknown$/, '').replace(':', ' (') + (s.includes(':') && !s.endsWith(':unknown') ? ')' : '');
  return `<span class="badge ${cls}"><i></i>${esc(label.replace(/_/g, ' '))}</span>`;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function duration(a: string | null | undefined, b: string | null | undefined): string {
  if (!a) return '';
  const s = Math.max(0, ((b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime()) / 1000);
  return s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

export interface Field { name: string; label: string; type?: 'text' | 'number' | 'password' | 'textarea' | 'select' | 'checkbox' | 'email'; value?: unknown; options?: Array<[string, string]>; hint?: string; full?: boolean; placeholder?: string; readonly?: boolean; }

export function fields(list: Field[]): string {
  return list.map((f) => {
    const cls = f.full || f.type === 'textarea' ? 'f full' : 'f';
    const ro = f.readonly ? ' readonly' : '';
    if (f.type === 'checkbox') return `<label class="c ${f.full ? 'full' : ''}"><input type="checkbox" name="${esc(f.name)}" ${f.value ? 'checked' : ''}${f.readonly ? ' disabled' : ''}> ${esc(f.label)}${f.hint ? `<span class="hint">&nbsp;${esc(f.hint)}</span>` : ''}</label>`;
    let input: string;
    if (f.type === 'textarea') input = `<textarea name="${esc(f.name)}" placeholder="${esc(f.placeholder ?? '')}"${ro}>${esc(f.value ?? '')}</textarea>`;
    else if (f.type === 'select') input = `<select name="${esc(f.name)}"${ro}>${(f.options ?? []).map(([v, l]) => `<option value="${esc(v)}" ${String(f.value) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    else input = `<input name="${esc(f.name)}" type="${f.type ?? 'text'}" value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder ?? '')}"${ro}>`;
    return `<label class="${cls}"><span>${esc(f.label)}</span>${input}${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ''}</label>`;
  }).join('');
}

export function formData(form: HTMLFormElement, spec?: Field[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const el of Array.from(form.elements) as Array<HTMLInputElement>) {
    if (!el.name) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'number') out[el.name] = el.value === '' ? null : Number(el.value);
    else out[el.name] = el.value;
  }
  void spec;
  return out;
}

export function modal(title: string, body: string, onSubmit: (form: HTMLFormElement) => Promise<boolean | void>, submitLabel = 'Save'): void {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<form class="card modal"><div class="head"><h2>${esc(title)}</h2></div><div class="well stack"><div class="form">${body}</div><div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${esc(submitLabel)}</button></div></div></form>`;
  document.body.appendChild(ov);
  const form = ov.querySelector('form')!;
  const close = () => ov.remove();
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  ov.querySelector('[data-close]')!.addEventListener('click', close);
  form.addEventListener('submit', async (e) => { e.preventDefault(); const r = await onSubmit(form); if (r !== false) close(); });
  (form.querySelector('input,textarea,select') as HTMLElement | null)?.focus();
}

export function confirmModal(title: string, text: string, label: string, fn: () => Promise<unknown>): void {
  modal(title, `<p class="full dim" style="margin:0">${esc(text)}</p>`, async () => act(fn), label);
}

/** 240px area chart with UTC axis and 20% headroom (DES). */
export function areaChart(points: Array<{ t: number; v: number }>, unit: string, max?: number): string {
  const W = 800; const H = 240; const pad = { l: 44, r: 10, t: 10, b: 24 };
  if (points.length < 2) return '<div class="empty" style="min-height:240px">Collecting samples. Metrics appear after a minute.</div>';
  const t0 = points[0]!.t; const t1 = points[points.length - 1]!.t;
  const vmax = max ?? Math.max(1, ...points.map((p) => p.v)) * 1.2;
  const x = (t: number) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - pad.l - pad.r);
  const y = (v: number) => H - pad.b - (v / vmax) * (H - pad.t - pad.b);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const area = `${line}L${x(t1).toFixed(1)},${H - pad.b}L${x(t0).toFixed(1)},${H - pad.b}Z`;
  const ticks = [0, 0.5, 1].map((f) => vmax * f);
  const times = [t0, (t0 + t1) / 2, t1].map((t) => new Date(t).toISOString().slice(11, 16) + ' UTC');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${ticks.map((v) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/><text x="4" y="${y(v) + 3}">${v.toFixed(v < 10 ? 1 : 0)}${unit}</text>`).join('')}<path class="area" d="${area}"/><path class="line" d="${line}"/>${times.map((t, i) => `<text x="${[pad.l, W / 2 - 20, W - pad.r - 60][i]}" y="${H - 6}">${t}</text>`).join('')}</svg>`;
}
