// Document store on node:sqlite. All rows are held in memory and written through on every change.
// Because Node runs domain code on one thread and every write here is synchronous, a function that
// reads and writes without awaiting is atomic, which stands in for upstream's `FOR UPDATE` locks (QUE).
import { DatabaseSync } from 'node:sqlite';
import { newId } from './ids.ts';
import type { Kind, Kinds, LogEntry, Row } from './types.ts';

type Listener = (kind: Kind, row: Row, op: 'insert' | 'update' | 'delete') => void;

export const SCHEMA_VERSION = 1;

export class Store {
  readonly db: DatabaseSync;
  private tables = new Map<Kind, Map<number, Row>>();
  private uuidIndex = new Map<string, Map<string, number>>();
  private seq = new Map<Kind, number>();
  private listeners: Listener[] = [];
  private depth = 0;
  migrating = true;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  }

  /** Runs pending storage migrations; while it runs, /api/health answers 503 (R-27). */
  migrate(): void {
    this.migrating = true;
    this.db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS docs (kind TEXT NOT NULL, id INTEGER NOT NULL, uuid TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (kind, id));
      CREATE INDEX IF NOT EXISTS docs_uuid ON docs(kind, uuid);
      CREATE TABLE IF NOT EXISTS deployment_logs (deployment_id INTEGER NOT NULL, ord INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (deployment_id, ord));`);
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version') as { value: string } | undefined;
    const current = row ? Number(row.value) : 0;
    if (current < SCHEMA_VERSION) {
      this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('schema_version', String(SCHEMA_VERSION));
    }
    this.load();
    this.migrating = false;
  }

  private load(): void {
    this.tables.clear();
    this.uuidIndex.clear();
    const rows = this.db.prepare('SELECT kind, id, uuid, data FROM docs ORDER BY kind, id').all() as Array<{ kind: Kind; id: number; uuid: string; data: string }>;
    for (const r of rows) {
      const doc = JSON.parse(r.data) as Row;
      this.table(r.kind).set(r.id, doc);
      this.index(r.kind).set(r.uuid, r.id);
      this.seq.set(r.kind, Math.max(this.seq.get(r.kind) ?? 0, r.id));
    }
    const logs = this.db.prepare('SELECT deployment_id, data FROM deployment_logs ORDER BY deployment_id, ord').all() as Array<{ deployment_id: number; data: string }>;
    const deployments = this.table('deployments') as Map<number, Kinds['deployments']>;
    for (const d of deployments.values()) d.logs = [];
    for (const l of logs) deployments.get(l.deployment_id)?.logs.push(JSON.parse(l.data) as LogEntry);
  }

  private table(kind: Kind): Map<number, Row> {
    let t = this.tables.get(kind);
    if (!t) { t = new Map(); this.tables.set(kind, t); }
    return t;
  }

  private index(kind: Kind): Map<string, number> {
    let t = this.uuidIndex.get(kind);
    if (!t) { t = new Map(); this.uuidIndex.set(kind, t); }
    return t;
  }

  onChange(l: Listener): void { this.listeners.push(l); }

  all<K extends Kind>(kind: K): Kinds[K][] {
    return [...this.table(kind).values()] as Kinds[K][];
  }

  where<K extends Kind>(kind: K, pred: (r: Kinds[K]) => boolean): Kinds[K][] {
    return this.all(kind).filter(pred);
  }

  get<K extends Kind>(kind: K, id: number | null | undefined): Kinds[K] | undefined {
    if (id === null || id === undefined) return undefined;
    return this.table(kind).get(id) as Kinds[K] | undefined;
  }

  byUuid<K extends Kind>(kind: K, uuid: string | null | undefined): Kinds[K] | undefined {
    if (!uuid) return undefined;
    const id = this.index(kind).get(uuid);
    return id === undefined ? undefined : this.get(kind, id);
  }

  /** Inserts a row; a public uuid is generated when none is supplied (R-2). */
  insert<K extends Kind>(kind: K, data: Omit<Kinds[K], 'id' | 'uuid' | 'created_at' | 'updated_at'> & { uuid?: string; id?: number }): Kinds[K] {
    const now = new Date().toISOString();
    const id = data.id ?? (this.seq.get(kind) ?? 0) + 1;
    this.seq.set(kind, Math.max(this.seq.get(kind) ?? 0, id));
    const row = { ...data, id, uuid: data.uuid ?? newId(), created_at: now, updated_at: now } as unknown as Kinds[K];
    if (this.index(kind).has(row.uuid)) throw new Error(`Duplicate uuid ${row.uuid} in ${kind}`);
    this.table(kind).set(id, row);
    this.index(kind).set(row.uuid, id);
    this.persist(kind, row);
    this.emit(kind, row, 'insert');
    return row;
  }

  update<K extends Kind>(kind: K, id: number, patch: Partial<Kinds[K]>): Kinds[K] {
    const row = this.get(kind, id);
    if (!row) throw new Error(`${kind} ${id} not found`);
    Object.assign(row, patch, { updated_at: new Date().toISOString() });
    this.persist(kind, row);
    this.emit(kind, row, 'update');
    return row;
  }

  delete(kind: Kind, id: number): void {
    const row = this.table(kind).get(id);
    if (!row) return;
    this.table(kind).delete(id);
    this.index(kind).delete(row.uuid);
    this.db.prepare('DELETE FROM docs WHERE kind = ? AND id = ?').run(kind, id);
    if (kind === 'deployments') this.db.prepare('DELETE FROM deployment_logs WHERE deployment_id = ?').run(id);
    this.emit(kind, row, 'delete');
  }

  /** Appends one deployment log entry atomically (ADQ addLogEntry). */
  appendLog(deploymentId: number, entry: Omit<LogEntry, 'order'>): LogEntry {
    const d = this.get('deployments', deploymentId);
    if (!d) throw new Error('deployment not found');
    const full: LogEntry = { ...entry, order: d.logs.length + 1 };
    d.logs.push(full);
    this.db.prepare('INSERT INTO deployment_logs (deployment_id, ord, data) VALUES (?, ?, ?)').run(deploymentId, full.order, JSON.stringify(full));
    this.emit('deployments', d, 'update');
    return full;
  }

  /** Runs fn inside one SQLite transaction (nested calls join the outer one). */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.depth++;
    this.db.exec('BEGIN');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      this.load();
      throw e;
    } finally {
      this.depth--;
    }
  }

  private persist(kind: Kind, row: Row): void {
    let data: string;
    if (kind === 'deployments') {
      const { logs: _logs, ...rest } = row as Kinds['deployments'];
      data = JSON.stringify(rest);
    } else data = JSON.stringify(row);
    this.db.prepare('INSERT OR REPLACE INTO docs (kind, id, uuid, data) VALUES (?, ?, ?, ?)').run(kind, row.id, row.uuid, data);
  }

  private emit(kind: Kind, row: Row, op: 'insert' | 'update' | 'delete'): void {
    for (const l of this.listeners) {
      try { l(kind, row, op); } catch { /* listeners never break writes */ }
    }
  }

  close(): void { this.db.close(); }
}
