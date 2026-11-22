// Deployment admission, concurrency, supersede and queue advance (R-14…R-18; QUE).
// Every function that decides runs synchronously, so it is atomic with respect to other requests.
import { ctx } from './context.ts';
import { emit } from './events.ts';
import { newId } from './ids.ts';
import { settingsOf } from './servers.ts';
import { HttpError } from './teams.ts';
import type { Application, Deployment, DeploymentStatus, Server } from './types.ts';

export const FINAL_STATUSES: DeploymentStatus[] = ['finished', 'failed', 'cancelled-by-user', 'skipped'];
export const DEFAULT_QUEUE_LIMIT = 25;
const GIT_REF = /^[A-Za-z0-9._\/@{}^~-]+$/;

export interface QueueRequest {
  application: Application;
  server?: Server;
  destinationId?: number;
  commit?: string | null;
  commitMessage?: string | null;
  pullRequestId?: number;
  forceRebuild?: boolean;
  restartOnly?: boolean;
  rollback?: boolean;
  isWebhook?: boolean;
  isApi?: boolean;
  noQuestionsAsked?: boolean;
  dockerRegistryImageTag?: string | null;
  /** API caller's supersede choice (default none). */
  cancelMode?: 'none' | 'queued' | 'building';
}

export type QueueResult =
  | { status: 'queue_full'; message: string }
  | { status: 'skipped'; message: string; deployment_uuid: string }
  | { status: 'queued' | 'in_progress'; message: string; deployment_uuid: string; deployment: Deployment };

type Runner = (d: Deployment) => Promise<void>;
let runner: Runner = async () => { /* replaced by the job module */ };
export function setJobRunner(r: Runner): void { runner = r; }

const cancelHooks = new Map<string, () => void>();
export function onCancel(deploymentUuid: string, fn: () => void): void { cancelHooks.set(deploymentUuid, fn); }
export function clearCancel(deploymentUuid: string): void { cancelHooks.delete(deploymentUuid); }

export function teamOfApplication(app: Application): number {
  const { store } = ctx();
  const env = store.get('environments', app.environment_id);
  return store.get('projects', env?.project_id)?.team_id ?? 0;
}

export function serverOfApplication(app: Application): Server {
  const { store } = ctx();
  const dest = store.get('destinations', app.destination_id);
  const server = store.get('servers', dest?.server_id);
  if (!server) throw new HttpError(404, 'Server not found.');
  return server;
}

function log(d: Deployment, output: string, type: 'stdout' | 'stderr' = 'stdout'): void {
  ctx().store.appendLog(d.id, { command: null, output, type, timestamp: new Date().toISOString(), hidden: false, batch: 1 });
}

function changed(d: Deployment): void {
  const app = ctx().store.get('applications', d.application_id);
  emit(app ? teamOfApplication(app) : 0, 'DeploymentUpdated', { deployment_uuid: d.deployment_uuid, application_uuid: app?.uuid, status: d.status });
}

export function setStatus(d: Deployment, status: DeploymentStatus): Deployment {
  const patch: Partial<Deployment> = { status };
  if (FINAL_STATUSES.includes(status)) patch.finished_at = new Date().toISOString(); // a final deployment has finished_at (ADS)
  const out = ctx().store.update('deployments', d.id, patch);
  changed(out);
  return out;
}

/** In-progress deployments building on a server (QUE active builds). */
export function activeBuildsOn(serverId: number): number {
  return ctx().store.where('deployments', (d) => d.status === 'in_progress' && (d.build_server_id === serverId || (d.server_id === serverId && d.build_server_id === null))).length;
}

