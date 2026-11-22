// Standalone databases: nine engines (R-25).
import { ctx } from './context.ts';
import { decrypt, encrypt } from './crypto.ts';
import { defaultLabels, slug, toComposeLabels } from './docker.ts';
import { emit } from './events.ts';
import { newId, randomPassword } from './ids.ts';
import { envsOf, formatDotenv, plainValue } from './envvars.ts';
import { notify } from './notifications.ts';
import { q, run, writeRemoteFile } from './shell.ts';
import { HttpError } from './teams.ts';
import type { BackupExecution, DatabaseBackup, DatabaseEngine, Destination, Environment, Server, StandaloneDatabase } from './types.ts';

interface EngineSpec {
  image: string;
  port: number;
  dataPath: string;
  credentials: () => Record<string, string>;
  env: (c: Record<string, string>) => Record<string, string>;
  command?: (c: Record<string, string>) => string[];
  healthcheck: (c: Record<string, string>) => string[];
  internalUrl: (host: string, c: Record<string, string>) => string;
  /** Dump command run inside the container; writes the dump to stdout. */
  dump?: (c: Record<string, string>) => string;
  ext: string;
}

export const ENGINES: Record<DatabaseEngine, EngineSpec> = {
  postgresql: {
    image: 'postgres:17-alpine', port: 5432, dataPath: '/var/lib/postgresql/data', ext: 'dmp',
    credentials: () => ({ postgres_user: 'postgres', postgres_password: randomPassword(), postgres_db: 'postgres' }),
    env: (c) => ({ POSTGRES_USER: c.postgres_user!, POSTGRES_PASSWORD: c.postgres_password!, POSTGRES_DB: c.postgres_db! }),
    healthcheck: (c) => ['CMD-SHELL', `pg_isready -U ${c.postgres_user} -d ${c.postgres_db}`],
    internalUrl: (h, c) => `postgres://${c.postgres_user}:${c.postgres_password}@${h}:5432/${c.postgres_db}`,
    dump: (c) => `pg_dump --format=custom --no-acl --no-owner --username ${q(c.postgres_user!)} ${q(c.postgres_db!)}`,
  },
  mysql: {
    image: 'mysql:8', port: 3306, dataPath: '/var/lib/mysql', ext: 'sql',
    credentials: () => ({ mysql_root_password: randomPassword(), mysql_user: 'mysql', mysql_password: randomPassword(), mysql_database: 'default' }),
    env: (c) => ({ MYSQL_ROOT_PASSWORD: c.mysql_root_password!, MYSQL_USER: c.mysql_user!, MYSQL_PASSWORD: c.mysql_password!, MYSQL_DATABASE: c.mysql_database! }),
    healthcheck: (c) => ['CMD', 'mysqladmin', 'ping', '-h', '127.0.0.1', '-uroot', `-p${c.mysql_root_password}`],
    internalUrl: (h, c) => `mysql://${c.mysql_user}:${c.mysql_password}@${h}:3306/${c.mysql_database}`,
    dump: (c) => `mysqldump -u root -p${q(c.mysql_root_password!)} ${q(c.mysql_database!)}`,
  },
  mariadb: {
    image: 'mariadb:11', port: 3306, dataPath: '/var/lib/mysql', ext: 'sql',
    credentials: () => ({ mariadb_root_password: randomPassword(), mariadb_user: 'mariadb', mariadb_password: randomPassword(), mariadb_database: 'default' }),
    env: (c) => ({ MARIADB_ROOT_PASSWORD: c.mariadb_root_password!, MARIADB_USER: c.mariadb_user!, MARIADB_PASSWORD: c.mariadb_password!, MARIADB_DATABASE: c.mariadb_database! }),
    healthcheck: () => ['CMD', 'healthcheck.sh', '--connect', '--innodb_initialized'],
    internalUrl: (h, c) => `mysql://${c.mariadb_user}:${c.mariadb_password}@${h}:3306/${c.mariadb_database}`,
    dump: (c) => `mariadb-dump -u root -p${q(c.mariadb_root_password!)} ${q(c.mariadb_database!)}`,
  },
  mongodb: {
    image: 'mongo:8', port: 27017, dataPath: '/data/db', ext: 'archive',
    credentials: () => ({ mongo_initdb_root_username: 'root', mongo_initdb_root_password: randomPassword(), mongo_initdb_database: 'default' }),
    env: (c) => ({ MONGO_INITDB_ROOT_USERNAME: c.mongo_initdb_root_username!, MONGO_INITDB_ROOT_PASSWORD: c.mongo_initdb_root_password!, MONGO_INITDB_DATABASE: c.mongo_initdb_database! }),
    healthcheck: () => ['CMD', 'mongosh', '--quiet', '--eval', "db.adminCommand('ping')"],
    internalUrl: (h, c) => `mongodb://${c.mongo_initdb_root_username}:${c.mongo_initdb_root_password}@${h}:27017/?directConnection=true`,
    dump: (c) => `mongodump --archive --authenticationDatabase=admin -u ${q(c.mongo_initdb_root_username!)} -p ${q(c.mongo_initdb_root_password!)}`,
  },
  redis: {
    image: 'redis:7.2', port: 6379, dataPath: '/data', ext: 'rdb',
    credentials: () => ({ redis_password: randomPassword() }),
    env: (c) => ({ REDIS_PASSWORD: c.redis_password! }),
    command: (c) => ['redis-server', '--requirepass', c.redis_password!, '--appendonly', 'yes'],
    healthcheck: (c) => ['CMD-SHELL', `redis-cli -a ${c.redis_password} --no-auth-warning ping | grep PONG`],
    internalUrl: (h, c) => `redis://default:${c.redis_password}@${h}:6379/0`,
    dump: (c) => `redis-cli -a ${q(c.redis_password!)} --no-auth-warning SAVE >/dev/null && cat /data/dump.rdb`,
  },
  keydb: {
    image: 'eqalpha/keydb:latest', port: 6379, dataPath: '/data', ext: 'rdb',
    credentials: () => ({ keydb_password: randomPassword() }),
    env: (c) => ({ KEYDB_PASSWORD: c.keydb_password! }),
    command: (c) => ['keydb-server', '--requirepass', c.keydb_password!, '--appendonly', 'yes'],
    healthcheck: (c) => ['CMD-SHELL', `keydb-cli -a ${c.keydb_password} --no-auth-warning ping | grep PONG`],
    internalUrl: (h, c) => `redis://:${c.keydb_password}@${h}:6379/0`,
    dump: (c) => `keydb-cli -a ${q(c.keydb_password!)} --no-auth-warning SAVE >/dev/null && cat /data/dump.rdb`,
  },
  dragonfly: {
    image: 'docker.dragonflydb.io/dragonflydb/dragonfly:latest', port: 6379, dataPath: '/data', ext: 'dfs',
    credentials: () => ({ dragonfly_password: randomPassword() }),
    env: (c) => ({ DRAGONFLY_PASSWORD: c.dragonfly_password! }),
    command: (c) => ['dragonfly', '--requirepass', c.dragonfly_password!],
    healthcheck: (c) => ['CMD-SHELL', `redis-cli -a ${c.dragonfly_password} --no-auth-warning ping | grep PONG`],
    internalUrl: (h, c) => `redis://:${c.dragonfly_password}@${h}:6379/0`,
  },
  clickhouse: {
    image: 'clickhouse/clickhouse-server:25.8', port: 8123, dataPath: '/var/lib/clickhouse', ext: 'native',
    credentials: () => ({ clickhouse_admin_user: 'default', clickhouse_admin_password: randomPassword() }),
    env: (c) => ({ CLICKHOUSE_USER: c.clickhouse_admin_user!, CLICKHOUSE_PASSWORD: c.clickhouse_admin_password!, CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT: '1' }),
    healthcheck: () => ['CMD-SHELL', 'wget -qO- http://127.0.0.1:8123/ping || exit 1'],
    internalUrl: (h, c) => `clickhouse://${c.clickhouse_admin_user}:${c.clickhouse_admin_password}@${h}:9000`,
  },
  sqlite: {
    // Upstream's sqlite resource body is not in the vault; design choice: a volume-backed SQLite file in an alpine container.
    image: 'alpine:3.22', port: 0, dataPath: '/data', ext: 'sqlite',
    credentials: () => ({ sqlite_file: '/data/database.sqlite' }),
    env: () => ({}),
    command: (c) => ['sh', '-c', `apk add --no-cache sqlite >/dev/null && touch ${c.sqlite_file} && exec tail -f /dev/null`],
    healthcheck: (c) => ['CMD-SHELL', `test -f ${c.sqlite_file} && command -v sqlite3`],
    internalUrl: (_h, c) => `sqlite://${c.sqlite_file}`,
    dump: (c) => `sqlite3 ${q(c.sqlite_file!)} '.backup /tmp/backup.sqlite' && cat /tmp/backup.sqlite`,
  },
};

