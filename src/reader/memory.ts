// The code reader's memory. Each unit of code (the repository's own code, or one package at one exact version) is
// assessed once; the assessment is kept under the fingerprint of its exact bytes and used again only when the very
// same bytes turn up. One changed byte gives another fingerprint, and so a fresh reading.
//
// This is not a list of bad code from somewhere else: it holds only what this app itself read on this Mac.
// (The owner, 28 November 2026, asked whether assessments may be remembered: "Yes, remember".)
//
// Kept in SQLite, so a half-finished write can never be read back as an empty memory.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Mark, UnitKind } from './scan.ts';

export type Level = 'ok' | 'warn' | 'stop';
export const worse = (a: Level, b: Level): Level => (a === 'stop' || b === 'stop' ? 'stop' : a === 'warn' || b === 'warn' ? 'warn' : 'ok');

export interface Assessment {
  fingerprint: string;
  kind: UnitKind;
  name: string;
  version: string | null;
  at: string;
  /** Who read it: the rules alone, or an AI as well. */
  by: 'rules' | 'ai';
  level: Level;
  /** What it does, in a plain sentence. Null when only the rules read it. */
  does: string | null;
  /** Why it is not simply "ok", in plain words. */
  reasons: string[];
  /** Internet host names it is expected to contact. */
  hosts: string[];
  marks: Mark[];
}

/** Bumped when the rules or the questions asked of the AI change in a way that makes old assessments worth less. */
export const READER_VERSION = 1;

export class Memory {
  private db: DatabaseSync;
  constructor(dataDir: string) {
    const dir = join(dataDir, 'reader');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(dir, 'memory.sqlite'));
    this.db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS assessments (fingerprint TEXT PRIMARY KEY, reader INTEGER NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  }
  /** The fingerprints already assessed with the current rules. `needAi` leaves out those only the rules have read. */
  known(needAi: boolean): string[] {
    const rows = this.db.prepare(`SELECT fingerprint FROM assessments WHERE reader = ?${needAi ? " AND by = 'ai'" : ''}`).all(READER_VERSION) as Array<{ fingerprint: string }>;
    return rows.map((r) => r.fingerprint);
  }
  get(fingerprint: string): Assessment | null {
    const row = this.db.prepare('SELECT data FROM assessments WHERE fingerprint = ? AND reader = ?').get(fingerprint, READER_VERSION) as { data: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.data) as Assessment; } catch { return null; }
  }
  put(a: Assessment): void {
    this.db.prepare('INSERT OR REPLACE INTO assessments (fingerprint, reader, by, at, data) VALUES (?, ?, ?, ?, ?)').run(a.fingerprint, READER_VERSION, a.by, a.at, JSON.stringify(a));
  }
  count(): number { return (this.db.prepare('SELECT COUNT(*) AS n FROM assessments').get() as { n: number }).n; }
  setting(key: string): string | null {
    return (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
  }
  setSetting(key: string, value: string): void {
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);
  }
  close(): void { this.db.close(); }
}

const open = new Map<string, Memory>();
/** The one memory for a data folder. */
export function memoryFor(dataDir: string): Memory {
  let m = open.get(dataDir);
  if (!m) { m = new Memory(dataDir); open.set(dataDir, m); }
  return m;
}