/** QUE next_queuable. May set build_server_id. */
export function nextQueuable(d: Deployment): boolean {
  const { store } = ctx();
  const busy = store.all('deployments').some((x) => x.id !== d.id && x.application_id === d.application_id && x.pull_request_id === d.pull_request_id && x.status === 'in_progress');
  if (busy) return false;
  const server = store.get('servers', d.server_id);
  const app = store.get('applications', d.application_id);
  if (!server || !app) return false;
  if (app.settings.is_build_server_enabled) {
    const builders = store.where('servers', (s) => s.team_id === server.team_id && settingsOf(s).is_build_server);
    const free = builders.map((s) => ({ s, active: activeBuildsOn(s.id) })).filter((x) => x.active < settingsOf(x.s).concurrent_builds);
    if (free.length === 0) return false;
    const min = Math.min(...free.map((x) => x.active));
    const pool = free.filter((x) => x.active === min);
    const chosen = pool[Math.floor(Math.random() * pool.length)]!.s;
    store.update('deployments', d.id, { build_server_id: chosen.id });
    return true;
  }
  return activeBuildsOn(server.id) < settingsOf(server).concurrent_builds;
}

function cancelSuperseded(newer: Deployment, req: QueueRequest): boolean {
  if (req.rollback || req.restartOnly) return false; // rollbacks and restarts never supersede
  const app = req.application;
  let mode: 'none' | 'queued' | 'building' = 'none';
  if (req.isWebhook) mode = app.settings.auto_cancel_building ? 'building' : app.settings.auto_cancel_queued ? 'queued' : 'none';
  else if (req.isApi) mode = req.cancelMode ?? 'none';
  if (mode === 'none') return false;
  const { store } = ctx();
  const candidates = store.where('deployments', (x) => x.id !== newer.id && x.application_id === newer.application_id && x.pull_request_id === newer.pull_request_id && x.server_id === newer.server_id
    && (req.isApi ? (x.is_webhook || x.is_api) : x.is_webhook) && !x.rollback && !x.restart_only && x.deploy_started_at === null
    && (x.status === 'queued' || (mode === 'building' && x.status === 'in_progress')));
  let cancelledBuilding = false;
  for (const c of candidates) {
    const wasBuilding = c.status === 'in_progress';
    setStatus(c, 'cancelled-by-user');
    log(c, `Deployment cancelled: the newer deployment ${newer.deployment_uuid} (commit ${newer.commit}) replaces it.`);
    if (wasBuilding) { cancelledBuilding = true; cancelHooks.get(c.deployment_uuid)?.(); }
  }
  return cancelledBuilding;
}

/** QUE queue_application_deployment (R-14, R-15, R-17, R-16). */
export function queueApplicationDeployment(req: QueueRequest): QueueResult {
  const { store } = ctx();
  const app = store.get('applications', req.application.id) ?? req.application;
  const server = req.server ?? serverOfApplication(app);
  const commit = (req.commit || app.git_commit_sha || 'HEAD').trim();
  if (!GIT_REF.test(commit)) throw new HttpError(422, 'Invalid commit reference.');
  const prId = req.pullRequestId ?? 0;
  const tag = req.dockerRegistryImageTag ?? null;
  return store.tx(() => {
    const limit = settingsOf(server).deployment_queue_limit ?? DEFAULT_QUEUE_LIMIT;
    const queuedOnServer = store.where('deployments', (d) => d.server_id === server.id && d.status === 'queued').length;
    if (queuedOnServer >= limit) {
      return { status: 'queue_full', message: 'Deployment queue is full. Please wait for existing deployments to complete.' } as const;
    }
    if (!req.forceRebuild && !req.rollback && !req.noQuestionsAsked) {
      const dup = store.all('deployments').find((d) => d.application_id === app.id && d.commit === commit && d.pull_request_id === prId && (d.docker_registry_image_tag ?? null) === tag && (d.status === 'queued' || d.status === 'in_progress'));
      if (dup) return { status: 'skipped', message: 'Deployment already queued for this commit.', deployment_uuid: dup.deployment_uuid } as const;
    }
    const uuid = newId();
    const env = store.get('environments', app.environment_id);
    const project = store.get('projects', env?.project_id);
    const d = store.insert('deployments', {
      deployment_uuid: uuid, application_id: app.id, application_name: app.name, server_id: server.id, server_name: server.name,
      destination_id: req.destinationId ?? app.destination_id, build_server_id: null,
      deployment_url: `/project/${project?.uuid}/environment/${env?.uuid}/application/${app.uuid}/deployment/${uuid}`,
      pull_request_id: prId, commit, commit_message: req.commitMessage ?? null, status: 'queued',
      force_rebuild: !!req.forceRebuild, restart_only: !!req.restartOnly, rollback: !!req.rollback, is_webhook: !!req.isWebhook, is_api: !!req.isApi,
      docker_registry_image_tag: tag, deploy_started_at: null, finished_at: null, logs: [], current_process_id: null,
    });
    const cancelledBuilding = cancelSuperseded(d, req);
    const started = !cancelledBuilding && (!!req.noQuestionsAsked || nextQueuable(d));
    let current = store.get('deployments', d.id)!;
    if (started) current = setStatus(current, 'in_progress');
    else changed(current);
    if (started) dispatch(current);
    return { status: started ? 'in_progress' : 'queued', message: started ? 'Deployment started.' : 'Deployment queued.', deployment_uuid: uuid, deployment: current } as const;
  });
}

