// Container names and labels (R-11, R-12, R-20).
import bcrypt from 'bcryptjs';
import { VERSION } from './context.ts';
import type { Application } from './types.ts';

/** Laravel Str::slug equivalent: ASCII, lower case, runs of other characters become '-'. */
export function slug(s: string | null | undefined): string {
  return String(s ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/@/g, '-at-')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export type ResourceType = 'application' | 'service' | 'database';

/** DKR defaultLabels (R-12). */
export function defaultLabels(o: {
  uuid: string; name: string; projectName: string; resourceName: string; environment: string; pullRequestId?: number;
  type?: ResourceType; subType?: string | null; subUuid?: string | null; subName?: string | null;
}): string[] {
  const type = o.type ?? 'application';
  const labels = [
    'coolify.managed=true',
    `coolify.version=${VERSION}`,
    `coolify.${type}Uuid=${o.uuid}`,
    `coolify.type=${type}`,
    `coolify.name=${slug(o.name)}`,
    `coolify.resourceName=${slug(o.resourceName)}`,
    `coolify.projectName=${slug(o.projectName)}`,
    `coolify.serviceName=${slug(o.subName ?? o.resourceName)}`,
    `coolify.environmentName=${slug(o.environment)}`,
    `coolify.pullRequestId=${o.pullRequestId ?? 0}`,
  ];
  if (type === 'service') {
    if (o.subUuid) labels.push(`coolify.service.subUuid=${o.subUuid}`);
    if (o.subType) labels.push(`coolify.service.subType=${o.subType}`);
    if (o.subName) labels.push(`coolify.service.subName=${slug(o.subName)}`);
  }
  if (type === 'database' && o.subType) labels.push(`coolify.database.subType=${o.subType}`);
  return labels;
}

/** UTC time as YYYYMMDDTHHMMSS. */
export function utcStamp(d = new Date()): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').slice(0, 15);
}

/** DKR generateApplicationContainerName (R-20). */
export function applicationContainerName(app: Pick<Application, 'uuid' | 'custom_container_prefix' | 'settings'>, pullRequestId = 0, now = new Date()): string {
  const consistent = app.settings.is_consistent_container_name_enabled;
  if (pullRequestId !== 0) return `${app.uuid}-pr-${pullRequestId}`;
  if (consistent) return app.settings.custom_internal_name || app.uuid;
  return `${app.custom_container_prefix || app.uuid}-${utcStamp(now)}`;
}

export function isGeneratedContainerName(name: string): boolean {
  return /-\d{8}T\d{6}$/.test(name) || /-\d{12}$/.test(name);
}

export interface ParsedDomain { scheme: 'http' | 'https'; host: string; port: number | null; path: string; raw: string; }

