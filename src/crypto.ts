// Secrets at rest (non-functional: private keys, env values, tokens). AES-256-GCM with a 0600 master key.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';

let masterKey: Buffer | null = null;

export function loadMasterKey(path: string): void {
  if (!existsSync(path)) {
    writeFileSync(path, randomBytes(32).toString('base64'), { mode: 0o600 });
  }
  chmodSync(path, 0o600);
  masterKey = Buffer.from(readFileSync(path, 'utf8').trim(), 'base64');
  if (masterKey.length !== 32) throw new Error('master key must be 32 bytes');
}

function key(): Buffer {
  if (!masterKey) throw new Error('master key not loaded');
  return masterKey;
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return 'enc:v1:' + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function decrypt(stored: string | null | undefined): string {
  if (stored === null || stored === undefined) return '';
  if (!stored.startsWith('enc:v1:')) return stored;
  const raw = Buffer.from(stored.slice(7), 'base64');
  const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

export function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}
