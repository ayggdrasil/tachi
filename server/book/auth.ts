// Capability links. Each member gets an unguessable token (24 chars of nanoid ≈ 143 bits). Lookup is by SHA-256; the
// token itself is kept only sealed with the server secret (AES-256-GCM) so reminders can carry the member's own link,
// while a copy of book.db without the secret file leaks no working link. Rotating a link revokes the old one.
import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { customAlphabet, nanoid } from 'nanoid';

export const newToken = (): string => nanoid(24);
export const hashToken = (t: string): string => createHash('sha256').update(t).digest('hex');

/** Human-friendly project code for bank-transfer matching and phone support (no 0/O/1/I). */
const codeAlphabet = customAlphabet('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', 4);
export const newProjectCode = (): string => `TB-${codeAlphabet()}`;
export const newReferralCode = (): string => customAlphabet('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', 6)();

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Bearer token from the Authorization header, or ?t= for plain GET links (print preview opened in a new tab). */
export function tokenFrom(req: { headers: Record<string, unknown>; query?: Record<string, unknown>; method?: string }): string | undefined {
  const h = req.headers.authorization;
  if (typeof h === 'string' && h.startsWith('Bearer ')) return h.slice(7).trim() || undefined;
  const q = req.query?.t;
  if (req.method === 'GET' && typeof q === 'string' && q.length >= 16) return q;
  return undefined;
}

export interface Sealer { seal(plain: string): string; open(sealed: string): string | undefined }

/** Secret: TACHI_BOOK_SECRET (any string), else a random one kept in <dataDir>/book.secret (0600). */
export function loadSecret(dataDir: string): Buffer {
  const env = process.env.TACHI_BOOK_SECRET;
  if (env) return createHash('sha256').update(env).digest();
  const file = path.join(dataDir, 'book.secret');
  try { const b = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64'); if (b.length === 32) return b; } catch { /* first boot */ }
  const key = randomBytes(32);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, key.toString('base64'), { mode: 0o600 });
  return key;
}

export function createSealer(key: Buffer): Sealer {
  return {
    seal(plain) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
    },
    open(sealed) {
      try {
        const b = Buffer.from(sealed, 'base64');
        const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
        d.setAuthTag(b.subarray(12, 28));
        return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
      } catch { return undefined; }
    },
  };
}
