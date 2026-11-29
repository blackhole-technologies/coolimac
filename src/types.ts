// Domain types. Field names follow Coolify's models (spec domain table, MOD/APP/SRV/SS/PK/ADQ).

export interface Row {
  id: number;
  uuid: string;
  created_at: string;
  updated_at: string;
}

export type RoleName = 'member' | 'admin' | 'owner';

export interface Team extends Row {
  name: string;
  description: string | null;
  personal_team: boolean;
  is_root: boolean;
}

export interface User extends Row {
  name: string;
  email: string;
  current_team_id: number;
  password_hash: string;
}

export interface Membership extends Row {
  team_id: number;
  user_id: number;
  role: RoleName;
}

export type Ability = 'read' | 'read:sensitive' | 'write' | 'write:sensitive' | 'deploy' | 'delete' | 'root';

export interface ApiToken extends Row {
  name: string;
  team_id: number;
  user_id: number;
  abilities: Ability[];
  token_hash: string;
  last_used_at: string | null;
}

export interface Project extends Row {
  name: string;
  description: string | null;
  team_id: number;
}

export interface Environment extends Row {
  name: string;
  description: string | null;
  project_id: number;
}

export interface PrivateKey extends Row {
  name: string;
  description: string | null;
  private_key: string; // encrypted
  public_key: string;
  fingerprint: string;
  is_git_related: boolean;
  team_id: number;
}

export type ProxyType = 'TRAEFIK' | 'CADDY' | 'NONE';

export interface ProxyConfig {
  type: ProxyType;
  status: string; // running | exited | stopped | starting
  redirect_enabled: boolean;
  redirect_url: string | null;
  force_stop: boolean;
}

export interface Server extends Row {
  name: string;
  description: string | null;
  ip: string;
  port: number;
  user: string;
  private_key_id: number | null;
  team_id: number;
  proxy: ProxyConfig;
  validation_logs: string | null;
  unreachable_count: number;
  is_localhost: boolean;
  /** For the localhost server: the Docker endpoint (unix socket) of the Mac's Linux engine. */
  docker_host: string | null;
  /** Host data root: /data/coolify on Linux servers (R-34). */
  data_root: string;
}

export interface ServerSetting extends Row {
  server_id: number;
  concurrent_builds: number;
  deployment_queue_limit: number | null;
  dynamic_timeout: number;
  is_reachable: boolean;
  is_usable: boolean;
  force_disabled: boolean;
  is_build_server: boolean;
  is_swarm_manager: boolean;
  ssh_host_key: string | null;
  ssh_host_key_pending: string | null;
  ssh_host_key_fingerprint: string | null;
  ssh_host_key_pending_fingerprint: string | null;
  docker_cleanup_threshold: number;
  docker_cleanup_frequency: string;
  wildcard_domain: string | null;
  docker_version: string | null;
  docker_compose_version: string | null;
}

export interface Destination extends Row {
  name: string;
  network: string;
  server_id: number;
}

export type BuildPack = 'dockerfile' | 'dockerimage' | 'dockercompose' | 'static' | 'railpack' | 'nixpacks';

export interface ApplicationSettings {
  is_consistent_container_name_enabled: boolean;
  custom_internal_name: string | null;
  is_auto_deploy_enabled: boolean;
  is_force_https_enabled: boolean;
  is_debug_enabled: boolean;
  is_preview_deployments_enabled: boolean;
  is_gzip_enabled: boolean;
  is_stripprefix_enabled: boolean;
  is_build_cache_disabled: boolean;
  auto_cancel_building: boolean;
  auto_cancel_queued: boolean;
  is_http_basic_auth_enabled: boolean;
  http_basic_auth_username: string | null;
  http_basic_auth_password: string | null;
  noindex: boolean;
  is_build_server_enabled: boolean;
}

