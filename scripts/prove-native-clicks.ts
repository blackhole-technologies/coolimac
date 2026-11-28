// The native Mac app, by its own buttons: the app is started normally and macOS's accessibility interface is used
// from outside to do what a person's hands would: fill the address box, press Run, read what the window shows,
// press Stop, type a command to a tool, press Remove.
//   node scripts/prove-native-clicks.ts
// It needs the terminal to be allowed to control the computer (System Settings, Privacy & Security, Accessibility).
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeGitHub } from './fake-github.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const app = join(root, 'native', 'build', 'Coolimac.app', 'Contents', 'MacOS', 'Coolimac');
if (!existsSync(app)) execFileSync(process.execPath, [join(root, 'scripts', 'build-native.ts')], { stdio: ['ignore', 'ignore', 'inherit'] });
let failures = 0;
const check = (c: unknown, what: string): void => { console.log(`${c ? 'PASS' : 'FAIL'} ${what}`); if (!c) failures++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const trials = join(homedir(), 'Library', 'Application Support', 'Coolimac', 'trials');
const folders = (): number => existsSync(trials) ? readdirSync(trials).length : 0;

// One AppleScript does every action: it walks the window's controls and finds one by the name the app gives it.
const WALK = `
on findControl(wanted)
  tell application "System Events" to tell process "Coolimac"
    set todo to {UI element 1 of window 1}
    set n to 0
    repeat while (count of todo) > 0 and n < 600
      set e to item 1 of todo
      set todo to rest of todo
      set n to n + 1
      try
        if (value of attribute "AXIdentifier" of e) is wanted then return e
      end try
      try
        set todo to todo & (UI elements of e)
      end try
    end repeat
  end tell
  return missing value
end findControl
`;
function osa(body: string, args: string[] = []): string {
  try { return execFileSync('/usr/bin/osascript', ['-e', `${WALK}\non run argv\n${body}\nend run`, ...args], { encoding: 'utf8', timeout: 60000 }).trim(); } catch (e: any) { return `error: ${String(e.stderr ?? e.message).trim().split('\n').pop()}`; }
}
const setField = (id: string, text: string): string => osa(`set c to findControl(item 1 of argv)\nif c is missing value then return "missing"\ntell application "System Events"\nset frontmost of process "Coolimac" to true\nset focused of c to true\ndelay 0.3\nset value of c to (item 2 of argv)\nend tell\nreturn "ok"`, [id, text]);
const press = (id: string): string => osa(`set c to findControl(item 1 of argv)\nif c is missing value then return "missing"\ntell application "System Events"\nif not (enabled of c) then return "disabled"\nclick c\nend tell\nreturn "ok"`, [id]);
const enabled = (id: string): string => osa(`set c to findControl(item 1 of argv)\nif c is missing value then return "missing"\ntell application "System Events" to return (enabled of c) as text`, [id]);
/** Every piece of text the window shows, in order, the page inside it included. */
const windowText = (): string => osa(`tell application "System Events" to tell process "Coolimac"
  set found to ""
  set todo to {UI element 1 of window 1}
  set n to 0
  repeat while (count of todo) > 0 and n < 800
    set e to item 1 of todo
    set todo to rest of todo
    set n to n + 1
    try
      if role of e is "AXStaticText" then set found to found & (value of e as text) & " | "
    end try
    try
      set todo to todo & (UI elements of e)
    end try
  end repeat
  return found
end tell`);
async function until(what: (text: string) => boolean, seconds: number): Promise<string> {
  let text = '';
  for (let i = 0; i < seconds; i++) { text = windowText(); if (what(text)) return text; await sleep(1000); }
  return text;
}

const github = await startFakeGitHub();
const child = spawn(app, [], { stdio: 'ignore', env: { ...process.env, COOLIMAC_GITHUB_API: `http://127.0.0.1:${github.port}`, COOLIMAC_GITHUB_DOWNLOADS: `http://127.0.0.1:${github.port}`, COOLIMAC_NODE_DIR: dirname(process.execPath) } });
try {
  let text = await until((t) => t.includes('Paste a GitHub address above'), 20);
  check(text.includes('Paste a GitHub address above') && text.includes('Docker is used only for a Postgres or MySQL database'), 'the app opened; its window reads "Paste a public GitHub repository…" and "Paste a GitHub address above and press Run."');

  check(setField('address', 'this is not a repository') === 'ok' && (await sleep(500), enabled('run')) === 'false', 'with "this is not a repository" in the address box, the Run button is not pressable');

  check(setField('address', 'https://github.com/examples/node-site') === 'ok' && (await sleep(500), enabled('run')) === 'true', 'with a GitHub address in the box, the Run button becomes pressable');
  check(press('run') === 'ok', 'pressed Run');
  text = await until((t) => t.includes('Node site example') && t.includes('Running'), 180);
  check(text.includes('examples/node-site') && text.includes('Running'), 'the list shows examples/node-site as Running');
  check(text.includes('A Node project. It is started with its own "start" script, using npm.') && text.includes('Licence: MIT'), 'the window says how it is run and shows its licence');
  check(text.includes('Node site example') && /list \/Users\s*\|\s*refused/.test(text) && /write outside its own folder\s*\|\s*refused/.test(text), 'the page inside the window is the Node site, and it reports it could not list /Users or write outside its folder');

  check(press('stop') === 'ok', 'pressed Stop');
  text = await until((t) => t.includes('Ran and stopped'), 20);
  check(text.includes('Ran and stopped') && !text.includes('Node site example'), 'the list shows it as "Ran and stopped" and the page is gone from the window');

  setField('address', 'examples/node-tool'); await sleep(500);
  check(press('run') === 'ok', 'typed examples/node-tool and pressed Run');
  text = await until((t) => t.includes('Ready: type to it') && t.includes('Installed.'), 180);
  check(text.includes('A Node command-line tool') && text.includes('Ready: type to it'), 'the list shows examples/node-tool as "Ready: type to it"');
  const typed = setField('command', 'node cli.ts Clicks'); await sleep(800);
  const sent = press('run-command');
  check(typed === 'ok' && sent === 'ok', `typed "node cli.ts Clicks" in the command box (${typed}) and pressed its Run (${sent})`);
  text = await until((t) => t.includes('Hello, Clicks, from the Node tool. list /Users: refused'), 60);
  check(text.includes('Hello, Clicks, from the Node tool. list /Users: refused'), 'the window shows the tool\'s answer: "Hello, Clicks, from the Node tool. list /Users: refused"');

  check(folders() === 2, `before removing, the app holds ${folders()} trial folders`);
  check(press('remove') === 'ok' && (await sleep(1500), press('remove')) === 'ok', 'pressed Remove on each');
  text = await until((t) => t.includes('Paste a GitHub address above'), 20);
  check(text.includes('Paste a GitHub address above') && folders() === 0, 'the list is empty again and no trial folder is left on disk');
} finally {
  execFileSync('/usr/bin/osascript', ['-e', 'quit app "Coolimac"']);
  await sleep(1500);
  if (child.exitCode === null) child.kill('SIGTERM');
  github.close();
}
console.log(failures ? `\n${failures} step(s) failed` : '\nevery step passed');
process.exit(failures ? 1 : 0);
