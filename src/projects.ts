// Projects and environments (R-1).
import { ctx } from './context.ts';
import { HttpError } from './teams.ts';
import type { Environment, Project } from './types.ts';

export function createProject(teamId: number, name: string, description: string | null = null): Project {
  if (!name?.trim()) throw new HttpError(422, 'The name field is required.');
  const { store } = ctx();
  return store.tx(() => {
    const p = store.insert('projects', { name: name.trim(), description, team_id: teamId });
    // Creating a project creates an environment named exactly `production` (MOD).
    store.insert('environments', { name: 'production', description: null, project_id: p.id });
    return p;
  });
}

export function deleteProject(project: Project): void {
  const { store } = ctx();
  const envs = store.where('environments', (e) => e.project_id === project.id);
  const hasResources = envs.some((e) => resourcesIn(e.id).length > 0);
  if (hasResources) throw new HttpError(400, 'Project has resources, so it cannot be deleted.');
  store.tx(() => {
    for (const e of envs) {
      for (const v of store.where('environment_variables', (x) => x.owner_type === 'environment' && x.owner_id === e.id)) store.delete('environment_variables', v.id);
      store.delete('environments', e.id);
    }
    // Project-scoped shared variables go with the project (MOD).
    for (const v of store.where('environment_variables', (x) => x.owner_type === 'project' && x.owner_id === project.id)) store.delete('environment_variables', v.id);
    store.delete('projects', project.id);
  });
}

export function createEnvironment(project: Project, name: string, description: string | null = null): Environment {
  if (!name?.trim()) throw new HttpError(422, 'The name field is required.');
  const { store } = ctx();
  if (store.all('environments').some((e) => e.project_id === project.id && e.name.toLowerCase() === name.trim().toLowerCase())) {
    throw new HttpError(409, 'Environment with this name already exists.');
  }
  return store.insert('environments', { name: name.trim(), description, project_id: project.id });
}

export function deleteEnvironment(env: Environment): void {
  if (resourcesIn(env.id).length > 0) throw new HttpError(400, 'Environment has resources, so it cannot be deleted.');
  const { store } = ctx();
  store.tx(() => {
    for (const v of store.where('environment_variables', (x) => x.owner_type === 'environment' && x.owner_id === env.id)) store.delete('environment_variables', v.id);
    store.delete('environments', env.id);
  });
}

/** Projects list ordered by lower-cased name (MOD). */
export function sortProjects(list: Project[]): Project[] {
  return [...list].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

const PRIORITY = ['production', 'staging', 'development'];
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** production, staging, development first (case-insensitive), then natural case-insensitive order (MOD compareNames). */
export function compareEnvironmentNames(a: string, b: string): number {
  const ia = PRIORITY.indexOf(a.toLowerCase());
  const ib = PRIORITY.indexOf(b.toLowerCase());
  if (ia !== -1 || ib !== -1) {
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  }
  return collator.compare(a, b);
}

export function sortEnvironments(list: Environment[]): Environment[] {
  return [...list].sort((a, b) => compareEnvironmentNames(a.name, b.name));
}

export interface ResourceRef { type: 'application' | 'database' | 'service'; id: number; uuid: string; name: string; status: string; }

export function resourcesIn(environmentId: number): ResourceRef[] {
  const { store } = ctx();
  return [
    ...store.where('applications', (a) => a.environment_id === environmentId).map((a) => ({ type: 'application' as const, id: a.id, uuid: a.uuid, name: a.name, status: a.status })),
    ...store.where('databases', (a) => a.environment_id === environmentId).map((a) => ({ type: 'database' as const, id: a.id, uuid: a.uuid, name: a.name, status: a.status })),
    ...store.where('services', (a) => a.environment_id === environmentId).map((a) => ({ type: 'service' as const, id: a.id, uuid: a.uuid, name: a.name, status: a.status })),
  ];
}

/** Finds an environment of a project by uuid or by name (`environment_name_or_uuid`, API). */
export function findEnvironment(project: Project, nameOrUuid: string): Environment | undefined {
  return ctx().store.all('environments').find((e) => e.project_id === project.id && (e.uuid === nameOrUuid || e.name === nameOrUuid));
}
