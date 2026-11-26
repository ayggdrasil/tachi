// Print-ready PDF through headless Chromium (Playwright), when it is installed. Without it the ops console falls back to
// the print HTML (browser → 인쇄 → PDF로 저장, the CSS sets A5 pages). Uploaded photos are served from disk via route().
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// minimal surface we use (playwright is not a project dependency, so no type import)
interface PWRoute { request(): { url(): string }; fulfill(r: { status: number; contentType?: string; body: string | Buffer }): Promise<void> }
interface PWPage { route(pattern: string, h: (r: PWRoute) => Promise<void>): Promise<void>; goto(url: string, o: Record<string, unknown>): Promise<unknown>; pdf(o: Record<string, unknown>): Promise<Buffer> }
interface PW { chromium: { launch(): Promise<{ newPage(): Promise<PWPage>; close(): Promise<void> }> } }

export function playwrightAvailable(): boolean {
  try { createRequire(import.meta.url).resolve('playwright'); return true; } catch { return false; }
}

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };

/** Render `html` (asset URLs like /book-uploads/x.jpg) to an A5 PDF. Returns undefined when Playwright is unavailable. */
export async function renderPdf(html: string, uploadsDir: string): Promise<Buffer | undefined> {
  let pw: PW;
  try { pw = createRequire(import.meta.url)('playwright') as PW; } catch { return undefined; }
  const browser = await pw.chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('http://book.local/**', async route => {
      const u = new URL(route.request().url());
      if (u.pathname === '/book.html') { await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }); return; }
      if (u.pathname.startsWith('/book-uploads/')) {
        const name = path.basename(u.pathname);
        const file = path.join(uploadsDir, name);
        if (fs.existsSync(file)) { await route.fulfill({ status: 200, contentType: MIME[path.extname(name).toLowerCase()] ?? 'application/octet-stream', body: fs.readFileSync(file) }); return; }
      }
      await route.fulfill({ status: 404, body: '' });
    });
    await page.goto('http://book.local/book.html', { waitUntil: 'networkidle', timeout: 30000 });
    return await page.pdf({ preferCSSPageSize: true, printBackground: true });
  } finally {
    await browser.close();
  }
}
