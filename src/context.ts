// Process-wide context: the store, the data directory and the product version.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import type { Store } from './store.ts';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

export const VERSION: string = pkg.version;

export interface Context {
  store: Store;
  dataDir: string;
  /** When true, servers and deployments run against a fake executor (tests). */
  fake: boolean;
}

let current: Context | null = null;

export function setContext(c: Context): void { current = c; }

export function ctx(): Context {
  if (!current) throw new Error('context not initialised');
  return current;
}

export function defaultDataDir(): string {
  return process.env.COOLIFY_DATA ?? join(homedir(), 'Library', 'Application Support', 'coolify-macos');
}

export function ensureDir(p: string, mode = 0o700): string {
  mkdirSync(p, { recursive: true, mode });
  return p;
}
