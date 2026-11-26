// Sealed-engine plan, step C: who may open a terminal in which container, and who may create the first account.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boot } from '../src/bootstrap.ts';
import { ctx } from '../src/context.ts';
import { createApp } from '../src/web.ts';
import { createUser, rootTeam } from '../src/teams.ts';
import { isLocalVisitor, mayOpenTerminal } from '../src/terminals.ts';
import { makeApp } from './helpers.ts';

let server: HttpServer;
let base = '';

before(async () => {
  boot({ dataDir: mkdtempSync(join(tmpdir(), 'coolify-test-')), fake: true }); // no user yet: registration is still open
  server = createApp();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const register = (headers: Record<string, string> = {}) => fetch(`${base}/ui/register`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-coolify-ui': '1', ...headers },
  body: JSON.stringify({ name: 'Owner', email: 'owner@example.com', password: 'password123' }),
});

test('the first account cannot be created through a forwarding proxy, and the page is told so', async () => {
  const r = await register({ 'x-forwarded-for': '203.0.113.9' });
  assert.equal(r.status, 403);
  assert.equal(ctx().store.all('users').length, 0);
  const state = await (await fetch(`${base}/ui/state`, { headers: { 'x-forwarded-for': '203.0.113.9' } })).json() as { needs_registration: boolean; registration_open: boolean };
  assert.deepEqual([state.needs_registration, state.registration_open], [true, false]);
});

test('the first account can be created from a browser on this Mac', async () => {
  const state = await (await fetch(`${base}/ui/state`)).json() as { registration_open: boolean };
  assert.equal(state.registration_open, true);
  const r = await register();
  assert.equal(r.status, 201);
  assert.equal(ctx().store.all('users').length, 1);
});

test('a local visitor is a direct loopback connection with no forwarding header', () => {
  assert.equal(isLocalVisitor('127.0.0.1', {}), true);
  assert.equal(isLocalVisitor('::1', {}), true);
  assert.equal(isLocalVisitor('192.168.64.2', {}), false);
  assert.equal(isLocalVisitor('10.0.0.7', {}), false);
  assert.equal(isLocalVisitor(undefined, {}), false);
  assert.equal(isLocalVisitor('127.0.0.1', { forwarded: 'for=203.0.113.9' }), false);
  assert.equal(isLocalVisitor('127.0.0.1', { 'x-real-ip': '203.0.113.9' }), false);
});

test('a member opens only containers of the team\'s own resources; the proxy and unlabelled containers are for admins; unmanaged ones for nobody', () => {
  const root = rootTeam();
  const other = createUser('Other', 'other@example.com', 'password123');
  const app = makeApp('mine');
  const own = { 'coolify.managed': 'true', 'coolify.applicationUuid': app.uuid };
  assert.equal(mayOpenTerminal(own, root.id, false), true);
  assert.equal(mayOpenTerminal(own, other.current_team_id, false), false);
  assert.equal(mayOpenTerminal(own, other.current_team_id, true), false, 'an admin of another team is still another team');
  const proxy = { 'coolify.managed': 'true', 'coolify.proxy': 'true' };
  assert.equal(mayOpenTerminal(proxy, root.id, false), false);
  assert.equal(mayOpenTerminal(proxy, root.id, true), true);
  const gone = { 'coolify.managed': 'true', 'coolify.applicationUuid': 'no-such-application' };
  assert.equal(mayOpenTerminal(gone, root.id, false), false);
  assert.equal(mayOpenTerminal({ 'coolify.applicationUuid': app.uuid }, root.id, true), false, 'not managed');
  assert.equal(mayOpenTerminal({}, root.id, true), false);
});