export const ENGINE_NAMES = Object.keys(ENGINES) as DatabaseEngine[];

function plainCredentials(db: StandaloneDatabase): Record<string, string> {
  return Object.fromEntries(Object.entries(db.credentials).map(([k, v]) => [k, decrypt(v)]));
}

export function serverOfDatabase(db: StandaloneDatabase): Server {
  const { store } = ctx();
  const s = store.get('servers', store.get('destinations', db.destination_id)?.server_id);
  if (!s) throw new HttpError(404, 'Server not found.');
  return s;
}

export function teamOfDatabase(db: StandaloneDatabase): number {
  const { store } = ctx();
  return store.get('projects', store.get('environments', db.environment_id)?.project_id)?.team_id ?? 0;
}

export function createDatabase(engine: DatabaseEngine, environment: Environment, destination: Destination, input: { name?: string; description?: string | null; image?: string; is_public?: boolean; public_port?: number | null; credentials?: Record<string, string>; limits_memory?: string; limits_cpus?: string } = {}): StandaloneDatabase {
  const spec = ENGINES[engine];
  if (!spec) throw new HttpError(422, `Invalid database type: ${engine}`);
  const creds = { ...spec.credentials(), ...(input.credentials ?? {}) };
  return ctx().store.insert('databases', {
    engine, name: input.name?.trim() || `${engine}-database`, description: input.description ?? null, environment_id: environment.id, destination_id: destination.id,
    image: input.image || spec.image, status: 'exited', is_public: !!input.is_public, public_port: input.public_port ?? null,
    credentials: Object.fromEntries(Object.entries(creds).map(([k, v]) => [k, encrypt(v)])),
    persistent_storages: [{ uuid: newId(), name: `${engine}-data`, mount_path: spec.dataPath, host_path: null }],
    limits_memory: input.limits_memory ?? '0', limits_cpus: input.limits_cpus ?? '0', backups: [], last_online_at: null,
  });
}

