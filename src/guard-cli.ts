// Two decisions of the web app's flow as a program of its own, so the Mac app makes them with the very same code:
//   {"do":"plan","plan":{…}}      → {"plan":{…}}       npm's install swapped for pnpm's where pnpm is on this Mac (guard.ts: withPnpm)
//   {"do":"prefetch","plan":{…},"project":"…"} → {"prefetch":{"fetch":"…","finish":"…"|null} | null}   (guard.ts: prefetch)
//   {"do":"setup","plan":{…},"project":"…","hosts":[…],"granted":[…]} → {"setup":{…},"names":[…],"line":"…"}
//                                                       its setup read, and the names its space lets through (setup.ts)
//   {"do":"repair", …}            → {"cause":…, "curable":…, "change":{…} | "refused":"…" | "giveUp":"…"}
//                                                       the cause of a failed run named, and where another way could cure it,
//                                                       one changed way asked of the AI and checked (repair.ts)
// The request arrives as JSON on standard input and the answer leaves as JSON on standard output.
import { join } from 'node:path';
import { prefetch, withPnpm } from './guard.ts';
import { installed } from './native.ts';
import { asker, claudePath } from './reader/ai.ts';
import { nameCause, propose, type Way } from './repair.ts';
import { judge, seenLine, type Asked } from './reader/watch.ts';
import { olderNodePart, type RunPlan } from './detect.ts';
import { namesOf, readSetup, setupLine } from './setup.ts';

const TOOLS = ['node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'python3', 'uv', 'go', 'cargo', 'make'];
interface RepairRequest { do: 'repair'; data: string; repo: string; plan: RunPlan; log: string; ended: string; tried: Array<Way & { ended: string }>; project: string; ai: boolean }
type Request = { do: 'setup'; plan: RunPlan; project: string; hosts: string[]; granted: string[] } | { do: 'seen'; asked: Asked[]; read: string[] } | { do: 'plan'; plan: RunPlan } | { do: 'prefetch'; plan: RunPlan; project: string } | RepairRequest;

async function answer(req: Request): Promise<unknown> {
  if (req.do === 'plan') return { plan: withPnpm(req.plan) };
  if (req.do === 'setup') { const s = readSetup(req.project, req.plan, req.hosts ?? [], req.granted ?? []); return { setup: s, names: namesOf(s), line: setupLine(s) }; }
  // How to fetch its packages with their install scripts held back, and what then runs those scripts; null where that is not known to work.
  // Where a program has connected (the Mac app's own record), judged against what its reading expected.
  if (req.do === 'seen') { const s = judge(req.asked ?? [], req.read ?? []); return { ...s, line: seenLine(s) }; }
  if (req.do === 'prefetch') return { prefetch: prefetch(req.plan, req.project) };
  // What the app said of the failure is read with the log: a long build log can push its first error out of the last
  // part that is sent, while the app's own note keeps it (the Mac app's note for a failed build quotes its errors).
  const text = `${req.log}\n${req.ended ?? ''}`;
  const cause = nameCause(text, /thirty minutes/.test(req.ended));
  const out = { cause: cause.plain, curable: cause.curable, id: cause.id };
  if (!cause.curable) return out;
  // A package its build names as missing is simply added, with the project's own package tool and no AI, as the web
  // app does (guard.ts, before propose()).
  const olderNode = olderNodePart(req.plan.install ?? '') || olderNodePart(req.plan.start ?? '');
  const missing = cause.id === 'missing-package' && req.plan.stack === 'node' ? /Cannot find (?:module|package) '((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)'/.exec(text)?.[1] : undefined;
  if (missing && req.plan.install && !req.plan.install.includes(` ${missing}`)) {
    return { ...out, change: { reason: `Its build could not find the package ${missing}, which its own package list leaves out; it is added.`, install: `${req.plan.install} && ${olderNode}npm install --no-save --no-audit --no-fund ${missing}`, tools: req.plan.tools } };
  }
  // Under the test runner the real Claude is never asked; a stand-in can be named with COOLIMAC_CLAUDE.
  const ai = req.ai && claudePath() !== null && !((process.env.NODE_TEST_CONTEXT || process.env.COOLIMAC_GITHUB_API) && !process.env.COOLIMAC_CLAUDE);
  if (!ai) return { ...out, refused: 'working out another way to run it needs the AI, which is off' };
  const now: Way = { install: req.plan.install ?? null, start: req.plan.start ?? null, kind: req.plan.kind };
  const next = await propose({ repo: req.repo, stack: req.plan.stack, why: req.plan.why, now, cause, log: req.log, tools: TOOLS.filter(installed), tried: req.tried ?? [], project: req.project }, asker(join(req.data, 'reader', 'asking')));
  if ('refused' in next) return { ...out, refused: next.refused };
  if (next.proposal.giveUp) return { ...out, giveUp: next.proposal.reason };
  // An old project given an older Node keeps that Node on any changed command, as the web app does (guard.ts): without
  // it a changed command runs this Mac's newer npm on the older Node (found on Doodle3D-Transform in the Mac app).
  const older = olderNodePart(req.plan.install ?? '') || olderNodePart(req.plan.start ?? '');
  const keep = (c: string | null): string | null => (c !== null && older && !c.includes(older) ? `${older}${c}` : c);
  next.proposal.install = keep(next.proposal.install); next.proposal.start = keep(next.proposal.start);
  const way = `${next.proposal.install ?? now.install ?? ''} ${next.proposal.start ?? now.start ?? ''}`;
  const tools = [...new Set([...req.plan.tools, ...TOOLS.filter((t) => new RegExp(`(^|[\\s&|;])${t}(\\s|$)`).test(way) && installed(t))])];
  return { ...out, change: { reason: next.proposal.reason, ...(next.proposal.install ? { install: next.proposal.install } : {}), ...(next.proposal.start ? { start: next.proposal.start } : {}), ...(next.proposal.kind ? { kind: next.proposal.kind } : {}), tools } };
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => { input += chunk; });
process.stdin.on('end', () => {
  void (async () => {
    try { const out = JSON.stringify(await answer(JSON.parse(input) as Request)); process.stdout.write(out, () => process.exit(0)); }
    catch (e) { process.stderr.write(e instanceof Error ? e.message : String(e)); process.exit(1); }
  })();
});
