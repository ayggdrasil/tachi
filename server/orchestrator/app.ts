// App factory: express + socket.io + REST. Used by server/index.ts and the smoke test.
import '../util/env';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import compression from 'compression';
import QRCode from 'qrcode';
import { nanoid } from 'nanoid';
import { Server } from 'socket.io';
import { createBrain } from '../brain/index';
import { openDb } from '../db';
import { seed } from '../db/seed';
import { ctx, type IO } from './ctx';
import type { Brain } from '../brain/contract';
import { st } from '../i18n';
import { applyLocale, resolveBootLocale } from './locale';
import { installGuards, memoryVisibleToFamily, syncClock } from './core';
import { attachSocketHandlers, preflightModel } from './socket';
import { connectApiKey, isLocalRequest, llmStatus } from './llmKeys';
import { startTicker, stopTicker } from './proactive';
import { log, warn } from '../util/misc';
import type { Locale, ModelKey } from '../../shared/types';
import type { AddressInfo } from 'node:net';
import { mountBook, type MountOptions } from '../book/routes';
import { createFamilySync, createMeaning, createMemoryBrain, createMemoryGraph } from './memoryBrain';
import type { GbrainOptions } from '../gbrain/client';
import type { SyncOptions } from '../gbrain/sync';
import { takeBrainExport } from './brainExport';
import type { Embedder } from '../memory/embedder';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function lanUrls(port: number): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) out.push(`http://${i.address}:${port}`);
  }
  return out;
}

export interface AppOptions {
  port?: number; dataDir?: string; paceMs?: number; quiet?: boolean;
  /** product language for this run (default: stored → TACHI_LOCALE → 'en'); a different stored language is re-seeded */
  locale?: Locale;
  /** inject a brain (tests); defaults to the real one */
  brain?: Brain;
  /** Memory Book options (tests: fake LLM, clock, ops key, no ticker) */
  book?: Partial<Pick<MountOptions, 'llm' | 'now' | 'opsKey' | 'tickMs'>>;
  /** inject the embedding provider (tests); defaults to Gemini when a key is configured */
  embedder?: Embedder;
  /** the family's own GBrain (tests): options, or false for none; defaults to TACHI_GBRAIN_URL / TACHI_GBRAIN_TOKEN */
  gbrain?: (GbrainOptions & SyncOptions) | false;
}