export function databaseView(db: StandaloneDatabase, sensitive: boolean): Record<string, unknown> {
  const creds = plainCredentials(db);
  const { credentials: _c, ...rest } = db;
  const spec = ENGINES[db.engine];
  const server = (() => { try { return serverOfDatabase(db); } catch { return null; } })();
  return {
    ...rest,
    database_type: `standalone-${db.engine}`, server_uuid: server?.uuid ?? null, environment_uuid: ctx().store.get("environments", db.environment_id)?.uuid, project_uuid: ctx().store.get("projects", ctx().store.get("environments", db.environment_id)?.project_id)?.uuid,
    ...(sensitive ? creds : Object.fromEntries(Object.keys(creds).map((k) => [k, null]))),
    internal_db_url: sensitive ? spec.internalUrl(db.uuid, creds) : null,
    external_db_url: sensitive && db.is_public && db.public_port && server ? spec.internalUrl(server.ip, creds).replace(`${db.uuid}:${spec.port}`, `${server.ip}:${db.public_port}`).replace(`@${server.ip}:${spec.port}`, `@${server.ip}:${db.public_port}`) : null,
  };
}

export function databaseCompose(db: StandaloneDatabase): Record<string, unknown> {
  const { store } = ctx();
  const spec = ENGINES[db.engine];
  const creds = plainCredentials(db);
  const env = store.get('environments', db.environment_id)!;
  const project = store.get('projects', env.project_id)!;
  const network = store.get('destinations', db.destination_id)?.network ?? 'coolify';
  const labels = toComposeLabels(defaultLabels({ uuid: db.uuid, name: db.uuid, projectName: project.name, resourceName: db.name, environment: env.name, type: 'database', subType: db.engine }));
  const extraEnv = Object.fromEntries(envsOf('database', db.id).map((v) => [v.key, plainValue(v)]));
  const volumes: Record<string, unknown> = {};
  const svc: Record<string, unknown> = {
    image: db.image, container_name: db.uuid, restart: 'unless-stopped', networks: { [network]: { aliases: [db.uuid] } }, labels,
    environment: { ...spec.env(creds), ...extraEnv },
    healthcheck: { test: spec.healthcheck(creds), interval: '5s', timeout: '5s', retries: 10, start_period: '5s' },
    volumes: db.persistent_storages.map((s) => {
      if (s.host_path) return `${s.host_path}:${s.mount_path}`;
      const name = `${slug(s.name)}-${db.uuid}`;
      volumes[name] = { name, external: false };
      return `${name}:${s.mount_path}`;
    }),
  };
  if (spec.command) svc.command = spec.command(creds);
  if (db.is_public && db.public_port && spec.port) svc.ports = [`${db.public_port}:${spec.port}`];
  if (db.limits_memory !== '0') svc.mem_limit = db.limits_memory;
  if (db.limits_cpus !== '0') svc.cpus = Number(db.limits_cpus);
  return { services: { [db.uuid]: svc }, networks: { [network]: { name: network, external: true } }, volumes };
}

