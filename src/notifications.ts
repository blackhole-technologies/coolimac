// Team notifications: generic webhook, Discord and Slack channels (R-31 Notifications).
import { ctx } from './context.ts';
import type { NotificationSettings } from './types.ts';

export type NotificationEvent = 'deployment_success' | 'deployment_failure' | 'status_change' | 'backup_success' | 'backup_failure';

export function defaultNotificationSettings(): NotificationSettings {
  return {
    webhook_enabled: false, webhook_url: null, discord_enabled: false, discord_webhook_url: null, slack_enabled: false, slack_webhook_url: null,
    deployment_success: true, deployment_failure: true, status_change: true, backup_success: true, backup_failure: true,
  };
}

const settingsByTeam = new Map<number, NotificationSettings>();

export function teamNotificationSettings(teamId: number): NotificationSettings {
  const inst = ctx().store.all('instance_settings')[0];
  const stored = (inst?.notifications as unknown as Record<string, NotificationSettings> | undefined)?.[String(teamId)];
  return { ...defaultNotificationSettings(), ...(settingsByTeam.get(teamId) ?? stored ?? {}) };
}

export function saveTeamNotificationSettings(teamId: number, patch: Partial<NotificationSettings>): NotificationSettings {
  const { store } = ctx();
  const inst = store.all('instance_settings')[0]!;
  const all = { ...(inst.notifications as unknown as Record<string, NotificationSettings>) };
  const next = { ...teamNotificationSettings(teamId), ...patch };
  all[String(teamId)] = next;
  store.update('instance_settings', inst.id, { notifications: all as unknown as NotificationSettings });
  settingsByTeam.set(teamId, next);
  return next;
}

export const sent: Array<{ team_id: number; event: NotificationEvent; message: string; channel: string; ok: boolean }> = [];

async function post(url: string, body: unknown): Promise<boolean> {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    return r.ok;
  } catch { return false; }
}

/** Sends a notification on every enabled channel; failures are recorded, never thrown. */
export function notify(teamId: number, event: NotificationEvent, message: string, data: Record<string, unknown> = {}): void {
  const s = teamNotificationSettings(teamId);
  if (!s[event]) return;
  const jobs: Array<[string, string, unknown]> = [];
  if (s.webhook_enabled && s.webhook_url) jobs.push(['webhook', s.webhook_url, { event, message, ...data }]);
  if (s.discord_enabled && s.discord_webhook_url) jobs.push(['discord', s.discord_webhook_url, { content: message }]);
  if (s.slack_enabled && s.slack_webhook_url) jobs.push(['slack', s.slack_webhook_url, { text: message }]);
  for (const [channel, url, body] of jobs) {
    void post(url, body).then((ok) => { sent.push({ team_id: teamId, event, message, channel, ok }); if (sent.length > 200) sent.shift(); });
  }
}

export async function testNotification(teamId: number): Promise<Array<{ channel: string; ok: boolean }>> {
  const s = teamNotificationSettings(teamId);
  const out: Array<{ channel: string; ok: boolean }> = [];
  if (s.webhook_enabled && s.webhook_url) out.push({ channel: 'webhook', ok: await post(s.webhook_url, { event: 'test', message: 'Test notification from Coolify for macOS.' }) });
  if (s.discord_enabled && s.discord_webhook_url) out.push({ channel: 'discord', ok: await post(s.discord_webhook_url, { content: 'Test notification from Coolify for macOS.' }) });
  if (s.slack_enabled && s.slack_webhook_url) out.push({ channel: 'slack', ok: await post(s.slack_webhook_url, { text: 'Test notification from Coolify for macOS.' }) });
  return out;
}
