// Memory Book HTTP client. Members authenticate with the token from their link (/b/:token, /s/:token).
import type { BookView, PublicConfig } from '../../../../shared/book';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; token?: string; opsKey?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.opsKey) headers['x-ops-key'] = opts.opsKey;
  let res: Response;
  try {
    res = await fetch(`/api/book${path}`, { method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  } catch {
    throw new ApiError(0, '인터넷 연결을 확인해 주세요.');
  }
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => ({})) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, json.error ?? '잠시 문제가 생겼어요.');
  return json as T;
}

export const getView = (token: string) => api<BookView>('/me', { token });

/** Resize big phone photos before upload (old photos re-photographed on phones are often 4–8 MB). */
async function shrink(file: File, max = 2200): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1.5 * 1024 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res) => c.toBlob(b => res(b ?? file), 'image/jpeg', 0.88));
  } catch { return file; }
}

export async function uploadPhoto(token: string, file: File): Promise<string> {
  const form = new FormData();
  form.append('photo', await shrink(file), file.name.replace(/\.\w+$/, '') + '.jpg');
  const res = await fetch('/api/book/me/upload', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
  const json = await res.json().catch(() => ({})) as { url?: string; error?: string };
  if (!res.ok || !json.url) throw new ApiError(res.status, json.error ?? '사진을 올리지 못했어요.');
  return json.url;
}

let configCache: Promise<PublicConfig> | undefined;
export const getConfig = () => (configCache ??= api<PublicConfig>('/config'));

/** Anonymous visitor id for the funnel (no cookies, no third-party analytics). */
export function anonId(): string {
  try {
    let id = localStorage.getItem('tachi.book.anon');
    if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('tachi.book.anon', id); }
    return id;
  } catch { return 'na'; }
}
export function track(type: 'landing_view' | 'pricing_view' | 'order_started', data?: Record<string, unknown>): void {
  void api('/track', { body: { type, anonId: anonId(), data } }).catch(() => undefined);
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    try {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch { return false; }
  }
}

/** Share through the OS sheet (KakaoTalk on phones) or copy as a fallback. */
export async function shareLink(text: string, url: string): Promise<'shared' | 'copied' | 'failed'> {
  const nav = navigator as Navigator & { share?: (d: { text?: string; url?: string; title?: string }) => Promise<void> };
  if (nav.share && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
    try { await nav.share({ title: '타치 추억책', text, url }); return 'shared'; } catch { /* cancelled */ }
  }
  return (await copyText(`${text}\n${url}`)) ? 'copied' : 'failed';
}
