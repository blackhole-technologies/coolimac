// Application records and lifecycle (R-13).
import { ctx } from './context.ts';
import { emit } from './events.ts';
import { HttpError } from './teams.ts';
import { q, run } from './shell.ts';
import { serverOfApplication, teamOfApplication, queueApplicationDeployment, type QueueResult } from './queue.ts';
import { parseDomains } from './docker.ts';
import { envsOf } from './envvars.ts';
import type { Application, ApplicationSettings, BuildPack, Destination, Environment } from './types.ts';

export const BUILD_PACKS: BuildPack[] = ['dockerfile', 'dockerimage', 'dockercompose', 'static', 'railpack', 'nixpacks'];

export function defaultAppSettings(): ApplicationSettings {
  return {
    is_consistent_container_name_enabled: false, custom_internal_name: null, is_auto_deploy_enabled: true, is_force_https_enabled: true,
    is_debug_enabled: false, is_preview_deployments_enabled: false, is_gzip_enabled: true, is_stripprefix_enabled: true, is_build_cache_disabled: false,
    auto_cancel_building: false, auto_cancel_queued: false, is_http_basic_auth_enabled: false, http_basic_auth_username: null, http_basic_auth_password: null,
    noindex: false, is_build_server_enabled: false,
  };
}

export interface CreateApplicationInput {
  source_type: Application['source_type'];
  name?: string; description?: string | null;
  git_repository?: string | null; git_branch?: string | null; git_commit_sha?: string | null; private_key_id?: number | null;
  build_pack?: BuildPack; ports_exposes?: string; ports_mappings?: string | null; domains?: string | null; base_directory?: string;
  publish_directory?: string | null; dockerfile?: string | null; dockerfile_location?: string; docker_compose_location?: string; docker_compose_raw?: string | null;
  docker_registry_image_name?: string | null; docker_registry_image_tag?: string | null;
  install_command?: string | null; build_command?: string | null; start_command?: string | null;
  health_check_enabled?: boolean; health_check_path?: string; instant_deploy?: boolean;
  [k: string]: unknown;
}

function repoName(url: string | null | undefined): string {
  if (!url) return 'application';
  return url.replace(/\.git$/, '').split(/[/:]/).filter(Boolean).slice(-1)[0] ?? 'application';
}

