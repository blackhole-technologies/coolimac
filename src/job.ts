// The deployment job (R-13, R-18…R-24; JOB ApplicationDeploymentJob).
import { parse as parseYaml } from 'yaml';
import { ctx } from './context.ts';
import { decrypt } from './crypto.ts';
import { applicationContainerName, defaultLabels, parseDomains, traefikLabels, caddyLabels, toComposeLabels, slug } from './docker.ts';
import { envsOf, formatDotenv, plainValue, resolveShared, ENV_KEY } from './envvars.ts';
import { isFunctionalAfterRecheck, settingsOf } from './servers.ts';
import { onCancel, setStatus, teamOfApplication, FINAL_STATUSES } from './queue.ts';
import { appContainers, setAppStatus } from './applications.ts';
import { q, run, spawnOn, writeRemoteFile, type ExecResult } from './shell.ts';
import { connectProxy } from './proxy.ts';
import { notify } from './notifications.ts';
import { emit } from './events.ts';
import { syncDoors } from './doors.ts';
import type { Application, Deployment, Server } from './types.ts';

export const HELPER_IMAGE = 'coolify-macos-helper:3';
const RAILPACK_VERSION = '0.43.0';
// Helper image (design choice, U3): docker CLI with buildx/compose, git, ssh, and the Railpack CLI for the railpack pack.
const HELPER_DOCKERFILE = [
  'FROM docker:cli',
  'RUN apk add --no-cache openssh-client bash curl ca-certificates git \\',
  ' && arch="$(uname -m | sed s/aarch64/arm64/)" \\',
  ` && curl -fsSL "https://github.com/railwayapp/railpack/releases/download/v${RAILPACK_VERSION}/railpack-v${RAILPACK_VERSION}-$arch-unknown-linux-musl.tar.gz" | tar -xz -C /usr/local/bin railpack`,
  `ENV RAILPACK_VERSION=${RAILPACK_VERSION}`,
  'WORKDIR /artifacts',
  '',
].join('\n');

class Cancelled extends Error {}
class Failed extends Error {}

interface ExecOpts { hidden?: boolean; ignoreErrors?: boolean; inHelper?: boolean; input?: string; timeoutMs?: number; quiet?: boolean; display?: string; }

export class DeploymentJob {
  d: Deployment;
  app: Application;
  server: Server;
  buildServer: Server;
  workdir: string;
  configDir: string;
  containerName: string;
  imageName = '';
  commit: string;
  secrets: string[] = [];
  cancelled = false;
  private children = new Set<{ kill: (s?: NodeJS.Signals) => boolean }>();
  private batch = 0;
  private composeDoc: Record<string, unknown> | null = null;

  constructor(d: Deployment) {
    const { store } = ctx();
    this.d = d;
    this.app = store.get('applications', d.application_id)!;
    this.server = store.get('servers', d.server_id)!;
    this.buildServer = store.get('servers', d.build_server_id ?? d.server_id)!;
    this.commit = d.commit;
    const pr = d.pull_request_id;
    const base = this.app.base_directory && this.app.base_directory !== '/' ? `/${this.app.base_directory.replace(/^\/+|\/+$/g, '')}` : '';
    this.workdir = `/artifacts/${d.deployment_uuid}${base}`; // APP generateBaseDir
    this.configDir = `${this.server.data_root}/applications/${this.app.uuid}${pr ? `-pr-${pr}` : ''}`;
    this.containerName = applicationContainerName(this.app, pr);
    onCancel(d.deployment_uuid, () => this.cancel());
  }

  // ---------- logging (R-23)

  private redact(s: string): string {
    let out = s;
    for (const sec of this.secrets) if (sec.length >= 3) out = out.split(sec).join('********');
    return out;
  }

  log(output: string, type: 'stdout' | 'stderr' = 'stdout', opts: { hidden?: boolean; command?: string | null } = {}): void {
    const entry = ctx().store.appendLog(this.d.id, {
      command: opts.command ? this.redact(opts.command) : null, output: this.redact(output), type, timestamp: new Date().toISOString(), hidden: !!opts.hidden, batch: this.batch,
    });
    emit(teamOfApplication(this.app), 'DeploymentLog', { deployment_uuid: this.d.deployment_uuid, entry });
  }

  private checkCancelled(): void {
    const fresh = ctx().store.get('deployments', this.d.id);
    if (this.cancelled || fresh?.status === 'cancelled-by-user') throw new Cancelled();
  }

  cancel(): void {
    this.cancelled = true;
    for (const c of this.children) c.kill('SIGKILL');
    void run(this.buildServer, `docker rm -f ${q(this.d.deployment_uuid)}`);
  }

