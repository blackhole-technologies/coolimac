// The limits a repository's programs run under, besides the seal: macOS's sandbox says what a program may touch,
// not how much of the Mac it may use, so these are set here (added 28 November 2026, from the audit of that day).
//
// - Processor: its programs run at a lower priority (`nice`), so the person's own programs come first. This does
//   not cap how much of the processor it uses when nothing else wants it.
// - Processes: it may start only so many processes at once (`ulimit -u`), so a program that starts processes
//   without end is refused more of them instead of filling the Mac's table of processes. macOS counts every
//   process of the person's account against this, so the cap is what is running now plus a margin.
// - File size: no single file it writes may be larger than a limit (`ulimit -f`).
// - Disk: the trial's folder is measured every so often, and its programs are stopped when it is larger than a limit.
// - Memory: the memory of everything it started is measured at the same time, while installing as well as running.
//
// Each limit can be changed by a setting of the same name in the app's environment.
import { execFile, spawnSync } from 'node:child_process';
import { memoryLimitMb, memoryMb, stopRun, type NativeRun } from './native.ts';

/** How much lower its priority is than the person's own programs (0 the same, 20 the lowest). */
export const NICENESS = 10;
const num = (name: string, fallback: number, min: number): number => { const n = Number(process.env[name]); return Number.isFinite(n) && n >= min ? n : fallback; };
/** The largest the trial's folder may grow, in megabytes. COOLIMAC_MAX_DISK_MB changes it. */
export const diskLimitMb = (): number => num('COOLIMAC_MAX_DISK_MB', 20_480, 1);
/** The largest one file may be, in megabytes. COOLIMAC_MAX_FILE_MB changes it. */
export const fileLimitMb = (): number => num('COOLIMAC_MAX_FILE_MB', 8_192, 1);
/** How many more processes than the account is running now it may start. COOLIMAC_MAX_PROCESSES changes it. */
export const processMargin = (): number => num('COOLIMAC_MAX_PROCESSES', 512, 8);
/** How often disk and memory are measured, in seconds. COOLIMAC_LIMIT_CHECK_SECONDS changes it. */
export const checkSeconds = (): number => num('COOLIMAC_LIMIT_CHECK_SECONDS', 15, 0.2);

/** The number of processes this account is running now. */
function processesNow(): number {
  const r = spawnSync('/bin/ps', ['-U', String(process.getuid?.() ?? 501), '-o', 'pid='], { encoding: 'utf8' });
  return (r.stdout ?? '').split('\n').filter((l) => l.trim()).length;
}

/** What goes in front of a sealed command so its shell, and everything it starts, carry the process and file limits. */
export function limitsPrefix(): string {
  // bash, which /bin/sh is on macOS, counts ulimit -f in blocks of 1024 bytes.
  return `ulimit -u ${processesNow() + processMargin()} 2>/dev/null; ulimit -f ${fileLimitMb() * 1024} 2>/dev/null; `;
}

/**
 * Measures a running program's folder and memory every few seconds, and stops it (writing why into its output)
 * when either is over its limit. Stops measuring when the program ends.
 */
export function guardLimits(run: NativeRun, folder: string, say: (b: Buffer) => void): void {
  let busy = false; let done = false;
  const stop = (why: string): void => { if (done) return; done = true; clearInterval(timer); say(Buffer.from(`\nCoolimac stopped it: ${why}\n`)); stopRun(run); };
  const timer = setInterval(() => {
    if (busy || done) return;
    busy = true;
    const mem = memoryMb(run);
    if (mem > memoryLimitMb()) { busy = false; stop(`it was using ${mem} MB of memory, more than the ${memoryLimitMb()} MB one trial may use.`); return; }
    execFile('/usr/bin/du', ['-sk', folder], { timeout: 60_000 }, (_e, out) => {
      busy = false;
      const mb = Math.round(Number(String(out ?? '').split('\t')[0]) / 1024);
      if (Number.isFinite(mb) && mb > diskLimitMb()) stop(`its folder grew to ${mb} MB, more than the ${diskLimitMb()} MB one trial may use.`);
    });
  }, checkSeconds() * 1000);
  timer.unref();
  run.child.on('exit', () => { done = true; clearInterval(timer); });
}
