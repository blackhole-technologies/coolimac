// Who may open a terminal in which container (R-32; sealed-engine plan, step C).
// A container is offered by name only after it has been found among the server's managed containers and passed
// this rule; a name the caller typed is never trusted on its own.
import { ctx } from './context.ts';
import { teamOfApplication } from './queue.ts';
import { teamOfDatabase } from './databases.ts';
import { teamOfService } from './services.ts';

/**
 * A member may open a container that belongs to an application, database or service of the caller's team.
 * Every other managed container (the proxy, which holds the Docker socket; anything without a resource label)
 * is for admins and owners, who may open a server terminal anyway. A container that is not managed is for nobody.
 */
export function mayOpenTerminal(labels: Record<string, string>, teamId: number, isAdmin: boolean): boolean {
  if (labels['coolify.managed'] !== 'true') return false;
  const { store } = ctx();
  const app = store.byUuid('applications', labels['coolify.applicationUuid']);
  if (app) return teamOfApplication(app) === teamId;
  const db = store.byUuid('databases', labels['coolify.databaseUuid']);
  if (db) return teamOfDatabase(db) === teamId;
  const service = store.byUuid('services', labels['coolify.serviceUuid']);
  if (service) return teamOfService(service) === teamId;
  return isAdmin;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * The first account becomes the owner of the instance, so the registration form answers only a browser on this
 * Mac: a direct loopback connection with no forwarding header. Anyone reaching the app another way sets the owner
 * up with COOLIFY_ROOT_EMAIL and COOLIFY_ROOT_PASSWORD instead.
 */
export function isLocalVisitor(remoteAddress: string | undefined, headers: Record<string, unknown>): boolean {
  if (!remoteAddress || !LOOPBACK.has(remoteAddress)) return false;
  return headers['x-forwarded-for'] === undefined && headers['forwarded'] === undefined && headers['x-real-ip'] === undefined;
}