  /** Runs a command on the build server (or inside the helper), streaming each line into the log. */
  async exec(command: string, opts: ExecOpts = {}): Promise<ExecResult> {
    this.checkCancelled();
    this.batch++;
    const full = opts.inHelper ? `docker exec ${opts.input !== undefined ? '-i ' : ''}${q(this.d.deployment_uuid)} sh -c ${q(command)}` : command;
    if (!opts.quiet) this.log('', 'stdout', { hidden: true, command: opts.display ?? command });
    const result = await new Promise<ExecResult>((resolve) => {
      const child = spawnOn(this.buildServer, full);
      this.children.add(child);
      let stdout = ''; let stderr = '';
      const buffers: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };
      const flush = (type: 'stdout' | 'stderr', final = false) => {
        const parts = buffers[type].split('\n');
        buffers[type] = final ? '' : parts.pop() ?? '';
        for (const line of parts) if (line.trim() && !opts.quiet) this.log(line, type, { hidden: !!opts.hidden });
      };
      const timer = opts.timeoutMs ? setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs) : null;
      child.stdout?.on('data', (b: Buffer) => { const s = b.toString(); stdout += s; buffers.stdout += s; flush('stdout'); });
      child.stderr?.on('data', (b: Buffer) => { const s = b.toString(); stderr += s; buffers.stderr += s; flush('stderr'); });
      child.on('error', (e) => { stderr += e.message; });
      child.on('close', (code) => {
        if (timer) clearTimeout(timer);
        this.children.delete(child);
        flush('stdout', true); flush('stderr', true);
        resolve({ code: code ?? 1, stdout, stderr });
      });
      if (opts.input !== undefined) child.stdin?.end(opts.input); else child.stdin?.end();
    });
    this.checkCancelled();
    if (result.code !== 0 && !opts.ignoreErrors) {
      if (opts.hidden || opts.quiet) {
        const tail = (result.stderr || result.stdout).trim().split('\n').slice(-5).join('\n');
        if (tail) this.log(tail, 'stderr');
      }
      throw new Failed(`Command failed with exit code ${result.code}.`);
    }
    return result;
  }

  private async writeInHelper(path: string, content: string): Promise<void> {
    const dir = path.slice(0, path.lastIndexOf('/'));
    await this.exec(`mkdir -p ${q(dir)} && cat > ${q(path)}`, { inHelper: true, input: content, hidden: true, display: `write ${path}` });
  }

  // ---------- main flow

  async handle(): Promise<void> {
    const { store } = ctx();
    const fresh = store.get('deployments', this.d.id)!;
    if (fresh.status === 'cancelled-by-user') {
      this.log('Deployment was cancelled before starting.');
      return;
    }
    this.collectSecrets();
    try {
      for (const v of envsOf('application', this.app.id)) if (!ENV_KEY.test(v.key)) throw new Failed(`Invalid environment variable key: ${v.key}`);
      if (fresh.status !== 'in_progress') setStatus(fresh, 'in_progress');
      if (!(await isFunctionalAfterRecheck(this.server))) {
        this.log('Server is not functional.', 'stderr');
        throw new Failed('Server is not functional.');
      }
      if (this.d.build_server_id && this.d.build_server_id !== this.d.server_id && !this.app.docker_registry_image_name) {
        throw new Failed('A build server needs a Docker registry image name to push the built image to.');
      }
      await this.decideWhatToDo();
      await this.postDeployment();
    } catch (e) {
      if (e instanceof Cancelled) {
        // status already cancelled-by-user
      } else {
        const msg = e instanceof Error ? e.message : String(e);
        if (!(e instanceof Failed) || msg !== 'Server is not functional.') this.log(`Deployment failed: ${this.redact(msg)}`, 'stderr');
        const cur = store.get('deployments', this.d.id)!;
        if (!FINAL_STATUSES.includes(cur.status)) setStatus(cur, 'failed');
        notify(teamOfApplication(this.app), 'deployment_failure', `Deployment of ${this.app.name} failed.`, { deployment_uuid: this.d.deployment_uuid, application_uuid: this.app.uuid });
      }
    } finally {
      await this.writeDeploymentConfiguration().catch(() => undefined);
      this.log(`Gracefully shutting down build container: ${this.d.deployment_uuid}`, 'stdout');
      await run(this.buildServer, `docker rm -f ${q(this.d.deployment_uuid)} >/dev/null 2>&1 || true`);
    }
  }

  private collectSecrets(): void {
    const vals = envsOf('application', this.app.id).map((v) => plainValue(v)).filter((v) => v.length >= 3);
    if (this.app.settings.http_basic_auth_password) vals.push(this.app.settings.http_basic_auth_password);
    const key = ctx().store.get('private_keys', this.app.private_key_id);
    if (key) vals.push(...decrypt(key.private_key).split('\n').filter((l) => l.length > 20));
    this.secrets = [...new Set(vals)].sort((a, b) => b.length - a.length);
  }

  /** JOB decide_what_to_do dispatch order (R-13). */
  async decideWhatToDo(): Promise<void> {
    const pack = this.app.build_pack;
    const restartIgnored = ['dockerimage', 'dockerfile', 'dockercompose'].includes(pack);
    if (this.d.restart_only && !restartIgnored) return this.justRestart();
    if (pack === 'dockerimage') return this.deployDockerImage();
    if (this.d.pull_request_id !== 0) return this.deployPullRequest();
    if (this.app.dockerfile) return this.deploySimpleDockerfile();
    if (pack === 'dockercompose') return this.deployCompose();
    if (pack === 'dockerfile') return this.deployDockerfile();
    if (pack === 'static') return this.deployStatic();
    if (pack === 'nixpacks' || pack === 'railpack') return this.deployRailpack(pack);
    throw new Failed(`Unsupported build pack: ${pack}`);
  }

  // ---------- helper container (R-19)

  async prepareHelper(): Promise<void> {
    this.log(`Preparing container with helper image: ${HELPER_IMAGE}`);
    const exists = await run(this.buildServer, `docker image inspect ${HELPER_IMAGE} >/dev/null 2>&1`);
    if (exists.code !== 0) {
      this.log('Building the helper image on this server (first deployment only).');
      await this.exec(`docker build -t ${HELPER_IMAGE} -`, { input: HELPER_DOCKERFILE, hidden: true, timeoutMs: 600000 });
    }
    await this.exec(`docker rm -f ${q(this.d.deployment_uuid)} >/dev/null 2>&1 || true`, { hidden: true });
    await this.exec(`docker run -d --name ${q(this.d.deployment_uuid)} --rm -v /var/run/docker.sock:/var/run/docker.sock ${HELPER_IMAGE} sleep infinity`, { hidden: true });
    await this.exec(`mkdir -p ${q(this.workdir)}`, { inHelper: true, hidden: true });
  }

  private repoUrl(): { url: string; sshCommand: string | null } {
    const repo = this.app.git_repository ?? '';
    if (this.app.private_key_id) return { url: repo, sshCommand: 'ssh -i /root/.ssh/id_deploy -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null' };
    if (/^[\w.-]+\/[\w.-]+$/.test(repo)) return { url: `https://github.com/${repo}.git`, sshCommand: null };
    return { url: repo, sshCommand: null };
  }

  async cloneRepository(): Promise<void> {
    const { url, sshCommand } = this.repoUrl();
    const root = `/artifacts/${this.d.deployment_uuid}`;
    if (sshCommand) {
      const key = ctx().store.get('private_keys', this.app.private_key_id)!;
      const pk = decrypt(key.private_key);
      await this.exec('mkdir -p /root/.ssh && cat > /root/.ssh/id_deploy && chmod 600 /root/.ssh/id_deploy', { inHelper: true, input: pk.endsWith('\n') ? pk : pk + '\n', hidden: true, display: 'write deploy key' });
    }
    const env = sshCommand ? `GIT_SSH_COMMAND=${q(sshCommand)} ` : '';
    const branch = this.app.git_branch || 'main';
    this.log(`Importing ${this.app.git_repository}:${branch} (commit sha ${this.commit}) to ${root}.`);
    const ls = await this.exec(`${env}git ls-remote ${q(url)} ${q(`refs/heads/${branch}`)}`, { inHelper: true, hidden: true, ignoreErrors: true });
    if (ls.code !== 0) throw new Failed(`Could not read the repository ${this.app.git_repository}. Check that it exists and is reachable.`);
    // prepareHelper created the work directory (which may sit below the clone root); clone needs an empty root.
    await this.exec(`rm -rf ${q(root)}`, { inHelper: true, hidden: true });
    if (this.commit === 'HEAD') {
      await this.exec(`${env}git clone --depth=1 --recurse-submodules --shallow-submodules -b ${q(branch)} ${q(url)} ${q(root)}`, { inHelper: true, hidden: true, timeoutMs: 900000 });
    } else {
      await this.exec(`${env}git clone --filter=blob:none -b ${q(branch)} ${q(url)} ${q(root)} && cd ${q(root)} && git checkout ${q(this.commit)} && git submodule update --init --recursive`, { inHelper: true, hidden: true, timeoutMs: 900000 });
    }
    const baseOk = await this.exec(`test -d ${q(this.workdir)}`, { inHelper: true, hidden: true, quiet: true, ignoreErrors: true });
    if (baseOk.code !== 0) throw new Failed(`Base directory ${this.app.base_directory} not found in the repository.`);
    const sha = await this.exec(`cd ${q(root)} && git rev-parse HEAD && git log -1 --pretty=%s`, { inHelper: true, hidden: true, quiet: true });
    const [commitSha, message] = sha.stdout.trim().split('\n');
    if (commitSha) {
      this.commit = commitSha;
      ctx().store.update('deployments', this.d.id, { commit: commitSha, commit_message: message ?? null });
    }
  }

  private imageNames(): void {
    const tag = this.d.rollback ? this.commit : this.commit;
    if (this.app.docker_registry_image_name) this.imageName = `${this.app.docker_registry_image_name}:${this.app.docker_registry_image_tag || tag}`;
    else this.imageName = `${this.app.uuid}:${tag}${this.d.pull_request_id ? `-pr-${this.d.pull_request_id}` : ''}`;
  }

  private async imageExists(): Promise<boolean> {
    const r = await run(this.buildServer, `docker image inspect ${q(this.imageName)} >/dev/null 2>&1`);
    return r.code === 0;
  }

  // ---------- environment (R-24)

  private generatedVars(): Array<{ key: string; value: string }> {
    const domains = parseDomains(this.app.fqdn);
    return [
      { key: 'COOLIFY_FQDN', value: domains.map((d) => `${d.host}${d.port ? `:${d.port}` : ''}${d.path !== '/' ? d.path : ''}`).join(',') },
      { key: 'COOLIFY_URL', value: domains.map((d) => d.raw.includes('://') ? d.raw : `http://${d.raw}`).join(',') },
      { key: 'COOLIFY_BRANCH', value: this.app.git_branch ?? '' },
      { key: 'COOLIFY_RESOURCE_UUID', value: this.app.uuid },
      { key: 'COOLIFY_CONTAINER_NAME', value: this.containerName },
    ];
  }

  private scopes(): Partial<Record<'team' | 'project' | 'environment' | 'server', number>> {
    const { store } = ctx();
    const env = store.get('environments', this.app.environment_id);
    const project = store.get('projects', env?.project_id);
    return { team: project?.team_id, project: project?.id, environment: env?.id, server: this.server.id };
  }

  envVars(kind: 'build' | 'runtime'): Array<{ key: string; value: string; is_literal?: boolean; is_multiline?: boolean }> {
    const preview = this.d.pull_request_id !== 0;
    const all = envsOf('application', this.app.id).filter((v) => v.is_preview === preview);
    const scopes = this.scopes();
    const chosen = kind === 'build' ? all.filter((v) => v.is_buildtime) : all; // the runtime .env holds all variables (JOB)
    const vars: Array<{ key: string; value: string; is_literal?: boolean; is_multiline?: boolean }> = chosen.map((v) => ({ key: v.key, value: v.is_literal ? plainValue(v) : resolveShared(plainValue(v), scopes), is_literal: v.is_literal, is_multiline: v.is_multiline }));
    const keys = new Set(vars.map((v) => v.key));
    for (const g of this.generatedVars()) if (!keys.has(g.key)) vars.push(g);
    return vars;
  }

  private async saveEnv(kind: 'build' | 'runtime'): Promise<void> {
    const content = formatDotenv(this.envVars(kind));
    await this.writeInHelper(`${this.workdir}/.env`, content);
    if (kind === 'runtime') {
      await writeRemoteFile(this.server, `${this.configDir}/.env`, content, '600');
    }
  }

  // ---------- compose generation

  private healthcheck(): Record<string, unknown> | undefined {
    const a = this.app;
    if (!a.health_check_enabled) return undefined;
    const port = a.health_check_port || a.ports_exposes.split(',')[0];
    const url = `${a.health_check_scheme}://${a.health_check_host}:${port}${a.health_check_path}`;
    const test = a.health_check_command
      ? a.health_check_command
      : `curl -s -X ${a.health_check_method} -f ${url} > /dev/null || wget -q -O- ${url} > /dev/null || exit 1`;
    return { test: ['CMD-SHELL', test], interval: `${a.health_check_interval}s`, timeout: `${a.health_check_timeout}s`, retries: a.health_check_retries, start_period: `${a.health_check_start_period}s` };
  }

  labels(): Record<string, string> {
    const { store } = ctx();
    const env = store.get('environments', this.app.environment_id)!;
    const project = store.get('projects', env.project_id)!;
    const labels = defaultLabels({ uuid: this.app.uuid, name: this.containerName, projectName: project.name, resourceName: this.app.name, environment: env.name, pullRequestId: this.d.pull_request_id, type: 'application' });
    const domains = parseDomains(this.app.fqdn);
    const port = Number(this.app.ports_exposes.split(',')[0]) || null;
    const s = this.app.settings;
    if (domains.length && this.server.proxy.type !== 'NONE') {
      if (this.server.proxy.type === 'CADDY') labels.push(...caddyLabels(domains, port));
      else labels.push(...traefikLabels({
        uuid: this.app.uuid, domains, onlyPort: port, isForceHttpsEnabled: s.is_force_https_enabled, isGzipEnabled: s.is_gzip_enabled, isStripprefixEnabled: s.is_stripprefix_enabled,
        redirectDirection: this.app.redirect, noindex: s.noindex,
        basicAuth: s.is_http_basic_auth_enabled && s.http_basic_auth_username && s.http_basic_auth_password ? { username: s.http_basic_auth_username, password: s.http_basic_auth_password } : null,
      }));
    }
    return toComposeLabels(labels);
  }

  private network(): string {
    return ctx().store.get('destinations', this.d.destination_id)?.network ?? 'coolify';
  }

  private runOptions(): { ip: boolean; extra: Record<string, unknown> } {
    const opts = this.app.custom_docker_run_options ?? '';
    const tokens = opts.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
    const extra: Record<string, unknown> = {};
    let ip = false;
    for (let i = 0; i < tokens.length; i++) {
      const [flag, inline] = tokens[i]!.split('=', 2) as [string, string | undefined];
      const val = () => (inline ?? tokens[++i] ?? '').replace(/^["']|["']$/g, '');
      if (flag === '--ip' || flag === '--ip6') { ip = true; val(); }
      else if (flag === '--privileged') extra.privileged = true;
      else if (flag === '--cap-add') (extra.cap_add = (extra.cap_add as string[] | undefined) ?? []) && (extra.cap_add as string[]).push(val());
      else if (flag === '--cap-drop') (extra.cap_drop = (extra.cap_drop as string[] | undefined) ?? []) && (extra.cap_drop as string[]).push(val());
      else if (flag === '--device') (extra.devices = (extra.devices as string[] | undefined) ?? []) && (extra.devices as string[]).push(val());
      else if (flag === '--init') extra.init = true;
      else if (flag === '--shm-size') extra.shm_size = val();
      else if (flag === '--hostname') extra.hostname = val();
      else if (flag === '--add-host') (extra.extra_hosts = (extra.extra_hosts as string[] | undefined) ?? []) && (extra.extra_hosts as string[]).push(val());
    }
    return { ip, extra };
  }

  generateCompose(image: string): Record<string, unknown> {
    const a = this.app;
    const network = this.network();
    const svc: Record<string, unknown> = {
      image,
      container_name: this.containerName,
      restart: 'unless-stopped',
      expose: a.ports_exposes.split(',').filter(Boolean),
      networks: { [network]: { aliases: [this.containerName] } },
      labels: this.labels(),
      env_file: ['.env'],
      ...this.runOptions().extra,
    };
    if (a.ports_mappings?.trim()) svc.ports = a.ports_mappings.split(',').map((s) => s.trim()).filter(Boolean);
    const hc = this.healthcheck();
    if (hc) svc.healthcheck = hc;
    if (a.limits_memory !== '0') svc.mem_limit = a.limits_memory;
    if (a.limits_memory_swap !== '0') svc.memswap_limit = a.limits_memory_swap;
    if (a.limits_memory_reservation !== '0') svc.mem_reservation = a.limits_memory_reservation;
    if (a.limits_cpus !== '0') svc.cpus = Number(a.limits_cpus);
    if (a.limits_cpuset) svc.cpuset = a.limits_cpuset;
    if (a.limits_cpu_shares !== 1024) svc.cpu_shares = a.limits_cpu_shares;
    const volumes: Record<string, unknown> = {};
    if (a.persistent_storages.length) {
      svc.volumes = a.persistent_storages.map((s) => {
        if (s.host_path) return `${s.host_path}:${s.mount_path}`;
        const vol = `${a.uuid}-${slug(s.name)}`;
        volumes[vol] = { name: vol };
        return `${vol}:${s.mount_path}`;
      });
    }
    if (a.start_command && a.build_pack !== 'dockercompose') svc.command = ['sh', '-c', a.start_command];
    const doc: Record<string, unknown> = { services: { [this.containerName]: svc }, networks: { [network]: { name: network, external: true } } };
    if (Object.keys(volumes).length) doc.volumes = volumes;
    this.composeDoc = doc;
    return doc;
  }

  private async writeCompose(image: string): Promise<void> {
    const doc = this.generateCompose(image);
    const text = JSON.stringify(doc, null, 2);
    await this.writeInHelper(`${this.workdir}/docker-compose.yaml`, text);
    await writeRemoteFile(this.server, `${this.configDir}/docker-compose.yaml`, text, '644');
  }

  // ---------- build packs

  private async buildImage(dockerfile: string, context: string): Promise<void> {
    const args = this.envVars('build').map((v) => `--build-arg ${q(`${v.key}=${v.value}`)}`).join(' ');
    const target = this.app.dockerfile_target_build ? ` --target ${q(this.app.dockerfile_target_build)}` : '';
    const noCache = this.d.force_rebuild || this.app.settings.is_build_cache_disabled ? ' --no-cache' : '';
    this.log('Building docker image started.');
    await this.exec(`cd ${q(context)} && docker build${noCache}${target} --network host -f ${q(dockerfile)} ${args} --label coolify.managed=true -t ${q(this.imageName)} .`, { inHelper: true, timeoutMs: 3600000, display: `docker build -f ${dockerfile} -t ${this.imageName} .` });
    this.log('Building docker image completed.');
  }

  private async pushImage(): Promise<void> {
    if (!this.app.docker_registry_image_name) return;
    this.log(`Pushing image to docker registry (${this.imageName}).`);
    const r = await this.exec(`docker push ${q(this.imageName)}`, { inHelper: true, ignoreErrors: true, timeoutMs: 1800000 });
    if (r.code !== 0) this.log('Pushing the image failed; continuing with the local image.', 'stderr');
  }

  async deployDockerfile(): Promise<void> {
    this.log(`Starting deployment of ${this.app.git_repository}:${this.app.git_branch} to ${this.server.name}.`);
    await this.prepareHelper();
    await this.cloneRepository();
    this.imageNames();
    if (!this.d.force_rebuild && !this.app.settings.is_build_cache_disabled && await this.imageExists()) {
      this.log(`Image found (${this.imageName}) with the same Git Commit SHA. Build step skipped.`);
    } else {
      await this.writeCompose(this.imageName);
      await this.saveEnv('build');
      await this.buildImage(`${this.workdir}${this.app.dockerfile_location.startsWith('/') ? '' : '/'}${this.app.dockerfile_location}`, this.workdir);
    }
    await this.writeCompose(this.imageName);
    await this.saveEnv('runtime');
    await this.pushImage();
    await this.rollingUpdate();
  }

  async deploySimpleDockerfile(): Promise<void> {
    this.log(`Starting deployment of ${this.app.name} (Dockerfile) to ${this.server.name}.`);
    await this.prepareHelper();
    this.commit = this.d.commit;
    this.imageName = this.app.docker_registry_image_name ? `${this.app.docker_registry_image_name}:${this.app.docker_registry_image_tag || 'latest'}` : `${this.app.uuid}:latest`;
    await this.writeInHelper(`${this.workdir}/Dockerfile`, this.app.dockerfile ?? '');
    await this.writeCompose(this.imageName);
    await this.saveEnv('build');
    await this.buildImage(`${this.workdir}/Dockerfile`, this.workdir);
    await this.saveEnv('runtime');
    await this.pushImage();
    await this.rollingUpdate();
  }

  async deployDockerImage(): Promise<void> {
    const tag = this.d.docker_registry_image_tag || this.app.docker_registry_image_tag || 'latest';
    this.imageName = `${this.app.docker_registry_image_name}:${tag}`;
    this.log(`Starting deployment of ${this.imageName} to ${this.server.name}.`);
    await this.prepareHelper();
    await this.exec(`docker pull ${q(this.imageName)}`, { inHelper: true, timeoutMs: 1800000 });
    await this.writeCompose(this.imageName);
    await this.saveEnv('runtime');
    await this.rollingUpdate();
  }

  async deployStatic(): Promise<void> {
    this.log(`Starting deployment of ${this.app.git_repository}:${this.app.git_branch} to ${this.server.name}.`);
    await this.prepareHelper();
    await this.cloneRepository();
    this.imageNames();
    const publish = (this.app.publish_directory ?? '').replace(/^\/+/, '') || '.';
    const dockerfile = `FROM ${this.app.static_image || 'nginx:alpine'}\nWORKDIR /usr/share/nginx/html/\nCOPY ./${publish} .\n`;
    await this.writeInHelper(`${this.workdir}/.coolify.static.Dockerfile`, dockerfile);
    await this.writeCompose(this.imageName);
    await this.saveEnv('build');
    await this.buildImage(`${this.workdir}/.coolify.static.Dockerfile`, this.workdir);
    await this.saveEnv('runtime');
    await this.rollingUpdate();
  }

  async deployRailpack(pack: 'nixpacks' | 'railpack'): Promise<void> {
    this.log(`Starting deployment of ${this.app.git_repository}:${this.app.git_branch} to ${this.server.name}.`);
    await this.prepareHelper();
    const has = await this.exec(`command -v ${pack}`, { inHelper: true, ignoreErrors: true, hidden: true });
    if (has.code !== 0) throw new Failed(`The ${pack} build pack needs the ${pack} CLI, which the helper image ${HELPER_IMAGE} does not include (Nixpacks is deprecated upstream). Use the Railpack, Dockerfile or static build pack.`);
    await this.cloneRepository();
    this.imageNames();
    await this.saveEnv('build');
    if (pack === 'railpack') await this.buildRailpackImage();
    else await this.exec(`cd ${q(this.workdir)} && nixpacks build . --name ${q(this.imageName)}`, { inHelper: true, timeoutMs: 3600000 });
    await this.writeCompose(this.imageName);
    await this.saveEnv('runtime');
    await this.rollingUpdate();
  }

  /**
   * Railpack as upstream runs it (JOB build_railpack_image, observed in source): `railpack prepare` writes a build plan,
   * then `docker buildx build` runs the plan through the Railpack BuildKit frontend on a docker-container builder
   * named `coolify-railpack`, and `--load`s the image. Build-time variables go to `prepare` as `--env` and to the
   * build as BuildKit secrets, so their values never appear in the plan or the image history.
   */
  private async buildRailpackImage(): Promise<void> {
    const vars = this.envVars('build').filter((v) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(v.key));
    let prepare = 'railpack prepare';
    if (this.app.build_command) prepare += ` --build-cmd ${q(this.app.build_command)}`;
    if (this.app.start_command) prepare += ` --start-cmd ${q(this.app.start_command)}`;
    if (this.app.install_command) vars.push({ key: 'RAILPACK_INSTALL_CMD', value: this.app.install_command } as { key: string; value: string });
    for (const v of vars) prepare += ` --env ${q(`${v.key}=${v.value}`)}`;
    prepare += ` --plan-out /artifacts/railpack-plan.json ${q(this.workdir)}`;
    this.log('Generating Railpack build plan.');
    await this.exec(prepare, { inHelper: true, hidden: true, timeoutMs: 600000 });
    this.log('Building docker image with Railpack.');
    const envPrefix = vars.map((v) => `${v.key}=${q(v.value)}`).join(' ');
    const secrets = vars.map((v) => ` --secret ${q(`id=${v.key},env=${v.key}`)}`).join('');
    const cache = this.d.force_rebuild || this.app.settings.is_build_cache_disabled ? '--no-cache' : `--build-arg ${q(`cache-key=${this.app.uuid}`)}`;
    const frontend = 'ghcr.io/railwayapp/railpack-frontend:v${RAILPACK_VERSION:-$(railpack --version | cut -d " " -f 3)}';
    await this.exec('docker buildx inspect coolify-railpack >/dev/null 2>&1 || docker buildx create --name coolify-railpack --driver docker-container >/dev/null', { inHelper: true, hidden: true, timeoutMs: 300000 });
    await this.exec(`${envPrefix ? `env ${envPrefix} ` : ''}docker buildx build --builder coolify-railpack --build-arg BUILDKIT_SYNTAX="${frontend}" ${cache}${secrets} -f /artifacts/railpack-plan.json --progress plain --load --label coolify.managed=true -t ${q(this.imageName)} ${q(this.workdir)}`, { inHelper: true, timeoutMs: 3600000, display: `docker buildx build (Railpack) -t ${this.imageName}` });
    this.log('Building docker image completed.');
  }

  async deployPullRequest(): Promise<void> {
    this.log(`Starting preview deployment of ${this.app.git_repository} pull request #${this.d.pull_request_id} to ${this.server.name}.`);
    await this.prepareHelper();
    const { url } = this.repoUrl();
    const root = `/artifacts/${this.d.deployment_uuid}`;
    await this.exec(`git clone --depth=1 ${q(url)} ${q(root)} && cd ${q(root)} && git fetch --depth=1 origin ${q(`pull/${this.d.pull_request_id}/head:pr-${this.d.pull_request_id}`)} && git checkout ${q(`pr-${this.d.pull_request_id}`)}`, { inHelper: true, hidden: true, timeoutMs: 900000 });
    const sha = await this.exec(`cd ${q(root)} && git rev-parse HEAD`, { inHelper: true, quiet: true });
    this.commit = sha.stdout.trim() || this.commit;
    this.imageNames();
    await this.writeCompose(this.imageName);
    await this.saveEnv('build');
    if (this.app.build_pack === 'static') {
      const publish = (this.app.publish_directory ?? '').replace(/^\/+/, '') || '.';
      await this.writeInHelper(`${this.workdir}/.coolify.static.Dockerfile`, `FROM ${this.app.static_image}\nWORKDIR /usr/share/nginx/html/\nCOPY ./${publish} .\n`);
      await this.buildImage(`${this.workdir}/.coolify.static.Dockerfile`, this.workdir);
    } else {
      await this.buildImage(`${this.workdir}${this.app.dockerfile_location}`, this.workdir);
    }
    await this.saveEnv('runtime');
    await this.rollingUpdate();
  }

  async deployCompose(): Promise<void> {
    this.log(`Starting deployment of ${this.app.git_repository ?? this.app.name} (Docker Compose) to ${this.server.name}.`);
    await this.prepareHelper();
    let raw = this.app.docker_compose_raw ?? '';
    if (this.app.git_repository) {
      await this.cloneRepository();
      const file = await this.exec(`cat ${q(`${this.workdir}${this.app.docker_compose_location}`)}`, { inHelper: true, quiet: true, ignoreErrors: true });
      if (file.code !== 0) throw new Failed(`Docker Compose file not found at ${this.app.docker_compose_location}.`);
      raw = file.stdout;
      ctx().store.update('applications', this.app.id, { docker_compose_raw: raw });
    }
    if (!raw.trim()) throw new Failed('Docker Compose file is empty.');
    const doc = parseYaml(raw) as Record<string, unknown>;
    const services = (doc.services ?? {}) as Record<string, Record<string, unknown>>;
    const network = this.network();
    const { store } = ctx();
    const env = store.get('environments', this.app.environment_id)!;
    const project = store.get('projects', env.project_id)!;
    for (const [name, svc] of Object.entries(services)) {
      const base = toComposeLabels(defaultLabels({ uuid: this.app.uuid, name: this.app.uuid, projectName: project.name, resourceName: this.app.name, environment: env.name, pullRequestId: this.d.pull_request_id, type: 'application', subName: name }));
      const existing = Array.isArray(svc.labels) ? toComposeLabels(svc.labels as string[]) : (svc.labels as Record<string, string> | undefined) ?? {};
      svc.labels = { ...existing, ...base };
      // Design choice (upstream parser not in the retained Evidence): a service without declared networks joins only the
      // destination network. Compose registers service-name aliases there, so services still resolve each other, and no
      // per-project `default` bridge is created (each one consumes a Docker address pool).
      const nets = svc.networks;
      if (svc.network_mode) { /* shares another namespace; networks are not allowed */ }
      else if (Array.isArray(nets)) svc.networks = [...new Set([...(nets as string[]), network])];
      else svc.networks = { ...(nets as Record<string, unknown> | undefined ?? {}), [network]: null };
      if (!svc.env_file) svc.env_file = ['.env'];
    }
    doc.networks = { ...((doc.networks as Record<string, unknown>) ?? {}), [network]: { name: network, external: true } };
    const text = JSON.stringify(doc, null, 2);
    await this.writeInHelper(`${this.workdir}/docker-compose.yaml`, text);
    await writeRemoteFile(this.server, `${this.configDir}/docker-compose.yaml`, text, '644');
    ctx().store.update('applications', this.app.id, { docker_compose: text });
    await this.saveEnv('runtime');
    ctx().store.update('deployments', this.d.id, { deploy_started_at: new Date().toISOString() });
    await this.exec(`cd ${q(this.workdir)} && docker compose --project-name ${q(this.app.uuid)} --project-directory ${q(this.workdir)} -f docker-compose.yaml up --build -d`, { inHelper: true, timeoutMs: 3600000 });
    this.log('New container started.');
  }

  async justRestart(): Promise<void> {
    this.log(`Restarting ${this.app.name} on ${this.server.name}.`);
    await this.prepareHelper();
    if (this.app.git_repository) await this.cloneRepository();
    this.imageNames();
    if (!(await this.imageExists())) {
      this.log(`Image ${this.imageName} not found; building it.`, 'stderr');
      return this.app.build_pack === 'static' ? this.deployStatic() : this.deployDockerfile();
    }
    await this.writeCompose(this.imageName);
    await this.saveEnv('runtime');
    await this.rollingUpdate();
  }

  // ---------- rolling update (R-21) and health gate (R-22)

  async rollingUpdate(): Promise<void> {
    ctx().store.update('deployments', this.d.id, { deploy_started_at: new Date().toISOString() });
    await run(this.server, `mkdir -p ${q(this.configDir)} && touch ${q(`${this.configDir}/.env`)}`);
    await connectProxy(this.server, this.network());
    const reasons: string[] = [];
    if (this.app.ports_mappings?.trim()) reasons.push('Application has ports mapped to the host system, rolling update is not supported.');
    if (this.app.settings.is_consistent_container_name_enabled) reasons.push('Consistent container name feature enabled, rolling update is not supported.');
    if (this.d.pull_request_id !== 0) reasons.push('Pull request deployment, rolling update is not supported.');
    if (this.runOptions().ip) reasons.push('Custom IP address is set, rolling update is not supported.');
    const old = (await appContainers(this.app, this.d.pull_request_id)).filter((c) => c.name !== this.containerName);
    const composeUp = `cd ${q(this.workdir)} && docker compose --project-name ${q(this.app.uuid)} --project-directory ${q(this.workdir)} -f docker-compose.yaml up --build -d`;
    if (reasons.length) {
      for (const r of reasons) this.log(r);
      if (old.length) {
        this.log('Removing old containers.');
        await this.exec(`docker rm -f ${old.map((c) => q(c.name)).join(' ')}`, { ignoreErrors: true, hidden: true });
      }
      await this.exec(`docker rm -f ${q(this.containerName)} >/dev/null 2>&1 || true`, { hidden: true });
      await this.exec(composeUp, { inHelper: true, timeoutMs: 1800000 });
      this.log('New container started.');
      const healthy = await this.healthCheck();
      if (!healthy) {
        this.unhealthyWarning();
        throw new Failed('New container is not healthy.');
      }
      return;
    }
    this.log('Rolling update started.');
    const running = old.filter((c) => c.state === 'running' || c.state === 'restarting').map((c) => c.name);
    const stale = old.filter((c) => !running.includes(c.name)).map((c) => c.name);
    await this.exec(composeUp, { inHelper: true, timeoutMs: 1800000 });
    this.log('New container started.');
    const healthy = await this.healthCheck();
    if (!healthy) {
      this.unhealthyWarning();
      this.log('New container is not healthy, rolling back to the old container.', 'stderr');
      await this.exec(`docker rm -f ${q(this.containerName)}`, { ignoreErrors: true, hidden: true });
      throw new Failed('New container is not healthy.');
    }
    await this.waitForProxy();
    const remove = [...running, ...stale];
    if (remove.length) {
      this.log('Removing old containers.');
      const r = await this.exec(`docker rm -f ${remove.map((n) => q(n)).join(' ')}`, { ignoreErrors: true, hidden: true });
      if (r.code !== 0) this.log('Warning: some old containers could not be removed.', 'stderr');
    }
    this.log('Rolling update completed.');
  }

  private unhealthyWarning(): void {
    if (['dockerfile', 'dockerimage'].includes(this.app.build_pack) || this.app.dockerfile) {
      this.log('Make sure your image has curl or wget installed: the health check runs one of them inside the container.', 'stderr');
    }
  }

  async healthCheck(): Promise<boolean> {
    const a = this.app;
    if (!a.health_check_enabled) {
      const hc = await run(this.buildServer, `docker inspect --format '{{json .Config.Healthcheck}}' ${q(this.containerName)}`);
      const hasDockerfileHealthcheck = hc.code === 0 && hc.stdout.trim() !== 'null' && hc.stdout.trim() !== '';
      if (!hasDockerfileHealthcheck) {
        const st = await run(this.buildServer, `docker inspect --format '{{.State.Status}}' ${q(this.containerName)}`);
        if (st.stdout.trim() === 'running') setAppStatus(a, 'running');
        return true;
      }
    }
    this.log('Waiting for healthcheck to pass on the new container.');
    if (a.health_check_enabled) {
      if (a.health_check_command) this.log(`Healthcheck command: ${a.health_check_command}`);
      else this.log(`Healthcheck URL (inside the container): ${a.health_check_method}: ${a.health_check_scheme}://${a.health_check_host}:${a.health_check_port || a.ports_exposes.split(',')[0]}${a.health_check_path}`);
    }
    this.log(`Waiting for the start period (${a.health_check_start_period} seconds) before starting healthcheck.`);
    await this.sleep(a.health_check_start_period * 1000);
    for (let n = 1; n <= a.health_check_retries; n++) {
      this.checkCancelled();
      const r = await run(this.buildServer, `docker inspect --format='{{json .State.Health.Status}}' ${q(this.containerName)}`);
      const status = r.code === 0 ? r.stdout.trim().replace(/^"|"$/g, '') : 'unknown';
      this.log(`Attempt ${n} of ${a.health_check_retries} | Healthcheck status: ${status}`);
      const hl = await run(this.buildServer, `docker inspect --format='{{json .State.Health.Log}}' ${q(this.containerName)}`);
      try {
        const logs = JSON.parse(hl.stdout.trim()) as Array<{ Output: string; ExitCode: number }> | null;
        const last = logs?.[logs.length - 1];
        if (last) this.log(`Healthcheck logs: ${last.Output.trim() || '(no output)'} | Return code: ${last.ExitCode}`);
      } catch { /* no health log */ }
      if (status === 'healthy') {
        setAppStatus(a, 'running');
        this.log('New container is healthy.');
        return true;
      }
      if (status === 'unhealthy') {
        this.log('New container is unhealthy.', 'stderr');
        const logs = await run(this.buildServer, `docker logs -n 100 ${q(this.containerName)}`);
        this.log(`Container logs:\n${(logs.stdout + logs.stderr).trim()}`, 'stderr');
        return false;
      }
      const st = await run(this.buildServer, `docker inspect --format '{{.State.Status}}' ${q(this.containerName)}`);
      if (['exited', 'dead'].includes(st.stdout.trim())) {
        this.log(`New container ${st.stdout.trim()}.`, 'stderr');
        const logs = await run(this.buildServer, `docker logs -n 100 ${q(this.containerName)}`);
        this.log(`Container logs:\n${(logs.stdout + logs.stderr).trim()}`, 'stderr');
        return false;
      }
      await this.sleep(a.health_check_interval * 1000);
    }
    return false;
  }

  /** Waits until the proxy routes the new container's first domain (bounded; a miss is a warning). */
  private async waitForProxy(): Promise<void> {
    const d = parseDomains(this.app.fqdn)[0];
    if (!d || this.server.proxy.type !== 'TRAEFIK') return;
    const st = await run(this.server, "docker inspect --format '{{.State.Status}}' coolify-proxy");
    if (st.stdout.trim() !== 'running') return;
    for (let i = 0; i < 10; i++) {
      const r = await run(this.server, `docker exec coolify-proxy wget -S -q -O /dev/null --header ${q(`Host: ${d.host}`)} ${q(`http://127.0.0.1:80${d.path}`)} 2>&1 | grep -m1 'HTTP/' || true`);
      if (r.stdout.includes('HTTP/') && !/ 404 /.test(r.stdout)) return;
      if (d.scheme === 'https' && /30[178]/.test(r.stdout)) return;
      await this.sleep(1000);
    }
    this.log('Warning: the proxy did not report a route to the new container yet.', 'stderr');
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ---------- after success (JOB post_deployment)

  async postDeployment(): Promise<void> {
    // A port the app maps answers on the Mac's loopback by the time the deployment reads finished.
    await syncDoors(this.server).catch(() => undefined);
    const cur = ctx().store.get('deployments', this.d.id)!;
    setStatus(cur, 'finished'); // status first; nothing below can fail the deployment
    ctx().store.update('applications', this.app.id, { git_full_url: this.app.git_repository });
    notify(teamOfApplication(this.app), 'deployment_success', `New version of ${this.app.name} is live.`, { deployment_uuid: this.d.deployment_uuid, application_uuid: this.app.uuid });
    try {
      if (this.app.post_deployment_command) {
        this.log(`Executing post-deployment command: ${this.app.post_deployment_command}`);
        const r = await run(this.server, `docker exec ${q(this.containerName)} sh -c ${q(this.app.post_deployment_command)}`, { timeoutMs: 600000 });
        this.log((r.stdout + r.stderr).trim() || '(no output)', r.code === 0 ? 'stdout' : 'stderr');
        if (r.code !== 0) this.log('Warning: post-deployment command failed.', 'stderr');
      }
    } catch (e) {
      this.log(`Warning: post-deployment step failed: ${e instanceof Error ? e.message : String(e)}`, 'stderr');
    }
    try {
      const { refreshApplication } = await import('./status.ts');
      await refreshApplication(this.app);
    } catch { /* status refresh never fails a deployment */ }
  }

  /** Records what was deployed next to the app's configuration on the server. */
  private async writeDeploymentConfiguration(): Promise<void> {
    if (!this.composeDoc) return;
    const fresh = ctx().store.get('deployments', this.d.id);
    const record = { deployment_uuid: this.d.deployment_uuid, status: fresh?.status, commit: this.commit, image: this.imageName, container_name: this.containerName, finished_at: fresh?.finished_at };
    await writeRemoteFile(this.server, `${this.configDir}/last-deployment.json`, JSON.stringify(record, null, 2), '644');
  }
}

export async function runDeployment(d: Deployment): Promise<void> {
  const job = new DeploymentJob(d);
  await job.handle();
}