export function parseDomains(fqdn: string | null | undefined): ParsedDomain[] {
  return String(fqdn ?? '').split(',').map((s) => s.trim()).filter(Boolean).flatMap((raw) => {
    const withScheme = /^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`;
    try {
      const u = new URL(withScheme);
      const scheme = u.protocol === 'https:' ? 'https' : 'http';
      return [{ scheme, host: u.hostname, port: u.port ? Number(u.port) : null, path: u.pathname || '/', raw }];
    } catch { return []; }
  });
}

export interface TraefikLabelOptions {
  uuid: string;
  domains: ParsedDomain[];
  onlyPort?: number | null;
  isForceHttpsEnabled?: boolean;
  isGzipEnabled?: boolean;
  isStripprefixEnabled?: boolean;
  serviceName?: string | null;
  redirectDirection?: 'www' | 'non-www' | 'both';
  basicAuth?: { username: string; password: string; cost?: number } | null;
  noindex?: boolean;
  escapeForCompose?: boolean;
}

const GZIP = 'gzip';

/** Traefik routing labels per domain (DKR fqdnLabelsForTraefik behaviour, R-11). */
export function traefikLabels(o: TraefikLabelOptions): string[] {
  const labels: string[] = ['traefik.enable=true'];
  const gzip = o.isGzipEnabled ?? true;
  const strip = o.isStripprefixEnabled ?? true;
  if (gzip) labels.push(`traefik.http.middlewares.${GZIP}.compress=true`);
  labels.push('traefik.http.middlewares.redirect-to-https.redirectscheme.scheme=https');
  const authName = `http-basic-auth-${o.uuid}`;
  if (o.basicAuth) {
    const hash = bcrypt.hashSync(o.basicAuth.password, o.basicAuth.cost ?? 10);
    const value = o.escapeForCompose === false ? hash : hash.replace(/\$/g, '$$$$');
    labels.push(`traefik.http.middlewares.${authName}.basicauth.users=${o.basicAuth.username}:${value}`);
  }
  const cap = o.escapeForCompose === false ? '$' : '$$';
  o.domains.forEach((d, i) => {
    const host = d.host.replace(/^\[|\]$/g, ''); // IPv6 without brackets
    const port = d.port ?? o.onlyPort ?? null;
    const suffix = o.serviceName ? `-${slug(o.serviceName)}` : '';
    const httpLabel = `http-${i}-${o.uuid}${suffix}`;
    const httpsLabel = `https-${i}-${o.uuid}${suffix}`;
    const noindexName = `${i}-${o.uuid}-noindex`;
    const toWww = `${i}-${o.uuid}-to-www`;
    const toNonWww = `${i}-${o.uuid}-to-non-www`;
    if (o.noindex) labels.push(`traefik.http.middlewares.${noindexName}.headers.customresponseheaders.X-Robots-Tag=noindex, nofollow`);
    const middlewares: string[] = [];
    if (d.path !== '/' && strip) {
      const label = d.scheme === 'https' ? httpsLabel : httpLabel;
      labels.push(`traefik.http.middlewares.${label}-stripprefix.stripprefix.prefixes=${d.path}`);
      middlewares.push(`${label}-stripprefix`);
    }
    if (gzip) middlewares.push(GZIP);
    const dir = o.redirectDirection ?? 'both';
    if (dir === 'non-www' && host.startsWith('www.')) {
      labels.push(`traefik.http.middlewares.${toNonWww}.redirectregex.regex=^(http|https)://www\\.(.+)`, `traefik.http.middlewares.${toNonWww}.redirectregex.replacement=${cap}{1}://${cap}{2}`, `traefik.http.middlewares.${toNonWww}.redirectregex.permanent=false`);
      middlewares.push(toNonWww);
    }
    if (dir === 'www' && !host.startsWith('www.')) {
      labels.push(`traefik.http.middlewares.${toWww}.redirectregex.regex=^(http|https)://(?:www\\.)?(.+)`, `traefik.http.middlewares.${toWww}.redirectregex.replacement=${cap}{1}://www.${cap}{2}`, `traefik.http.middlewares.${toWww}.redirectregex.permanent=false`);
      middlewares.push(toWww);
    }
    if (o.basicAuth) middlewares.push(authName);
    if (o.noindex) middlewares.push(noindexName);
    const rule = d.path !== '/' ? `Host(\`${host}\`) && PathPrefix(\`${d.path}\`)` : `Host(\`${host}\`) && PathPrefix(\`/\`)`;
    if (d.scheme === 'https') {
      labels.push(`traefik.http.routers.${httpsLabel}.rule=${rule}`, `traefik.http.routers.${httpsLabel}.entryPoints=https`);
      if (port) labels.push(`traefik.http.routers.${httpsLabel}.service=${httpsLabel}`, `traefik.http.services.${httpsLabel}.loadbalancer.server.port=${port}`);
      if (middlewares.length) labels.push(`traefik.http.routers.${httpsLabel}.middlewares=${middlewares.join(',')}`);
      labels.push(`traefik.http.routers.${httpsLabel}.tls=true`, `traefik.http.routers.${httpsLabel}.tls.certresolver=letsencrypt`);
      // The http router of an https domain redirects to https when force-https is on (default), else serves the same middlewares.
      labels.push(`traefik.http.routers.${httpLabel}.rule=${rule}`, `traefik.http.routers.${httpLabel}.entryPoints=http`);
      if (port) labels.push(`traefik.http.routers.${httpLabel}.service=${httpLabel}`, `traefik.http.services.${httpLabel}.loadbalancer.server.port=${port}`);
      const httpMw = (o.isForceHttpsEnabled ?? true) ? [...(o.noindex ? [noindexName] : []), 'redirect-to-https'] : middlewares;
      if (httpMw.length) labels.push(`traefik.http.routers.${httpLabel}.middlewares=${httpMw.join(',')}`);
    } else {
      // Plain http domains are never redirected.
      labels.push(`traefik.http.routers.${httpLabel}.rule=${rule}`, `traefik.http.routers.${httpLabel}.entryPoints=http`);
      if (port) labels.push(`traefik.http.routers.${httpLabel}.service=${httpLabel}`, `traefik.http.services.${httpLabel}.loadbalancer.server.port=${port}`);
      if (middlewares.length) labels.push(`traefik.http.routers.${httpLabel}.middlewares=${middlewares.join(',')}`);
    }
  });
  return labels;
}

/** Caddy (caddy-docker-proxy) labels for the CADDY proxy type. */
export function caddyLabels(domains: ParsedDomain[], onlyPort: number | null): string[] {
  const labels: string[] = [];
  domains.forEach((d, i) => {
    const port = d.port ?? onlyPort ?? 80;
    labels.push(`caddy_${i}=${d.scheme}://${d.host}`, `caddy_${i}.handle_path=${d.path === '/' ? '/*' : `${d.path}*`}`, `caddy_${i}.handle_path.0_reverse_proxy={{upstreams ${port}}}`);
    if (d.scheme === 'https') labels.push(`caddy_${i}.header=-Server`);
  });
  return labels;
}

export const CONTAINER_STATES = ['running', 'exited', 'restarting', 'paused', 'dead', 'created', 'removing'] as const;
export type ContainerState = typeof CONTAINER_STATES[number];

/** Aggregates container states into a resource status like upstream ("running:healthy", "exited", "degraded:unhealthy"). */
export function aggregateStatus(containers: Array<{ state: string; health: string | null }>): string {
  if (containers.length === 0) return 'exited';
  const states = containers.map((c) => c.state);
  const health = containers.map((c) => c.health ?? 'unknown');
  const healthPart = health.includes('unhealthy') ? 'unhealthy' : health.every((h) => h === 'healthy') ? 'healthy' : health.includes('starting') ? 'starting' : 'unknown';
  if (states.every((s) => s === 'running')) return `running:${healthPart}`;
  if (states.includes('restarting')) return 'restarting';
  if (states.some((s) => s === 'running')) return `degraded:${healthPart}`;
  if (states.includes('paused')) return 'paused';
  if (states.includes('dead')) return 'dead';
  if (states.includes('removing')) return 'removing';
  if (states.every((s) => s === 'created')) return 'created';
  return 'exited';
}

export function toComposeLabels(labels: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of labels) {
    const i = l.indexOf('=');
    out[l.slice(0, i)] = l.slice(i + 1);
  }
  return out;
}
