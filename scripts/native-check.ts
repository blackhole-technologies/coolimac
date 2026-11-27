// Checks running a repository directly on this Mac, with no sign-in and no app: it calls the same functions
// "Try a repo" uses (src/native.ts) and fetches what the repository serves.
//   node scripts/native-check.ts <work-folder> <owner/repo[@branch]> [<owner/repo[@branch]>…]
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { answers, chooseNativePlan, download, lastLines, servePage, startNode, stopRun } from '../src/native.ts';

const [work = '', ...repos] = process.argv.slice(2);
if (!work || !repos.length) { console.error('usage: node scripts/native-check.ts <work-folder> <owner/repo[@branch]>…'); process.exit(2); }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const first = async (url: string): Promise<string> => { const r = await fetch(url, { headers: { connection: 'close' } }); return `${r.status} ${(await r.text()).replace(/\s+/g, ' ').slice(0, 70)}`; };

for (const spec of repos) {
  const [name = '', branchGiven] = spec.split('@');
  const [owner = '', repo = ''] = name.split('/');
  const t0 = Date.now();
  const secs = () => `${Math.round((Date.now() - t0) / 1000)}s`;
  try {
    const branch = branchGiven ?? ((await (await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers: { 'user-agent': 'coolify-macos' } })).json()) as { default_branch: string }).default_branch;
    const dir = join(work, `${owner}__${repo}`.toLowerCase());
    if (existsSync(dir)) { console.log(`${name}\n   skipped: ${dir} already exists`); continue; }
    mkdirSync(dir, { recursive: true });
    await download(owner, repo, branch, dir);
    const files = readdirSync(join(dir, 'src'), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
    const plan = chooseNativePlan(files);
    if ('cannot' in plan) { console.log(`${name}\n   cannot run: ${plan.cannot}`); continue; }
    if (plan.kind === 'page') {
      const { server, port } = await servePage(join(dir, 'src'));
      console.log(`${name}\n   page, running in ${secs()}\n   http://127.0.0.1:${port}/ -> ${await first(`http://127.0.0.1:${port}/`)}`);
      server.close();
      continue;
    }
    const run = await startNode(dir);
    let exited: number | null | undefined;
    run.child.on('exit', (c) => { exited = c; });
    let up = false;
    for (let i = 0; i < 600 && !up && exited === undefined; i++) { up = await answers(run.port); if (!up) await sleep(1000); }
    if (up) console.log(`${name}\n   Node program, sealed, running in ${secs()}\n   http://127.0.0.1:${run.port}/ -> ${await first(`http://127.0.0.1:${run.port}/`)}`);
    else console.log(`${name}\n   Node program, sealed, did not open a page (exit ${exited ?? 'none'}) after ${secs()}\n   last output: ${lastLines(run.log, 4)}`);
    stopRun(run);
  } catch (e) {
    console.log(`${name}\n   failed after ${secs()}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
process.exit(0);
