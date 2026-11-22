import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boot } from '../src/bootstrap.ts';
import { ctx } from '../src/context.ts';
import { createProject } from '../src/projects.ts';
import { localhostServer, settingsOf } from '../src/servers.ts';
import { createApplication } from '../src/applications.ts';
import { registerRootUser } from '../src/teams.ts';
import type { Application, Deployment } from '../src/types.ts';

export function freshInstance(): void {
  const dir = mkdtempSync(join(tmpdir(), 'coolify-test-'));
  boot({ dataDir: dir, fake: true });
  registerRootUser('Owner', 'owner@example.com', 'password123');
}

export function makeFunctional(): void {
  const s = localhostServer();
  ctx().store.update('server_settings', settingsOf(s).id, { is_reachable: true, is_usable: true });
}

export function makeApp(name = 'app', extra: Record<string, unknown> = {}): Application {
  const { store } = ctx();
  const root = store.all('teams').find((t) => t.is_root)!;
  const project = createProject(root.id, `p-${name}`);
  const env = store.all('environments').find((e) => e.project_id === project.id)!;
  const dest = store.all('destinations').find((d) => d.server_id === localhostServer().id)!;
  return createApplication(env, dest, { source_type: 'dockerimage', docker_registry_image_name: 'nginx', name, ...extra });
}

export function deployments(appId?: number): Deployment[] {
  return ctx().store.all('deployments').filter((d) => appId === undefined || d.application_id === appId);
}

export const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