let advancing = false;
let advanceAgain = false;

function dispatch(d: Deployment): void {
  queueMicrotask(() => {
    runner(d).catch((e: unknown) => {
      const fresh = ctx().store.get('deployments', d.id);
      if (fresh && !FINAL_STATUSES.includes(fresh.status)) {
        log(fresh, `Deployment failed: ${e instanceof Error ? e.message : String(e)}`, 'stderr');
        setStatus(fresh, 'failed');
      }
    }).finally(() => {
      clearCancel(d.deployment_uuid);
      const fresh = ctx().store.get('deployments', d.id);
      if (fresh && !FINAL_STATUSES.includes(fresh.status)) setStatus(fresh, 'failed');
      queueNextDeployment(fresh ?? d);
    });
  });
}

/** QUE queue_next_deployment / start_next_queued_deployments: oldest first, re-entrant calls queued not recursed. */
export function queueNextDeployment(finished: Deployment): void {
  if (advancing) { advanceAgain = true; return; }
  advancing = true;
  try {
    do {
      advanceAgain = false;
      const { store } = ctx();
      const app = store.get('applications', finished.application_id);
      const servers = new Set<number>([finished.server_id]);
      if (finished.build_server_id !== null) servers.add(finished.build_server_id);
      if (app) {
        try { servers.add(serverOfApplication(app).id); } catch { /* app without server */ }
        for (const d of store.where('deployments', (x) => x.application_id === app.id && x.status === 'queued')) servers.add(d.server_id);
        if (app.settings.is_build_server_enabled) for (const s of store.where('servers', (x) => x.team_id === teamOfApplication(app))) servers.add(s.id);
      }
      const queued = store.where('deployments', (d) => d.status === 'queued' && servers.has(d.server_id)).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
      for (const q of queued) {
        store.tx(() => {
          const fresh = store.get('deployments', q.id);
          if (fresh?.status === 'queued' && nextQueuable(fresh)) dispatch(setStatus(fresh, 'in_progress'));
        });
      }
    } while (advanceAgain);
  } finally {
    advancing = false;
  }
}

/** QUE force_start_deployment: ignores limits but never starts a deployment that is no longer queued. */
export function forceStartDeployment(d: Deployment): boolean {
  const fresh = ctx().store.get('deployments', d.id);
  if (!fresh || fresh.status !== 'queued') return false;
  dispatch(setStatus(fresh, 'in_progress'));
  return true;
}

/** User cancellation of a queued or running deployment (API POST /deployments/{uuid}/cancel). */
export function cancelDeployment(d: Deployment): Deployment {
  if (FINAL_STATUSES.includes(d.status)) throw new HttpError(400, `Deployment cannot be cancelled. Current status: ${d.status}`);
  const wasRunning = d.status === 'in_progress';
  const out = setStatus(d, 'cancelled-by-user');
  log(out, 'Deployment cancelled by user.', 'stderr');
  if (wasRunning) cancelHooks.get(d.deployment_uuid)?.();
  else queueNextDeployment(out);
  return out;
}
