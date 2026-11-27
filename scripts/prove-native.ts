// The native Mac app, end to end, in its real window:
//   node scripts/prove-native.ts
// It builds the app, starts a stand-in for GitHub serving the projects in examples/, and starts the app with
// `--prove`: the app opens its window and takes each example from a pasted address to a running page or a tool it
// types to, keeps a copy, stops and removes them, checking each step itself (native/Sources/Coolimac/Proof.swift).
// Pictures of the window at each step are saved in docs/proof/.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeGitHub } from './fake-github.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const shots = join(root, 'docs', 'proof');
mkdirSync(shots, { recursive: true });
execFileSync(process.execPath, [join(root, 'scripts', 'build-native.ts')], { stdio: ['ignore', 'ignore', 'inherit'] });
const github = await startFakeGitHub();
const app = join(root, 'native', 'build', 'Coolimac.app', 'Contents', 'MacOS', 'Coolimac');
const child = spawn(app, ['--prove', shots], {
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, COOLIMAC_GITHUB_API: `http://127.0.0.1:${github.port}`, COOLIMAC_GITHUB_DOWNLOADS: `http://127.0.0.1:${github.port}`, COOLIMAC_NODE_DIR: dirname(process.execPath) },
});
const timer = setTimeout(() => { console.log('FAIL the app did not finish within 20 minutes'); child.kill('SIGKILL'); }, 20 * 60 * 1000);
child.on('exit', (code) => { clearTimeout(timer); github.close(); process.exit(code ?? 1); });