export interface Application extends Row {
  name: string;
  description: string | null;
  environment_id: number;
  destination_id: number;
  git_repository: string | null;
  git_branch: string | null;
  git_commit_sha: string | null;
  git_full_url: string | null;
  private_key_id: number | null;
  source_type: 'public' | 'deploy-key' | 'dockerfile' | 'dockerimage' | 'github-app';
  build_pack: BuildPack;
  static_image: string;
  install_command: string | null;
  build_command: string | null;
  start_command: string | null;
  ports_exposes: string;
  ports_mappings: string | null;
  fqdn: string | null;
  base_directory: string;
  publish_directory: string | null;
  dockerfile: string | null;
  dockerfile_location: string;
  dockerfile_target_build: string | null;
  docker_compose_location: string;
  docker_compose_raw: string | null;
  docker_compose: string | null;
  docker_registry_image_name: string | null;
  docker_registry_image_tag: string | null;
  custom_docker_run_options: string | null;
  custom_container_prefix: string | null;
  post_deployment_command: string | null;
  pre_deployment_command: string | null;
  redirect: 'www' | 'non-www' | 'both';
  health_check_enabled: boolean;
  health_check_path: string;
  health_check_port: string | null;
  health_check_host: string;
  health_check_method: string;
  health_check_return_code: number;
  health_check_scheme: string;
  health_check_response_text: string | null;
  health_check_interval: number;
  health_check_timeout: number;
  health_check_retries: number;
  health_check_start_period: number;
  health_check_command: string | null;
  limits_memory: string;
  limits_memory_swap: string;
  limits_memory_swappiness: number;
  limits_memory_reservation: string;
  limits_cpus: string;
  limits_cpuset: string | null;
  limits_cpu_shares: number;
  status: string;
  settings: ApplicationSettings;
  persistent_storages: PersistentStorage[];
  last_online_at: string | null;
}

export interface PersistentStorage {
  uuid: string;
  name: string;
  mount_path: string;
  host_path: string | null;
}

export type DatabaseEngine =
  | 'postgresql' | 'mysql' | 'mongodb' | 'redis' | 'mariadb' | 'keydb' | 'dragonfly' | 'clickhouse' | 'sqlite';

export interface StandaloneDatabase extends Row {
  engine: DatabaseEngine;
  name: string;
  description: string | null;
  environment_id: number;
  destination_id: number;
  image: string;
  status: string;
  is_public: boolean;
  public_port: number | null;
  credentials: Record<string, string>; // encrypted values
  persistent_storages: PersistentStorage[];
  limits_memory: string;
  limits_cpus: string;
  backups: DatabaseBackup[];
  last_online_at: string | null;
}

export interface DatabaseBackup {
  uuid: string;
  enabled: boolean;
  frequency: string; // cron expression or every_minute|hourly|daily|weekly|monthly|yearly
  number_of_backups_locally: number;
  executions: BackupExecution[];
  last_run_minute: string | null;
}

