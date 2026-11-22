// R-14…R-18: admission, duplicate skip, concurrency, queue advance, supersede, cancellation.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ctx } from '../src/context.ts';
import { queueApplicationDeployment, setJobRunner, cancelDeployment, forceStartDeployment, FINAL_STATUSES, setStatus } from '../src/queue.ts';
import { localhostServer, settingsOf } from '../src/servers.ts';
import { updateApplication } from '../src/applications.ts';
import { freshInstance, makeFunctional, makeApp, deployments, tick } from './helpers.ts';
import type { Deployment } from '../src/types.ts';

let resolvers: Map<string, () => void>;
let started: string[];

beforeEach(() => {
  freshInstance();
  makeFunctional();
  resolvers = new Map();
  started = [];
  setJobRunner((d: Deployment) => new Promise<void>((resolve) => {
    started.push(d.deployment_uuid);
    resolvers.set(d.deployment_uuid, () => { setStatus(ctx().store.get('deployments', d.id)!, 'finished'); resolve(); });
  }));
});

function finish(uuid: string): void { resolvers.get(uuid)!(); }

test('queue limit defaults to 25 and answers queue_full without creating a row (R-14)', async () => {
  const s = settingsOf(localhostServer());
  ctx().store.update('server_settings', s.id, { concurrent_builds: 1 });
  const apps = Array.from({ length: 27 }, (_, i) => makeApp(`a${i}`));
  const results = apps.map((a) => queueApplicationDeployment({ application: a, commit: 'abc' }));
  assert.equal(results[0]!.status, 'in_progress');
  assert.equal(results.filter((r) => r.status === 'queued').length, 25);
  assert.deepEqual(results[26], { status: 'queue_full', message: 'Deployment queue is full. Please wait for existing deployments to complete.' });
  assert.equal(deployments().length, 26);
});

test('a configured queue limit is honoured (R-14)', () => {
  ctx().store.update('server_settings', settingsOf(localhostServer()).id, { concurrent_builds: 1, deployment_queue_limit: 1 });
  const a = makeApp('x'); const b = makeApp('y'); const c = makeApp('z');
  assert.equal(queueApplicationDeployment({ application: a }).status, 'in_progress');
  assert.equal(queueApplicationDeployment({ application: b }).status, 'queued');
  assert.equal(queueApplicationDeployment({ application: c }).status, 'queue_full');
});

test('commit falls back to the pinned sha, then HEAD (R-14)', () => {
  const a = makeApp('c1');
  const r1 = queueApplicationDeployment({ application: a });
  assert.equal(r1.status !== 'queue_full' && r1.status !== 'skipped' ? r1.deployment.commit : '', 'HEAD');
  const b = updateApplication(makeApp('c2'), { git_commit_sha: 'deadbeef' });
  const r2 = queueApplicationDeployment({ application: b });
  assert.equal(r2.status !== 'queue_full' && r2.status !== 'skipped' ? r2.deployment.commit : '', 'deadbeef');
});

test('duplicate request for the same commit/PR/tag is skipped unless forced or rollback (R-15)', () => {
  const a = makeApp('dup');
  const first = queueApplicationDeployment({ application: a, commit: 'abc' });
  const second = queueApplicationDeployment({ application: a, commit: 'abc' });
  assert.equal(second.status, 'skipped');
  assert.deepEqual(second, { status: 'skipped', message: 'Deployment already queued for this commit.', deployment_uuid: (first as { deployment_uuid: string }).deployment_uuid });
  assert.notEqual(queueApplicationDeployment({ application: a, commit: 'abc', forceRebuild: true }).status, 'skipped');
  assert.notEqual(queueApplicationDeployment({ application: a, commit: 'abc', rollback: true }).status, 'skipped');
  assert.notEqual(queueApplicationDeployment({ application: a, commit: 'abc', pullRequestId: 3 }).status, 'skipped');
});

test('one build per application and PR; production and preview run together (R-16)', () => {
  const a = makeApp('pr');
  assert.equal(queueApplicationDeployment({ application: a, commit: 'a1' }).status, 'in_progress');
  assert.equal(queueApplicationDeployment({ application: a, commit: 'a2' }).status, 'queued');
  assert.equal(queueApplicationDeployment({ application: a, commit: 'p1', pullRequestId: 7 }).status, 'in_progress');
});

