// The code reader as a program of its own, so the Mac app reads a repository's code with the very same rules, the
// same memory format and the same questions to the AI as the web app, from one copy of the code:
//   node read.ts --data <folder> --trial <folder> --project <folder> --covers own|installed [--repo owner/name] [--description text] [--ai on|off]
// It prints the card (reader/index.ts: Card) as JSON on standard output. The reading of the files themselves still
// runs inside a seal made for the trial's folder.
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { asker, claudePath } from './ai.ts';
import { cardLines, readCode } from './index.ts';

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const need = (name: string): string => { const v = arg(name); if (!v) { process.stderr.write(`missing ${name}\n`); process.exit(2); } return v; };

const data = need('--data');
const trialDir = realpathSync(need('--trial'));
const project = realpathSync(need('--project'));
const covers = arg('--covers') === 'installed' ? 'installed' : 'own';
// Under the test runner the real Claude is never asked; a stand-in can be named with COOLIMAC_CLAUDE.
const ai = arg('--ai') !== 'off' && claudePath() !== null && !((process.env.NODE_TEST_CONTEXT || process.env.COOLIMAC_GITHUB_API) && !process.env.COOLIMAC_CLAUDE);
try {
  const card = await readCode({ dataDir: data, trialDir, project, covers, repo: arg('--repo') ? { name: arg('--repo')!, description: arg('--description') ?? null } : undefined, ai, ask: asker(join(data, 'reader', 'asking')) });
  process.stdout.write(JSON.stringify({ ...card, lines: cardLines(card) }), () => process.exit(0));
} catch (e) {
  process.stderr.write(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
