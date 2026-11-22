// Environment variables (R-24): per resource and shared at team/project/environment/server scope.
import { ctx } from './context.ts';
import { decrypt, encrypt } from './crypto.ts';
import { HttpError } from './teams.ts';
import type { EnvOwnerType, EnvironmentVariable } from './types.ts';

export const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

export interface EnvInput {
  key: string; value?: string | null; comment?: string | null;
  is_literal?: boolean; is_multiline?: boolean; is_preview?: boolean; is_runtime?: boolean; is_buildtime?: boolean;
  is_shown_once?: boolean; is_shared?: boolean; is_required?: boolean;
}

export function envsOf(ownerType: EnvOwnerType, ownerId: number, opts: { preview?: boolean } = {}): EnvironmentVariable[] {
  return ctx().store.where('environment_variables', (v) => v.owner_type === ownerType && v.owner_id === ownerId && (opts.preview === undefined || v.is_preview === opts.preview))
    .sort((a, b) => a.order - b.order || a.id - b.id);
}

/** Creates or updates a variable by key. New variables default to runtime and build-time (MOD). */
export function upsertEnv(ownerType: EnvOwnerType, ownerId: number, input: EnvInput): EnvironmentVariable {
  if (!input.key || !ENV_KEY.test(input.key)) throw new HttpError(422, `Invalid environment variable key: ${input.key ?? ''}`);
  const { store } = ctx();
  const preview = !!input.is_preview;
  const existing = store.all('environment_variables').find((v) => v.owner_type === ownerType && v.owner_id === ownerId && v.key === input.key && v.is_preview === preview);
  if (existing) return updateEnv(existing, input);
  const order = envsOf(ownerType, ownerId).length + 1;
  return store.insert('environment_variables', {
    key: input.key, value: encrypt(input.value ?? ''), comment: input.comment ?? null, owner_type: ownerType, owner_id: ownerId,
    is_literal: input.is_literal ?? false, is_multiline: input.is_multiline ?? false, is_preview: preview,
    is_runtime: input.is_runtime ?? true, is_buildtime: input.is_buildtime ?? true,
    is_shown_once: input.is_shown_once ?? false, is_shared: input.is_shared ?? ['team', 'project', 'environment', 'server'].includes(ownerType),
    is_required: input.is_required ?? false, order,
  });
}

export function updateEnv(v: EnvironmentVariable, input: Partial<EnvInput>): EnvironmentVariable {
  const patch: Partial<EnvironmentVariable> = {};
  if (input.value !== undefined && input.value !== null) patch.value = encrypt(input.value); // a new value can replace a locked one
  for (const k of ['comment', 'is_literal', 'is_multiline', 'is_runtime', 'is_buildtime', 'is_required'] as const) {
    if (input[k] !== undefined) (patch as Record<string, unknown>)[k] = input[k];
  }
  // is_shown_once is a permanent lock: setting it false never unlocks it (MOD).
  if (input.is_shown_once === true) patch.is_shown_once = true;
  return ctx().store.update('environment_variables', v.id, patch);
}

export function deleteEnv(v: EnvironmentVariable): void { ctx().store.delete('environment_variables', v.id); }

export function plainValue(v: EnvironmentVariable): string { return decrypt(v.value); }

/** Public shape: value hidden when locked (shown once) or when the caller may not see sensitive data. */
export function serializeEnv(v: EnvironmentVariable, canSeeSensitive: boolean): Record<string, unknown> {
  const { value: _enc, owner_id: _o, ...rest } = v;
  const hidden = v.is_shown_once || !canSeeSensitive;
  return { ...rest, value: hidden ? null : plainValue(v), real_value: hidden ? null : plainValue(v) };
}

/** Resolves `{{team.KEY}}`, `{{project.KEY}}`, `{{environment.KEY}}`, `{{server.KEY}}` references to shared variables. */
export function resolveShared(value: string, scopes: Partial<Record<'team' | 'project' | 'environment' | 'server', number>>): string {
  return value.replace(/\{\{\s*(team|project|environment|server)\.([A-Za-z0-9_.-]+)\s*\}\}/g, (m, scope: 'team' | 'project' | 'environment' | 'server', key: string) => {
    const id = scopes[scope];
    if (id === undefined) return m;
    const found = envsOf(scope, id).find((v) => v.key === key);
    return found ? plainValue(found) : m;
  });
}

export function formatDotenv(vars: Array<{ key: string; value: string; is_literal?: boolean; is_multiline?: boolean }>): string {
  return vars.map((v) => {
    const needsQuote = /[\s"'$`\\#]/.test(v.value) || v.value.includes('\n');
    if (!needsQuote) return `${v.key}=${v.value}`;
    if (v.is_literal || !v.value.includes("'")) return `${v.key}='${v.value.replace(/'/g, `'\\''`)}'`;
    return `${v.key}="${v.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`')}"`;
  }).join('\n') + '\n';
}
