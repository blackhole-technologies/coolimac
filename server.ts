// Coolify for macOS: the control plane (store, queue, API, UI) in one foreground process (R-33).
// Listens on $PORT. The project's assigned port is 8389 (~/.claude/skills/port-manager/registry.tsv); unset → an OS-chosen port.
import { boot } from './src/bootstrap.ts';
import { defaultDataDir, ctx } from './src/context.ts';
import { createApp } from './src/web.ts';
import { startLoops, stopLoops } from './src/status.ts';
import { registerRootUser } from './src/teams.ts';
import { localhostServer, validateServer } from './src/servers.ts';
import { startDoors, stopDoors } from './src/doors.ts';
import { machineEnabled, startSealWatch } from './src/machine.ts';
import { settleTrialsAtStart, stopAllTrials } from './src/tryrepo.ts';
import { stopRelay } from './src/relay.ts';

const dataDir = process.env.COOLIFY_DATA ?? defaultDataDir();
const host = process.env.HOST ?? '127.0.0.1';
const port = process.env.PORT ? Number(process.env.PORT) : 0;

const app = createApp();
// Listen first so /api/health can answer 503 while storage migrations run (R-27).
app.listen(port, host, () => {
  const addr = app.address();
  const actual = typeof addr === 'object' && addr ? addr.port : port;
  boot({ dataDir });
  if (process.env.COOLIFY_ROOT_EMAIL && process.env.COOLIFY_ROOT_PASSWORD && ctx().store.all('users').length === 0) {
    registerRootUser(process.env.COOLIFY_ROOT_NAME ?? 'Owner', process.env.COOLIFY_ROOT_EMAIL, process.env.COOLIFY_ROOT_PASSWORD);
  }
  // Bring the engine machine up in the background; the UI answers meanwhile and the server page shows the result.
  settleTrialsAtStart();
  if (machineEnabled()) void validateServer(localhostServer()).then((v) => { console.log(`Engine: ${v.logs.replace(/\n/g, ' ')}`); startDoors(localhostServer); startSealWatch(); });
  else console.log('No Linux machine: repos run directly on this Mac, sealed by macOS.');
  if (process.env.COOLIFY_NO_LOOPS !== '1') startLoops();
  console.log(`Coolimac listening on http://${host}:${actual}/ (data: ${dataDir})`);
});

function shutdown(): void {
  stopLoops();
  stopDoors();
  stopAllTrials();
  stopRelay();
  app.close();
  try { ctx().store.close(); } catch { /* not booted */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