test('concurrent_builds slots per server, advance in created_at order (R-16)', async () => {
  ctx().store.update('server_settings', settingsOf(localhostServer()).id, { concurrent_builds: 2 });
  const [a, b, c, d] = ['q1', 'q2', 'q3', 'q4'].map((n) => makeApp(n));
  const ra = queueApplicationDeployment({ application: a! });
  const rb = queueApplicationDeployment({ application: b! });
  const rc = queueApplicationDeployment({ application: c! });
  const rd = queueApplicationDeployment({ application: d! });
  assert.deepEqual([ra.status, rb.status, rc.status, rd.status], ['in_progress', 'in_progress', 'queued', 'queued']);
  await tick();
  finish((ra as { deployment_uuid: string }).deployment_uuid);
  await tick(20);
  const byUuid = (u: string) => ctx().store.all('deployments').find((x) => x.deployment_uuid === u)!;
  assert.equal(byUuid((rc as { deployment_uuid: string }).deployment_uuid).status, 'in_progress');
  assert.equal(byUuid((rd as { deployment_uuid: string }).deployment_uuid).status, 'queued');
  assert.ok(byUuid((ra as { deployment_uuid: string }).deployment_uuid).finished_at);
});

test('webhook supersede with auto-cancel queued; rollbacks never supersede (R-17)', () => {
  const a = updateApplication(makeApp('sup'), { auto_cancel_queued: true });
  queueApplicationDeployment({ application: a, commit: 'c1', isWebhook: true });
  const q2 = queueApplicationDeployment({ application: a, commit: 'c2', isWebhook: true }) as { deployment_uuid: string };
  const q3 = queueApplicationDeployment({ application: a, commit: 'c3', isWebhook: true }) as { deployment_uuid: string; deployment: Deployment };
  const d2 = ctx().store.all('deployments').find((x) => x.deployment_uuid === q2.deployment_uuid)!;
  assert.equal(d2.status, 'cancelled-by-user');
  assert.ok(d2.finished_at);
  assert.equal(d2.logs.at(-1)!.output, `Deployment cancelled: the newer deployment ${q3.deployment_uuid} (commit c3) replaces it.`);
  const r = queueApplicationDeployment({ application: a, commit: 'c4', isWebhook: true, rollback: true });
  assert.equal(ctx().store.all('deployments').find((x) => x.deployment_uuid === q3.deployment_uuid)!.status, 'queued');
  assert.notEqual(r.status, 'skipped');
});

test('auto-cancel building cancels an in-progress build that has not started deploying, and the new one waits (R-17)', async () => {
  const a = updateApplication(makeApp('build'), { auto_cancel_building: true });
  const first = queueApplicationDeployment({ application: a, commit: 'b1', isWebhook: true }) as { deployment_uuid: string };
  assert.equal(ctx().store.all('deployments').find((x) => x.deployment_uuid === first.deployment_uuid)!.status, 'in_progress');
  const second = queueApplicationDeployment({ application: a, commit: 'b2', isWebhook: true });
  assert.equal(second.status, 'queued');
  assert.equal(ctx().store.all('deployments').find((x) => x.deployment_uuid === first.deployment_uuid)!.status, 'cancelled-by-user');
  await tick();
  resolvers.get(first.deployment_uuid)!();
  await tick(20);
  assert.equal(ctx().store.all('deployments').find((x) => x.deployment_uuid === (second as { deployment_uuid: string }).deployment_uuid)!.status, 'in_progress');
});

test('API supersede follows the caller; default none (R-17)', () => {
  const a = makeApp('api');
  queueApplicationDeployment({ application: a, commit: 'x1', isApi: true });
  const q = queueApplicationDeployment({ application: a, commit: 'x2', isApi: true }) as { deployment_uuid: string };
  queueApplicationDeployment({ application: a, commit: 'x3', isApi: true });
  assert.equal(ctx().store.all('deployments').find((x) => x.deployment_uuid === q.deployment_uuid)!.status, 'queued');
  queueApplicationDeployment({ application: a, commit: 'x4', isApi: true, cancelMode: 'queued' });
  assert.equal(ctx().store.all('deployments').find((x) => x.deployment_uuid === q.deployment_uuid)!.status, 'cancelled-by-user');
});

test('status vocabulary, cancellation and force start (R-18)', () => {
  assert.deepEqual(FINAL_STATUSES, ['finished', 'failed', 'cancelled-by-user', 'skipped']);
  ctx().store.update('server_settings', settingsOf(localhostServer()).id, { concurrent_builds: 1 });
  const a = makeApp('cx'); const b = makeApp('cy');
  queueApplicationDeployment({ application: a });
  const q = queueApplicationDeployment({ application: b }) as { deployment: Deployment };
  const cancelled = cancelDeployment(q.deployment);
  assert.equal(cancelled.status, 'cancelled-by-user');
  assert.ok(cancelled.finished_at);
  assert.equal(forceStartDeployment(cancelled), false); // never starts a deployment that is no longer queued
  assert.throws(() => cancelDeployment(cancelled));
});
