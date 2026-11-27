// Checks "Try a repo" against a running instance: tries each repository through the page's own endpoints,
// waits for it to settle, and fetches what it serves.
//   COOLIFY_ROOT_EMAIL=… COOLIFY_ROOT_PASSWORD=… node scripts/try-check.ts http://127.0.0.1:<port> <repo> [<repo>…]
// The account is the instance's own (the same two variables create it on a fresh instance).
const [base = '', ...repos] = process.argv.slice(2);
const email = process.env.COOLIFY_ROOT_EMAIL ?? '';
const password = process.env.COOLIFY_ROOT_PASSWORD ?? '';
if (!base || !repos.length || !email || !password) { console.error('usage: COOLIFY_ROOT_EMAIL=… COOLIFY_ROOT_PASSWORD=… node scripts/try-check.ts <base-url> <repo> [<repo>…]'); process.exit(2); }

let cookie = '';
async function ui(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const send = () => fetch(base + path, { method, headers: { 'x-coolify-ui': '1', 'content-type': 'application/json', cookie, connection: 'close' }, body: body ? JSON.stringify(body) : undefined });
  const r = await send().catch(send);
  const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]!;
  const t = await r.text(); let json: any = t; try { json = JSON.parse(t); } catch { /* text */ }
  return { status: r.status, json };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const signedIn = await ui('POST', '/ui/login', { email, password });
if (signedIn.status !== 200) { console.error(`could not sign in: ${signedIn.status}`); process.exit(1); }
for (const repo of repos) {
  const t0 = Date.now();
  const started = await ui('POST', '/ui/trials', { url: repo });
  if (started.status !== 201) { console.log(`${repo}\n   refused: ${started.status} ${started.json.message}`); continue; }
  let t = started.json;
  for (let i = 0; i < 700 && t.state === 'building'; i++) { await sleep(1000); t = (await ui('GET', '/ui/trials')).json.find((x: any) => x.uuid === started.json.uuid); }
  console.log(`${repo}\n   ${t.state} in ${Math.round((Date.now() - t0) / 1000)}s | licence ${t.licence ?? 'none'} | ${t.why ?? ''}${t.note ? `\n   note: ${t.note}` : ''}`);
  for (const u of t.urls as string[]) {
    let line = '';
    for (let i = 0; i < 10 && !line; i++) {
      try { const r = await fetch(u, { headers: { connection: 'close' } }); line = `${r.status} ${(await r.text()).replace(/\s+/g, ' ').slice(0, 70)}`; } catch { await sleep(1000); }
    }
    console.log(`   ${u} -> ${line || 'no answer'}`);
  }
}
