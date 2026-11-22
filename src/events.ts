// Team-scoped events pushed to open UI pages (R-29). Names follow upstream's broadcast events (AG).
export type EventName =
  | 'ApplicationStatusChanged'
  | 'ServiceStatusChanged'
  | 'DatabaseStatusChanged'
  | 'ProxyStatusChanged'
  | 'ServerReachabilityChanged'
  | 'DeploymentUpdated'
  | 'DeploymentLog'
  | 'BackupUpdated';

export interface TeamEvent { event: EventName; team_id: number; data: Record<string, unknown>; at: string; }

type Sub = (e: TeamEvent) => void;
const subs = new Map<number, Set<Sub>>();

export function subscribe(teamId: number, fn: Sub): () => void {
  let set = subs.get(teamId);
  if (!set) { set = new Set(); subs.set(teamId, set); }
  set.add(fn);
  return () => { set.delete(fn); };
}

export function emit(teamId: number, event: EventName, data: Record<string, unknown>): void {
  const e: TeamEvent = { event, team_id: teamId, data, at: new Date().toISOString() };
  for (const fn of subs.get(teamId) ?? []) {
    try { fn(e); } catch { /* a closed stream never breaks the emitter */ }
  }
}