function setDbStatus(db: StandaloneDatabase, status: string): void {
  const fresh = ctx().store.get('databases', db.id);
  if (!fresh || fresh.status === status) return;
  ctx().store.update('databases', db.id, { status, ...(status.startsWith('running') ? { last_online_at: new Date().toISOString() } : {}) });
  emit(teamOfDatabase(fresh), 'DatabaseStatusChanged', { uuid: fresh.uuid, status });
}

export function databaseDir(db: StandaloneDatabase, server: Server): string { return `${server.data_root}/databases/${db.uuid}`; }

export async function startDatabase(db: StandaloneDatabase): Promise<{ ok: boolean; output: string }> {
  const server = serverOfDatabase(db);
  const dir = databaseDir(db, server);
  const network = ctx().store.get('destinations', db.destination_id)?.network ?? 'coolify';
  setDbStatus(db, 'starting');
  await run(server, `docker network inspect ${q(network)} >/dev/null 2>&1 || docker network create --attachable ${q(network)} >/dev/null`);
  await writeRemoteFile(server, `${dir}/docker-compose.yml`, JSON.stringify(databaseCompose(db), null, 2), '600');
  await writeRemoteFile(server, `${dir}/.env`, formatDotenv(envsOf('database', db.id).map((v) => ({ key: v.key, value: plainValue(v) }))), '600');
  const r = await run(server, `cd ${q(dir)} && docker compose --project-name ${q(db.uuid)} up -d`, { timeoutMs: 900000 });
  setDbStatus(db, r.code === 0 ? 'running:starting' : 'exited');
  return { ok: r.code === 0, output: (r.stdout + r.stderr).trim() };
}

export async function stopDatabase(db: StandaloneDatabase): Promise<void> {
  const server = serverOfDatabase(db);
  await run(server, `docker rm -f ${q(db.uuid)}`, { timeoutMs: 120000 });
  setDbStatus(db, 'exited');
}

export async function restartDatabase(db: StandaloneDatabase): Promise<{ ok: boolean; output: string }> {
  await stopDatabase(db);
  return startDatabase(ctx().store.get('databases', db.id)!);
}

export async function deleteDatabase(db: StandaloneDatabase, opts: { deleteVolumes?: boolean } = {}): Promise<void> {
  try {
    const server = serverOfDatabase(db);
    await stopDatabase(db);
    if (opts.deleteVolumes !== false) for (const s of db.persistent_storages) if (!s.host_path) await run(server, `docker volume rm -f ${q(`${slug(s.name)}-${db.uuid}`)}`);
    await run(server, `rm -rf ${q(databaseDir(db, server))}`);
  } catch { /* record goes even if the server is gone */ }
  const { store } = ctx();
  for (const v of envsOf('database', db.id)) store.delete('environment_variables', v.id);
  store.delete('databases', db.id);
}

// ---------- backups

export function addBackup(db: StandaloneDatabase, input: { frequency: string; enabled?: boolean; number_of_backups_locally?: number }): DatabaseBackup {
  if (!isValidFrequency(input.frequency)) throw new HttpError(422, 'Invalid frequency. Use a cron expression or every_minute, hourly, daily, weekly, monthly, yearly.');
  const b: DatabaseBackup = { uuid: newId(), enabled: input.enabled ?? true, frequency: input.frequency, number_of_backups_locally: input.number_of_backups_locally ?? 7, executions: [], last_run_minute: null };
  ctx().store.update('databases', db.id, { backups: [...db.backups, b] });
  return b;
}

const ALIASES: Record<string, string> = { every_minute: '* * * * *', hourly: '0 * * * *', daily: '0 0 * * *', weekly: '0 0 * * 0', monthly: '0 0 1 * *', yearly: '0 0 1 1 *' };

export function isValidFrequency(f: string): boolean {
  const expr = ALIASES[f] ?? f;
  const parts = expr.trim().split(/\s+/);
  return parts.length === 5 && parts.every((p) => /^(\*|\d+)(-\d+)?(\/\d+)?(,(\*|\d+)(-\d+)?(\/\d+)?)*$/.test(p));
}

