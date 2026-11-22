// Public ids (R-2). CUID2-shaped: a lower-case letter followed by base-36 characters derived from a
// SHA3 hash of time, a counter, a per-process fingerprint and random bytes. URL-safe and collision-resistant.
import { createHash, randomBytes } from 'node:crypto';

const fingerprint = createHash('sha3-512').update(randomBytes(32)).update(String(process.pid)).digest('hex');
let counter = Math.floor(Math.random() * 476782367);

export function newId(length = 24): string {
  const letter = String.fromCharCode(97 + Math.floor(Math.random() * 26));
  const hash = createHash('sha3-512')
    .update(Date.now().toString(36))
    .update((counter++).toString(36))
    .update(randomBytes(32))
    .update(fingerprint)
    .digest();
  let out = '';
  for (const byte of hash) out += (byte % 36).toString(36);
  return letter + out.slice(0, length - 1);
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Password-like secret from a restricted alphabet (generated service credentials, R-26). */
export function randomPassword(length = 32): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = randomBytes(length);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}
