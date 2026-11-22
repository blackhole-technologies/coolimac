// Opens the store and seeds the instance records (R-3, R-33).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { ctx, ensureDir, setContext } from './context.ts';
import { loadMasterKey } from './crypto.ts';
import { Store } from './store.ts';
import { createServer, settingsOf } from './servers.ts';
import { setJobRunner } from './queue.ts';
import { runDeployment } from './job.ts';
import { defaultNotificationSettings } from './notifications.ts';
import type { NotificationSettings } from './types.ts';

/** Finds the Mac's Linux Docker engine socket: Docker Desktop, OrbStack, Colima, or the default. */
export function detectDockerHost(): string | null {
  if (process.env.COOLIFY_DOCKER_HOST) return process.env.COOLIFY_DOCKER_HOST;
  const candidates = [
    join(homedir(), '.docker/run/docker.sock'),
    join(homedir(), '.orbstack/run/docker.sock'),
    join(homedir(), '.colima/default/docker.sock'),
    '/var/run/docker.sock',
  ];
  const found = candidates.find((p) => existsSync(p));
  return found ? `unix://${found}` : null;
}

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
      const dockerHost = detectDockerHost();
      createServer(root.id, {
        id: 0, name: 'localhost', description: "This Mac's Linux Docker engine", ip: 'host.docker.internal', port: 22, user: 'root',
        is_localhost: true, docker_host: dockerHost, data_root: join(opts.dataDir, 'localhost', 'data', 'coolify'),
      });
    }
  });
  const local = store.all('servers').find((s) => s.is_localhost)!;
  ensureDir(local.data_root);
  void settingsOf(local);
}