function fieldMatches(field: string, value: number): boolean {
  return field.split(',').some((part) => {
    const [range, stepStr] = part.split('/') as [string, string | undefined];
    const step = stepStr ? Number(stepStr) : 1;
    let lo: number; let hi: number;
    if (range === '*') { lo = 0; hi = 59; } else if (range.includes('-')) { [lo, hi] = range.split('-').map(Number) as [number, number]; } else { lo = Number(range); hi = stepStr ? 59 : lo; }
    return value >= lo && value <= hi && (value - lo) % step === 0;
  });
}

/** True when a cron expression (UTC) matches the given minute. */
export function cronMatches(frequency: string, d: Date): boolean {
  const [m, h, dom, mon, dow] = (ALIASES[frequency] ?? frequency).trim().split(/\s+/) as [string, string, string, string, string];
  return fieldMatches(m, d.getUTCMinutes()) && fieldMatches(h, d.getUTCHours()) && fieldMatches(dom, d.getUTCDate()) && fieldMatches(mon, d.getUTCMonth() + 1) && fieldMatches(dow, d.getUTCDay());
}

export async function runBackup(db: StandaloneDatabase, backupUuid: string): Promise<BackupExecution> {
  const spec = ENGINES[db.engine];
  const server = serverOfDatabase(db);
  const team = ctx().store.get('teams', teamOfDatabase(db));
  const exec: BackupExecution = { uuid: newId(), status: 'running', filename: null, size: null, message: null, created_at: new Date().toISOString(), finished_at: null };
  const save = (patch: Partial<BackupExecution>) => {
    const fresh = ctx().store.get('databases', db.id)!;
    const backups = fresh.backups.map((b) => b.uuid !== backupUuid ? b : { ...b, executions: [{ ...exec, ...patch }, ...b.executions.filter((e) => e.uuid !== exec.uuid)] });
    Object.assign(exec, patch);
    ctx().store.update('databases', db.id, { backups });
    emit(teamOfDatabase(db), 'BackupUpdated', { database_uuid: db.uuid, backup_uuid: backupUuid, execution: exec });
  };
  save({});
  if (!spec.dump) {
    save({ status: 'failed', message: `Backups are not supported for ${db.engine}.`, finished_at: new Date().toISOString() });
    return exec;
  }
  const dir = `${server.data_root}/backups/databases/${slug(team?.name)}-${team?.id ?? 0}/${db.uuid}`;
  const file = `${dir}/${db.engine}-dump-${Date.now()}.${spec.ext}`;
  const r = await run(server, `mkdir -p ${q(dir)} && docker exec ${q(db.uuid)} sh -c ${q(spec.dump(plainCredentials(db)))} > ${q(file)} && wc -c < ${q(file)}`, { timeoutMs: 3600000 });
  if (r.code !== 0) {
    await run(server, `rm -f ${q(file)}`);
    save({ status: 'failed', message: (r.stderr || r.stdout).trim().slice(0, 2000) || 'Backup failed.', finished_at: new Date().toISOString() });
    notify(teamOfDatabase(db), 'backup_failure', `Backup of ${db.name} failed.`, { database_uuid: db.uuid });
    return exec;
  }
  save({ status: 'success', filename: file, size: Number(r.stdout.trim()) || 0, message: 'Backup completed.', finished_at: new Date().toISOString() });
  notify(teamOfDatabase(db), 'backup_success', `Backup of ${db.name} completed.`, { database_uuid: db.uuid });
  // Retention: keep the newest N successful local backups.
  const backup = ctx().store.get('databases', db.id)!.backups.find((b) => b.uuid === backupUuid);
  if (backup) {
    const ok = backup.executions.filter((e) => e.status === 'success');
    for (const old of ok.slice(backup.number_of_backups_locally)) if (old.filename) await run(server, `rm -f ${q(old.filename)}`);
  }
  return exec;
}

/** Called once a minute: runs backups whose schedule matches. */
export async function runScheduledBackups(now = new Date()): Promise<void> {
  const minute = now.toISOString().slice(0, 16);
  for (const db of ctx().store.all('databases')) {
    for (const b of db.backups) {
      if (!b.enabled || b.last_run_minute === minute || !cronMatches(b.frequency, now)) continue;
      const fresh = ctx().store.get('databases', db.id)!;
      ctx().store.update('databases', db.id, { backups: fresh.backups.map((x) => x.uuid === b.uuid ? { ...x, last_run_minute: minute } : x) });
      void runBackup(ctx().store.get('databases', db.id)!, b.uuid).catch(() => undefined);
    }
  }
}

export { setDbStatus };
