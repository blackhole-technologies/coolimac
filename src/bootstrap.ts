// Opens the store and seeds the instance records (R-3, R-33).
import { join } from 'node:path';
import { ctx, ensureDir, setContext } from './context.ts';
import { loadMasterKey } from './crypto.ts';
import { Store } from './store.ts';
import { createServer, settingsOf } from './servers.ts';
import { setJobRunner } from './queue.ts';
import { runDeployment } from './job.ts';
import { ENGINE_DATA_ROOT, engineUri } from './machine.ts';
import { defaultNotificationSettings } from './notifications.ts';
import type { NotificationSettings } from './types.ts';

const LOCAL_DESCRIPTION = 'Docker Engine in a sealed machine on this Mac';

export interface BootOptions { dataDir: string; fake?: boolean; ownerEmail?: string; ownerName?: string; }

export function boot(opts: BootOptions): Store {
  ensureDir(opts.dataDir);
  loadMasterKey(join(opts.dataDir, 'master.key'));
  const store = new Store(join(opts.dataDir, 'coolify.sqlite'));
  setContext({ store, dataDir: opts.dataDir, fake: !!opts.fake });
  store.migrate();
  seed(opts);
  if (!opts.fake) setJobRunner(runDeployment);
  return store;
}

function seed(opts: BootOptions): void {
  const { store } = ctx();
  store.tx(() => {
    if (!store.all('instance_settings').length) {
      store.insert('instance_settings', { id: 0, is_api_enabled: true, instance_name: null, fqdn: null, allowed_ips: null, notifications: {} as unknown as NotificationSettings });
      void defaultNotificationSettings;
    }
    // Root team with id 0 (upstream's distinguished rows, AG).
    if (!store.all('teams').some((t) => t.is_root)) {
      store.insert('teams', { id: 0, name: 'Root Team', description: 'The instance team.', personal_team: false, is_root: true });
    }
    const root = store.all('teams').find((t) => t.is_root)!;
    // The first user registers through the UI (or COOLIFY_ROOT_EMAIL/COOLIFY_ROOT_PASSWORD) and becomes the root team's owner.
    if (!store.all('servers').some((s) => s.is_localhost)) {
      createServer(root.id, {
        id: 0, name: 'localhost', description: LOCAL_DESCRIPTION, ip: 'host.docker.internal', port: 22, user: 'root',
        is_localhost: true, docker_host: engineUri(), data_root: ENGINE_DATA_ROOT,
      });
    }
  });
  const local = store.all('servers').find((s) => s.is_localhost)!;
  // An instance made before the engine machine pointed at a Docker socket on the Mac and kept its files in the
  // data directory. The engine is now the machine; what ran on the old engine is not carried over.
  if (local.docker_host !== engineUri() || local.data_root !== ENGINE_DATA_ROOT) {
    store.update('servers', local.id, { docker_host: engineUri(), data_root: ENGINE_DATA_ROOT, description: LOCAL_DESCRIPTION });
    const st = settingsOf(local);
    store.update('server_settings', st.id, { is_reachable: false, is_usable: false });
  }
  void settingsOf(local);
}
