// The code reader's first layer as a program of its own, so the app can run it inside a trial's seal and off its
// own thread:   node src/reader/cli.ts   (the options arrive as JSON on standard input, the result leaves as JSON
// on standard output). It reads files strangers wrote; under the seal it can read nothing outside the trial.
import { scan, type ScanOptions } from './scan.ts';

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => { input += chunk; });
process.stdin.on('end', () => {
  try {
    const result = scan(JSON.parse(input) as ScanOptions);
    process.stdout.write(JSON.stringify(result), () => process.exit(0));
  } catch (e) {
    process.stderr.write(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
});