export function createApplication(environment: Environment, destination: Destination, input: CreateApplicationInput): Application {
  const pack = input.build_pack ?? (input.source_type === 'dockerimage' ? 'dockerimage' : input.source_type === 'dockerfile' ? 'dockerfile' : 'dockerfile');
  if (!BUILD_PACKS.includes(pack)) throw new HttpError(422, `Invalid build pack: ${pack}`);
  if ((input.source_type === 'public' || input.source_type === 'deploy-key') && !input.git_repository) throw new HttpError(422, 'The git repository field is required.');
  if (input.source_type === 'deploy-key' && !input.private_key_id) throw new HttpError(422, 'The private key field is required.');
  if (input.source_type === 'dockerfile' && !input.dockerfile) throw new HttpError(422, 'The dockerfile field is required.');
  if (input.source_type === 'dockerimage' && !input.docker_registry_image_name) throw new HttpError(422, 'The docker registry image name field is required.');
  const name = input.name?.trim() || (input.source_type === 'dockerimage' ? (input.docker_registry_image_name ?? 'image').split('/').pop()!.split(':')[0]! : repoName(input.git_repository));
  let gitRepo = input.git_repository ?? null;
  if (gitRepo && /^https?:\/\/(www\.)?github\.com\//.test(gitRepo)) gitRepo = gitRepo.replace(/\/$/, '');
  const exposes = input.ports_exposes ?? (pack === 'static' ? '80' : input.source_type === 'dockerimage' ? '80' : '3000');
  if (!/^\d+(,\d+)*$/.test(exposes)) throw new HttpError(422, 'The ports exposes field must be a comma separated list of ports.');
  const app = ctx().store.insert('applications', {
    name, description: input.description ?? null, environment_id: environment.id, destination_id: destination.id,
    git_repository: gitRepo, git_branch: input.git_branch ?? (gitRepo ? 'main' : null), git_commit_sha: input.git_commit_sha ?? 'HEAD', git_full_url: null,
    private_key_id: input.private_key_id ?? null, source_type: input.source_type, build_pack: pack, static_image: 'nginx:alpine',
    install_command: input.install_command ?? null, build_command: input.build_command ?? null, start_command: input.start_command ?? null,
    ports_exposes: exposes, ports_mappings: input.ports_mappings ?? null, fqdn: input.domains ?? null, base_directory: input.base_directory ?? '/',
    publish_directory: input.publish_directory ?? null, dockerfile: input.dockerfile ?? null, dockerfile_location: input.dockerfile_location ?? '/Dockerfile',
    dockerfile_target_build: null, docker_compose_location: input.docker_compose_location ?? '/docker-compose.yaml', docker_compose_raw: input.docker_compose_raw ?? null,
    docker_compose: null, docker_registry_image_name: input.docker_registry_image_name ?? null, docker_registry_image_tag: input.docker_registry_image_tag ?? (input.source_type === 'dockerimage' ? 'latest' : null),
    custom_docker_run_options: null, custom_container_prefix: null, post_deployment_command: null, pre_deployment_command: null, redirect: 'both',
    health_check_enabled: input.health_check_enabled ?? false, health_check_path: input.health_check_path ?? '/', health_check_port: null, health_check_host: 'localhost',
    health_check_method: 'GET', health_check_return_code: 200, health_check_scheme: 'http', health_check_response_text: null, health_check_interval: 5,
    health_check_timeout: 5, health_check_retries: 10, health_check_start_period: 5, health_check_command: null,
    limits_memory: '0', limits_memory_swap: '0', limits_memory_swappiness: 60, limits_memory_reservation: '0', limits_cpus: '0', limits_cpuset: null, limits_cpu_shares: 1024,
    status: 'exited', settings: defaultAppSettings(), persistent_storages: [], last_online_at: null,
  });
  return app;
}

export const APP_PATCHABLE = new Set<string>([
  'name', 'description', 'git_repository', 'git_branch', 'git_commit_sha', 'build_pack', 'static_image', 'install_command', 'build_command', 'start_command',
  'ports_exposes', 'ports_mappings', 'fqdn', 'domains', 'base_directory', 'publish_directory', 'dockerfile', 'dockerfile_location', 'dockerfile_target_build',
  'docker_compose_location', 'docker_compose_raw', 'docker_registry_image_name', 'docker_registry_image_tag', 'custom_docker_run_options', 'custom_container_prefix',
  'post_deployment_command', 'pre_deployment_command', 'redirect', 'health_check_enabled', 'health_check_path', 'health_check_port', 'health_check_host',
  'health_check_method', 'health_check_return_code', 'health_check_scheme', 'health_check_response_text', 'health_check_interval', 'health_check_timeout',
  'health_check_retries', 'health_check_start_period', 'health_check_command', 'limits_memory', 'limits_memory_swap', 'limits_memory_swappiness',
  'limits_memory_reservation', 'limits_cpus', 'limits_cpuset', 'limits_cpu_shares', 'private_key_id', 'persistent_storages',
]);
const SETTINGS_KEYS = new Set(Object.keys(defaultAppSettings()));
const NUMERIC = new Set(['health_check_return_code', 'health_check_interval', 'health_check_timeout', 'health_check_retries', 'health_check_start_period', 'limits_memory_swappiness', 'limits_cpu_shares']);

export function updateApplication(app: Application, body: Record<string, unknown>): Application {
  const patch: Record<string, unknown> = {};
  const settings = { ...app.settings } as Record<string, unknown>;
  for (const [k, v] of Object.entries(body)) {
    if (SETTINGS_KEYS.has(k)) { settings[k] = v; continue; }
    if (!APP_PATCHABLE.has(k)) continue;
    const key = k === 'domains' ? 'fqdn' : k;
    patch[key] = NUMERIC.has(key) ? Number(v) : v;
  }
  if (patch.build_pack !== undefined && !BUILD_PACKS.includes(patch.build_pack as BuildPack)) throw new HttpError(422, `Invalid build pack: ${String(patch.build_pack)}`);
  if (patch.ports_exposes !== undefined && !/^\d+(,\d+)*$/.test(String(patch.ports_exposes))) throw new HttpError(422, 'The ports exposes field must be a comma separated list of ports.');
  if (patch.fqdn !== undefined && patch.fqdn !== null && String(patch.fqdn).trim() !== '') {
    const domains = parseDomains(String(patch.fqdn));
    if (domains.length !== String(patch.fqdn).split(',').filter((s) => s.trim()).length) throw new HttpError(422, 'Invalid domain.');
    patch.fqdn = domains.map((d) => d.raw.includes('://') ? d.raw : `http://${d.raw}`).join(',');
  }
  patch.settings = settings;
  return ctx().store.update('applications', app.id, patch as Partial<Application>);
}

export function appLabelFilter(app: Application, pullRequestId?: number): string {
  return `--filter ${q(`label=coolify.applicationUuid=${app.uuid}`)}${pullRequestId !== undefined ? ` --filter ${q(`label=coolify.pullRequestId=${pullRequestId}`)}` : ''}`;
}

export async function appContainers(app: Application, pullRequestId?: number): Promise<Array<{ name: string; state: string; status: string; image: string }>> {
  const server = serverOfApplication(app);
  const r = await run(server, `docker ps -a ${appLabelFilter(app, pullRequestId)} --format '{{json .}}'`, { timeoutMs: 30000 });
  if (r.code !== 0) return [];
  return r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l) as { Names: string; State: string; Status: string; Image: string }).map((c) => ({ name: c.Names, state: c.State, status: c.Status, image: c.Image }));
}