export interface BackupExecution {
  uuid: string;
  status: 'running' | 'success' | 'failed';
  filename: string | null;
  size: number | null;
  message: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface ServiceApplication {
  uuid: string;
  name: string;
  image: string | null;
  fqdn: string | null;
  port: number | null;
  status: string;
  is_database: boolean;
}

export interface Service extends Row {
  name: string;
  description: string | null;
  environment_id: number;
  server_id: number;
  destination_id: number;
  service_type: string | null;
  docker_compose_raw: string;
  docker_compose: string | null;
  status: string;
  applications: ServiceApplication[];
  connect_to_docker_network: boolean;
  /** Output of the last failed start, shown on the service page; null after a successful start. */
  last_error?: string | null;
}

export type EnvOwnerType = 'application' | 'service' | 'database' | 'team' | 'project' | 'environment' | 'server';

export interface EnvironmentVariable extends Row {
  key: string;
  value: string; // encrypted
  comment: string | null;
  owner_type: EnvOwnerType;
  owner_id: number;
  is_literal: boolean;
  is_multiline: boolean;
  is_preview: boolean;
  is_runtime: boolean;
  is_buildtime: boolean;
  is_shown_once: boolean;
  is_shared: boolean;
  is_required: boolean;
  order: number;
}

export type DeploymentStatus = 'queued' | 'in_progress' | 'finished' | 'failed' | 'cancelled-by-user' | 'skipped';

export interface LogEntry {
  command: string | null;
  output: string;
  type: 'stdout' | 'stderr';
  timestamp: string;
  hidden: boolean;
  batch: number;
  order: number;
}

export interface Deployment extends Row {
  deployment_uuid: string;
  application_id: number;
  application_name: string;
  server_id: number;
  server_name: string;
  destination_id: number;
  build_server_id: number | null;
  deployment_url: string;
  pull_request_id: number;
  commit: string;
  commit_message: string | null;
  status: DeploymentStatus;
  force_rebuild: boolean;
  restart_only: boolean;
  rollback: boolean;
  is_webhook: boolean;
  is_api: boolean;
  docker_registry_image_tag: string | null;
  deploy_started_at: string | null;
  finished_at: string | null;
  logs: LogEntry[];
  current_process_id: string | null;
}

export interface InstanceSettings extends Row {
  is_api_enabled: boolean;
  instance_name: string | null;
  fqdn: string | null;
  allowed_ips: string | null;
  notifications: NotificationSettings;
}

export interface NotificationSettings {
  webhook_enabled: boolean;
  webhook_url: string | null;
  discord_enabled: boolean;
  discord_webhook_url: string | null;
  slack_enabled: boolean;
  slack_webhook_url: string | null;
  deployment_success: boolean;
  deployment_failure: boolean;
  status_change: boolean;
  backup_success: boolean;
  backup_failure: boolean;
}

/** A repository being tried (sealed-engine plan, step E). */
export interface Trial extends Row {
  team_id: number;
  repo: string;
  branch: string;
  directory: string;
  licence: string | null;
  description: string | null;
  application_id: number | null;
  pack: BuildPack | null;
  why: string | null;
  /** ready: a tool that is installed and waiting to be typed to. */
  /** asleep: it ran, nobody used it for a while, and its program was stopped to free memory; its files are kept. */
  /** held: the reading of its code said to stop; nothing more is run until the person says to go on. */
  state: 'building' | 'running' | 'ready' | 'exited' | 'failed' | 'cannot' | 'asleep' | 'held';
  /** What it is and what it needs, kept so its terminal can be opened later. */
  stack?: string | null;
  /** tab: run in the browser tab (nothing installed into it, none of its code started on the Mac). */
  kind?: 'page' | 'server' | 'tool' | 'tab' | null;
  /** The person asked for the way that runs on the Mac, though the browser tab would do. */
  on_mac?: boolean;
  /** The commit that was fetched and run. */
  version?: string | null;
  /** It is being run the way its run record says this version runs, not from a new scan. */
  from_record?: boolean;
  /** The repository has a newer version than the one being run (the recorded one that worked). */
  newer?: string | null;
  /** Asked for: scan the newest version afresh, whatever the record says. */
  fresh?: boolean;
  /** Asked for: run it once, write down how it went, then delete its files. */
  run_once?: boolean;
  /** Asked for: run exactly this recorded version. */
  pinned?: string | null;
  /** How it is being run, kept for its record. */
  plan?: unknown;
  /** The person has let it use their Claude in place of an OpenAI or Anthropic key (bridge/). */
  claude?: boolean;
  /** It failed for want of an OpenAI or Anthropic key, so it could use the person's Claude instead. */
  wants_claude?: boolean;
  /** Its setup (src/setup.ts): what it was read to need, and what its isolated space was built from. */
  setup?: unknown;
  /** Names it was refused because its setup did not name them; the person can allow them and run it again. */
  wants_names?: string[];
  /** What the reading of its code found before it ran (reader/index.ts: Card), and where it has connected since. */
  reading?: unknown;
  /** The ways of running it that were tried when it did not start (repair.ts: Attempt[]). */
  attempts?: unknown;
  started_at?: number;
  /** Online on this Mac: kept running (started with the app, restarted if it stops, never put to sleep) and reached at `address` through Coolimac. */
  online?: boolean;
  address?: string | null;
  /** The YouTube videos its README points to that exist and can be played. */
  videos?: Array<{ id: string; title: string; author: string }>;
  tools?: string[];
  hint?: string | null;
  note: string | null;
  urls: string[];
}

export interface Kinds {
  teams: Team;
  users: User;
  memberships: Membership;
  api_tokens: ApiToken;
  projects: Project;
  environments: Environment;
  private_keys: PrivateKey;
  servers: Server;
  server_settings: ServerSetting;
  destinations: Destination;
  applications: Application;
  databases: StandaloneDatabase;
  services: Service;
  environment_variables: EnvironmentVariable;
  deployments: Deployment;
  instance_settings: InstanceSettings;
  trials: Trial;
}

export type Kind = keyof Kinds;