export async function createApp(opts: AppOptions = {}) {
  const port = opts.port ?? Number(process.env.PORT || 4100);
  const dataDir = opts.dataDir ?? path.join(ROOT, 'data');
  const uploadsDir = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const photosDir = path.join(ROOT, 'demo', 'photos');
  fs.mkdirSync(photosDir, { recursive: true });

  const app = express();
  const server = http.createServer(app);
  const io: IO = new Server(server, { cors: { origin: true }, maxHttpBufferSize: 2e6 }) as IO;

  Object.assign(ctx, {
    io, db: await openDb(dataDir), dataDir, rootDir: ROOT, paceMs: opts.paceMs ?? Number(process.env.TACHI_PACE_MS || 800),
    brain: opts.brain ?? createBrain(),
  });
  ctx.memory = createMemoryBrain();
  ctx.graph = createMemoryGraph();
  Object.assign(ctx, createMeaning(opts.embedder));
  ctx.lanUrls = lanUrls(port);
  ctx.resetting = false;
  // the family's own GBrain (optional): a one-way copy of their projection; Tachi never reads it back
  ctx.sync?.stop();
  ctx.sync = opts.gbrain === false ? undefined : createFamilySync(opts.gbrain);
  (ctx as unknown as { __guarded?: boolean }).__guarded = false;
  installGuards();

  // first boot → seed; existing db with an empty graph → rebuild graph from memories
  const boot = resolveBootLocale(opts.locale);
  applyLocale(boot.locale);
  if (!ctx.db.users.all().length) await seed(boot.locale);
  else if (boot.reseed) { // the stored data is in another language: switch it
    ctx.db.wipe();
    applyLocale(boot.locale);
    await seed(boot.locale);
  } else {
    // an existing database from before the memory brain (or after a crash mid-reset): build it from the record once.
    // The graph needs nothing: it is drawn from the brain and the record.
    if (ctx.memory.store.counts().pages === 0) { try { ctx.memory.rebuild(); } catch (e) { warn('memory brain rebuild failed:', e); } }
    // pages whose newest evidence never got compiled (the process stopped between the two): rewrite them now
    else { try { ctx.memory.settleStale(); } catch (e) { warn('memory brain settle failed:', e); } }
  }
  // the family's GBrain catches up with whatever changed while it was off (background, never blocks boot)
  ctx.sync?.start();
  // meaning vectors for anything not embedded yet (background; nothing is sent without a Gemini key)
  ctx.embeddings.backfill();
  const demo = ctx.db.kv.get<import('../../shared/types').DemoState>('demo');
  syncClock(0); // the virtual clock never survives a restart
  if (demo) ctx.db.kv.set('demo', { ...demo, clockOffsetMinutes: 0, lanUrls: ctx.lanUrls, locale: boot.locale });
  ctx.db.kv.set('locale', boot.locale);
  const savedModel = ctx.db.kv.get<ModelKey>('model');
  if (savedModel) { try { ctx.brain.setActiveModel(savedModel); } catch { /* unavailable now */ } }

  // ── REST ──
  app.use(compression()); // skips already-compressed images (compressible-type filter)
  app.use(express.json({ limit: '1mb' }));
  // uploaded photos are capability URLs (unguessable, rotated when the memory goes private): never cache them
  app.use('/uploads', express.static(uploadsDir, { index: false, dotfiles: 'ignore', setHeaders: res => { res.setHeader('Cache-Control', 'private, no-store'); } }));
  app.use('/demo-photos', express.static(photosDir, { maxAge: '1d', setHeaders: res => { res.setHeader('Cache-Control', 'public, max-age=86400'); } }));

  const upload = multer({
    storage: multer.diskStorage({
      destination: uploadsDir,
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '');
        const fallbackExt = file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg';
        cb(null, `${nanoid(24)}${ext && ext.length <= 6 ? ext : fallbackExt}`);
      },
    }),
    limits: { fileSize: 15 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (file.mimetype.startsWith('image/')) cb(null, true);
      else cb(new Error(st('http.imageOnly')));
    },
  });
  app.post('/api/upload', upload.any(), (req, res) => {
    const f = (req.files as Express.Multer.File[] | undefined)?.[0];
    if (!f) { res.status(400).json({ error: st('http.noFile') }); return; }
    res.json({ url: `/uploads/${f.filename}` });
  });

  let qrCache: { key: string; qr: string } | undefined;
  app.get('/api/lan', async (req, res) => {
    const dirKey = process.env.TACHI_DIRECTOR_KEY;
    // only for a browser on this machine: a tunnel (cloudflared, ngrok) also connects from loopback, so forwarded requests never get the key
    const directorUrl = dirKey && isLocalRequest(req) ? `http://localhost:${port}/demo?key=${dirKey}` : undefined;
    const urls = ctx.lanUrls.length ? ctx.lanUrls : [`http://localhost:${port}`];
    try {
      if (qrCache?.key !== urls[0]) qrCache = { key: urls[0], qr: await QRCode.toDataURL(urls[0] + '/', { margin: 1, width: 320 }) };
      res.json({ urls, qr: qrCache.qr, ...(directorUrl ? { directorUrl } : {}) });
    } catch (e) { warn('qr failed:', e); res.json({ urls, qr: '', ...(directorUrl ? { directorUrl } : {}) }); }
  });
  // bring-your-own LLM key from the landing page: only a browser on the server's own machine (see isLocalRequest)
  app.get('/api/llm', (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(llmStatus(isLocalRequest(req))); });
  app.post('/api/llm/key', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isLocalRequest(req)) { res.status(403).json({ ok: false, error: 'forbidden' }); return; }
    const b = (req.body ?? {}) as { provider?: unknown; key?: unknown; remember?: unknown };
    try { res.json(await connectApiKey(b.provider, b.key, { remember: b.remember === true })); }
    catch (e) { warn('api/llm/key failed:', e); res.status(500).json({ ok: false, error: 'other' }); }
  });
  app.get('/api/demo-photos', (_req, res) => {
    let files: string[] = [];
    try { files = fs.readdirSync(photosDir).filter(f => /\.(jpe?g|png|webp|gif)$/i.test(f)).sort(); } catch { /* none */ }
    res.json(files.map(f => `/demo-photos/${f}`));
  });
  app.get('/api/graph', async (req, res) => {
    try {
      const dirKey = process.env.TACHI_DIRECTOR_KEY;
      const seniorKey = process.env.TACHI_SENIOR_KEY;
      const full = dirKey ? req.query.key === dirKey : seniorKey ? req.query.key === seniorKey : false; // ?as=director alone never unlocks the private graph
      if (full) { res.json(ctx.graph.subgraph()); return; }
      const ids = ctx.db.memories.all().filter(memoryVisibleToFamily).map(m => m.id);
      res.json(ids.length ? ctx.graph.subgraph(ids) : { nodes: [], edges: [] });
    } catch (e) { res.status(500).json({ error: String(e) }); }
  });
  // who deleted or forgot what, when (ids and counts only) — for the Director
  app.get('/api/audit', async (req, res) => {
    const dirKey = process.env.TACHI_DIRECTOR_KEY;
    if (!dirKey || req.query.key !== dirKey) { res.status(403).json({ error: 'director only' }); return; }
    try { res.json(await ctx.db.audit.list(200)); } catch (e) { res.status(500).json({ error: String(e) }); }
  });
  // the brain export behind a one-time link (made by the socket call `brain:export`, which checks who is asking)
  app.get('/api/brain/export/:token', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const b = takeBrainExport(String(req.params.token));
    if (!b) { res.status(404).json({ error: 'expired' }); return; }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${b.name}"`);
    res.end(b.zip);
  });
  app.get('/api/status', (_req, res) => {
    const sync = ctx.sync?.status();
    res.json({
      ok: true, graphEngine: ctx.graph.engine, model: ctx.brain.getModelState().active,
      // how privacy is enforced by the database: RLS per household always; the family role (views only) where roles exist
      privacy: { rls: ctx.db.guard.rls, familyRole: ctx.db.guard.roles },
      // health only: this endpoint is open on the LAN, and URLs / error texts can carry slugs (names); details go to the server log
      memorySync: sync ? { engine: sync.engine, state: sync.state, pages: sync.pages, pending: sync.pending } : null,
    });
  });

  // ── Memory Book (타치 추억책): separate database, never touched by the demo reset ──
  const book = mountBook(app, {
    dataDir, brain: ctx.brain, ...opts.book,
    publicUrl: () => (process.env.TACHI_PUBLIC_URL || '').replace(/\/$/, '') || `http://localhost:${(server.address() as AddressInfo | null)?.port ?? port}`,
  });

  if (process.env.NODE_ENV === 'production') {
    const dist = path.join(ROOT, 'dist');
    app.use(express.static(dist, {
      index: false,
      setHeaders: (res, file) => {
        const rel = path.relative(dist, file).split(path.sep);
        if (rel[0] === 'assets') res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); // hashed filenames
        else res.setHeader('Cache-Control', 'no-cache');
      },
    }));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) { next(); return; }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(dist, 'index.html'), err => { if (err) next(); });
    });
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    warn('http error:', err);
    res.status(400).json({ error: err instanceof Error ? err.message : st('err.generic') });
  });

  attachSocketHandlers(io);
  startTicker();
  void preflightModel(); // boot: ping the active model if it is a live provider (non-blocking)

  const listen = (p = port): Promise<number> => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(p, '0.0.0.0', () => resolve((server.address() as { port: number }).port));
  });
  const close = async (): Promise<void> => {
    stopTicker();
    book.close();
    ctx.gen++;
    await io.close();
    if (server.listening) await new Promise<void>(r => server.close(() => r()));
    try { ctx.memory?.settle(); } catch { /* compiled truth is derived: rewritten at next boot */ }
    await ctx.sync?.drain();
    try { await ctx.db.close(); } catch { /* already closed */ }
  };
  if (!opts.quiet) log('app ready');
  return { app, server, io, listen, close, ctx, book };
}
