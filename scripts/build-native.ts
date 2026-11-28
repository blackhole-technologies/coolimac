// Builds the native Mac app: compiles native/ with Swift and wraps the program as native/build/Coolimac.app.
//   node scripts/build-native.ts
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { build } from 'esbuild';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../native/', import.meta.url));
const run = (file: string, args: string[]): void => { execFileSync(file, args, { cwd: root, stdio: 'inherit' }); };

run('/usr/bin/swift', ['build', '-c', 'release']);

const app = join(root, 'build', 'Coolimac.app');
const macos = join(app, 'Contents', 'MacOS');
mkdirSync(macos, { recursive: true });
copyFileSync(join(root, '.build', 'release', 'Coolimac'), join(macos, 'Coolimac'));
chmodSync(join(macos, 'Coolimac'), 0o755);
writeFileSync(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Coolimac</string>
  <key>CFBundleDisplayName</key><string>Coolimac</string>
  <key>CFBundleIdentifier</key><string>local.coolimac</string>
  <key>CFBundleExecutable</key><string>Coolimac</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSAppTransportSecurity</key>
  <dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
`);
// The browser-tab server (src/tab/server.ts), built into the app as one file, with the esbuild program it uses.
const tab = join(app, 'Contents', 'Resources', 'tab');
const project = fileURLToPath(new URL('..', import.meta.url));
mkdirSync(join(tab, 'node_modules', '@esbuild'), { recursive: true });
await build({ entryPoints: [join(project, 'src', 'tab', 'server.ts')], outfile: join(tab, 'server.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node22', external: ['esbuild'], logLevel: 'error' });
writeFileSync(join(tab, 'package.json'), '{"type":"module","private":true}\n');
cpSync(join(project, 'node_modules', 'esbuild'), join(tab, 'node_modules', 'esbuild'), { recursive: true, dereference: true });
cpSync(join(project, 'node_modules', '@esbuild', 'darwin-arm64'), join(tab, 'node_modules', '@esbuild', 'darwin-arm64'), { recursive: true, dereference: true });

// The code reader (src/reader/), built into the app as two files: the reading itself, and the program that reads
// the files under the seal. Reader.swift calls the first; the first runs the second inside the trial's seal.
const reader = join(app, 'Contents', 'Resources', 'reader');
mkdirSync(reader, { recursive: true });
const needsRequire = { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' };
await build({ entryPoints: [join(project, 'src', 'reader', 'read.ts')], outfile: join(reader, 'read.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'error', banner: needsRequire });
await build({ entryPoints: [join(project, 'src', 'reader', 'cli.ts')], outfile: join(reader, 'scan.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'error', banner: needsRequire });
// The two decisions the app asks of the web app's own flow (src/guard-cli.ts): pnpm in place of npm, and repair.
await build({ entryPoints: [join(project, 'src', 'guard-cli.ts')], outfile: join(reader, 'guard.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'error', banner: needsRequire });
// The bridge that lets a repository the person allows use their Claude (src/bridge/), as a program of its own.
await build({ entryPoints: [join(project, 'src', 'bridge', 'main.ts')], outfile: join(reader, 'bridge.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'error', banner: needsRequire });
// The reader's code looks for the app's version one folder above itself.
writeFileSync(join(app, 'Contents', 'Resources', 'package.json'), '{"name":"coolimac","version":"0.1.0","type":"module","private":true}\n');

// The Monaco editor (the editor the owner's compiler project uses) for the app's Files and Write code windows:
// its files, and one small page that hosts it and talks to the app.
const monaco = join(app, 'Contents', 'Resources', 'monaco');
cpSync(join(project, 'node_modules', 'monaco-editor', 'min', 'vs'), join(monaco, 'vs'), { recursive: true });
writeFileSync(join(monaco, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><style>html,body,#e{margin:0;height:100%;overflow:hidden}</style></head><body><div id="e"></div>
<script src="vs/loader.js"></script><script>
let editor = null, pending = null, quiet = false;
function setText(text, language) {
  if (!editor) { pending = [text, language]; return; }
  quiet = true; monaco.editor.setModelLanguage(editor.getModel(), language || 'plaintext'); if (editor.getValue() !== text) editor.setValue(text); quiet = false;
}
require.config({ paths: { vs: 'vs' } });
require(['vs/editor/editor.main'], () => {
  editor = monaco.editor.create(document.getElementById('e'), { value: '', language: 'plaintext', automaticLayout: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'vs-dark' : 'vs' });
  editor.onDidChangeModelContent(() => { if (!quiet) webkit.messageHandlers.changed.postMessage(editor.getValue()); });
  if (pending) setText(pending[0], pending[1]);
  webkit.messageHandlers.changed.postMessage('\\u0000ready');
});
</script></body></html>
`);

// Signed for this Mac only ("ad hoc"), which is what lets macOS run it from here.
run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app]);
console.log(`Built ${app}`);
