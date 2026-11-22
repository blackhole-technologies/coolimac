// Teams, users, roles and API tokens (R-3, R-4).
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { ctx } from './context.ts';
import { sha256 } from './crypto.ts';
import { randomToken } from './ids.ts';
import type { Ability, ApiToken, RoleName, Team, User } from './types.ts';

export const ROLE_RANK: Record<RoleName, number> = { member: 1, admin: 2, owner: 3 };
export const ABILITIES: Ability[] = ['read', 'read:sensitive', 'write', 'write:sensitive', 'deploy', 'delete', 'root'];

export function roleAtLeast(role: RoleName | null | undefined, min: RoleName): boolean {
  return !!role && ROLE_RANK[role] >= ROLE_RANK[min];
}

export class HttpError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body ?? { message };
  }
}

export function rootTeam(): Team {
  const t = ctx().store.all('teams').find((x) => x.is_root);
  if (!t) throw new Error('root team missing');
  return t;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [, salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const a = scryptSync(password, Buffer.from(salt, 'hex'), 64);
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The first registered user becomes the owner of the root team (instance admin, R-3). */
export function registerRootUser(name: string, email: string, password: string): User {
  const { store } = ctx();
  if (store.all('users').length) throw new HttpError(403, 'Registration is closed.');
  validateCredentials(name, email, password);
  return store.tx(() => {
    const root = rootTeam();
    const user = store.insert('users', { id: 0, name: name.trim(), email: email.trim().toLowerCase(), current_team_id: root.id, password_hash: hashPassword(password) });
    store.insert('memberships', { team_id: root.id, user_id: user.id, role: 'owner' });
    return user;
  });
}

function validateCredentials(name: string, email: string, password: string): void {
  if (!name?.trim()) throw new HttpError(422, 'The name field is required.');
  if (!/^[^@\s]+@[^@\s]+$/.test(email ?? '')) throw new HttpError(422, 'The email field must be a valid email address.');
  if ((password ?? '').length < 8) throw new HttpError(422, 'The password field must be at least 8 characters.');
}

export function createUser(name: string, email: string, password: string): User {
  const { store } = ctx();
  validateCredentials(name, email, password);
  return store.tx(() => {
    if (store.all('users').some((u) => u.email.toLowerCase() === email.toLowerCase())) throw new HttpError(422, 'A user with this email already exists.');
    // Every user has a personal team (AG).
    const team = store.insert('teams', { name: `${name}'s Team`, description: null, personal_team: true, is_root: false });
    const user = store.insert('users', { name, email: email.trim().toLowerCase(), current_team_id: team.id, password_hash: hashPassword(password) });
    store.insert('memberships', { team_id: team.id, user_id: user.id, role: 'owner' });
    return user;
  });
}

export function createTeam(name: string, description: string | null, owner: User): Team {
  const { store } = ctx();
  return store.tx(() => {
    const team = store.insert('teams', { name, description, personal_team: false, is_root: false });
    store.insert('memberships', { team_id: team.id, user_id: owner.id, role: 'owner' });
    return team;
  });
}

export function roleIn(teamId: number, userId: number): RoleName | null {
  return ctx().store.all('memberships').find((m) => m.team_id === teamId && m.user_id === userId)?.role ?? null;
}

export function teamsOf(userId: number): Team[] {
  const { store } = ctx();
  const ids = new Set(store.all('memberships').filter((m) => m.user_id === userId).map((m) => m.team_id));
  return store.all('teams').filter((t) => ids.has(t.id));
}

export function membersOf(teamId: number): Array<User & { role: RoleName }> {
  const { store } = ctx();
  return store.all('memberships').filter((m) => m.team_id === teamId).flatMap((m) => {
    const u = store.get('users', m.user_id);
    return u ? [{ ...u, role: m.role }] : [];
  });
}

/** Instance admins are the root team's admins and owners (AG). */
export function isInstanceAdmin(userId: number): boolean {
  return roleAtLeast(roleIn(rootTeam().id, userId), 'admin');
}

export function createToken(name: string, teamId: number, userId: number, abilities: Ability[]): { token: ApiToken; plain: string } {
  const valid = abilities.filter((a) => ABILITIES.includes(a));
  if (valid.length === 0) throw new HttpError(422, 'Select at least one ability.');
  const { store } = ctx();
  const secret = randomToken(30);
  const token = store.insert('api_tokens', { name, team_id: teamId, user_id: userId, abilities: valid, token_hash: '', last_used_at: null });
  const plain = `${token.id}|${secret}`;
  store.update('api_tokens', token.id, { token_hash: sha256(secret) });
  return { token, plain };
}

export function findToken(bearer: string): ApiToken | null {
  const [idPart, secret] = bearer.includes('|') ? bearer.split('|', 2) : [null, bearer];
  const hash = sha256(secret ?? '');
  const { store } = ctx();
  const candidates = idPart ? [store.get('api_tokens', Number(idPart))].filter(Boolean) as ApiToken[] : store.all('api_tokens');
  return candidates.find((t) => t.token_hash === hash) ?? null;
}

export function tokenHas(token: { abilities: Ability[] }, ability: Ability): boolean {
  if (token.abilities.includes('root')) return true;
  if (token.abilities.includes(ability)) return true;
  // A sensitive ability implies its plain counterpart.
  if (ability === 'read' && token.abilities.includes('read:sensitive')) return true;
  if (ability === 'write' && token.abilities.includes('write:sensitive')) return true;
  return false;
}

/** Abilities a UI session gets from the user's role in the current team (R-4). */
export function abilitiesForRole(role: RoleName): Ability[] {
  if (role === 'owner' || role === 'admin') return ['read', 'read:sensitive', 'write', 'write:sensitive', 'deploy', 'delete'];
  // A member gets no access to credentials or security settings by membership alone.
  return ['read', 'write', 'deploy'];
}
