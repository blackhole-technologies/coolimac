// Coolify for macOS: the control plane (store, queue, API, UI) in one foreground process (R-33).
// Listens on $PORT (no port is assigned in the registry, so nothing is hard-coded; unset → an OS-chosen port).
import { boot } from './src/bootstrap.ts';
import { defaultDataDir, ctx } from './src/context.ts';
import { createApp } from './src/web.ts';
import { startLoops, stopLoops } from './src/status.ts';
import { registerRootUser } from './src/teams.ts';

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
  if (process.env.COOLIFY_NO_LOOPS !== '1') startLoops();
  console.log(`Coolify for macOS listening on http://${host}:${actual}/ (data: ${dataDir})`);
});

function shutdown(): void {
  stopLoops();
  app.close();
  try { ctx().store.close(); } catch { /* not booted */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