export function setAppStatus(app: Application, status: string): void {
  const fresh = ctx().store.get('applications', app.id);
  if (!fresh || fresh.status === status) return;
  ctx().store.update('applications', app.id, { status, ...(status.startsWith('running') ? { last_online_at: new Date().toISOString() } : {}) });
  emit(teamOfApplication(fresh), 'ApplicationStatusChanged', { uuid: fresh.uuid, status });
}

export async function stopApplication(app: Application): Promise<void> {
  const server = serverOfApplication(app);
  const containers = await appContainers(app);
  if (containers.length) await run(server, `docker rm -f ${containers.map((c) => q(c.name)).join(' ')}`, { timeoutMs: 120000 });
  setAppStatus(app, 'exited');
}

export function deployApplication(app: Application, opts: { force?: boolean; restartOnly?: boolean; isApi?: boolean; commit?: string | null; pullRequestId?: number; cancelMode?: 'none' | 'queued' | 'building'; isWebhook?: boolean; rollbackCommit?: string | null; dockerTag?: string | null } = {}): QueueResult {
  return queueApplicationDeployment({
    application: app, forceRebuild: !!opts.force, restartOnly: !!opts.restartOnly, isApi: !!opts.isApi, isWebhook: !!opts.isWebhook,
    commit: opts.rollbackCommit ?? opts.commit ?? null, rollback: !!opts.rollbackCommit, pullRequestId: opts.pullRequestId ?? 0, cancelMode: opts.cancelMode,
    dockerRegistryImageTag: opts.dockerTag ?? null,
  });
}

export async function deleteApplication(app: Application, opts: { deleteVolumes?: boolean; deleteConfigurations?: boolean } = {}): Promise<void> {
  const server = serverOfApplication(app);
  try {
    await stopApplication(app);
    if (opts.deleteVolumes !== false) {
      for (const s of app.persistent_storages) if (!s.host_path) await run(server, `docker volume rm -f ${q(`${app.uuid}-${s.name}`)}`);
    }
    if (opts.deleteConfigurations !== false) await run(server, `rm -rf ${q(`${server.data_root}/applications/${app.uuid}`)}`);
  } catch { /* the record goes even if the server is gone */ }
  const { store } = ctx();
  store.tx(() => {
    for (const v of envsOf('application', app.id)) store.delete('environment_variables', v.id);
    for (const d of store.where('deployments', (x) => x.application_id === app.id && (x.status === 'queued'))) store.update('deployments', d.id, { status: 'cancelled-by-user', finished_at: new Date().toISOString() });
    store.delete('applications', app.id);
  });
}

/** Images kept on the server for this application, newest first (rollback). */
export async function rollbackImages(app: Application): Promise<Array<{ tag: string; created_at: string }>> {
  const server = serverOfApplication(app);
  const r = await run(server, `docker images ${q(app.docker_registry_image_name && app.build_pack !== 'dockerimage' ? app.docker_registry_image_name : app.uuid)} --format '{{.Tag}}\t{{.CreatedAt}}'`, { timeoutMs: 30000 });
  if (r.code !== 0) return [];
  return r.stdout.split('\n').filter(Boolean).map((l) => { const [tag, created] = l.split('\t'); return { tag: tag!, created_at: created ?? '' }; }).filter((x) => x.tag !== '<none>');
}
