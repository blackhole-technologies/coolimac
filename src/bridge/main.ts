// A bridge as a program of its own, for the Mac app (Bridge in Reader.swift): it starts one bridge, prints its port
// and token as one line of JSON, and stops when the app closes its standard input (or the app ends).
//   node bridge.mjs --data <folder>
import { startBridge } from './index.ts';

const i = process.argv.indexOf('--data');
const data = i > 0 ? process.argv[i + 1] : undefined;
if (!data) { process.stderr.write('missing --data\n'); process.exit(2); }
const bridge = await startBridge(data);
process.stdout.write(`${JSON.stringify({ port: bridge.port, token: bridge.token })}\n`);
const end = (): void => { void bridge.close().finally(() => process.exit(0)); };
process.stdin.on('end', end); process.stdin.on('close', end); process.stdin.resume();
process.on('SIGTERM', end);
// The bridge alone would let the program end; it is kept running until told to stop.
setInterval(() => undefined, 1 << 30);
