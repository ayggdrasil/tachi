// HTTP surface of the Memory Book: /api/book/* (public, member, ops) and /book-uploads/*.
// Members authenticate with their capability link (Authorization: Bearer <token>); the operator with TACHI_BOOK_OPS_KEY.
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { nanoid } from 'nanoid';
import type { Brain } from '../brain/contract';
import { STAGES, type BookMember, type BookProject, type BookStage } from '../../shared/book';
import { openBookDb } from './db';
import { brainLlm, createBookAI, type LlmJson } from './ai';
import { BookError, BookService } from './service';
import { channelFromEnv } from './notify';
import { safeEqual, tokenFrom } from './auth';

export interface MountOptions {
  dataDir: string;
  brain: Brain;
  publicUrl: () => string;
  opsKey?: string;
  /** tests: fake LLM / fixed clock / no ticker */
  llm?: LlmJson | null;
  now?: () => Date;
  tickMs?: number;
}

type Authed = Request & { member?: BookMember; project?: BookProject };

/** tiny sliding-window limiter per IP + bucket */
function limiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip ?? 'x';
    const now = Date.now();
    const list = (hits.get(key) ?? []).filter(t => now - t < windowMs);
    if (list.length >= max) { res.status(429).json({ error: '잠시 후에 다시 시도해 주세요.' }); return; }
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) hits.clear();
    next();
  };
}

export function mountBook(app: Express, o: MountOptions) {
  const uploadsDir = path.join(o.dataDir, 'book-uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = openBookDb(o.dataDir);
  const llm = o.llm === null ? undefined : o.llm ?? brainLlm(o.brain);
  const service = new BookService({ db, ai: createBookAI(llm), dataDir: o.dataDir, uploadsDir, publicUrl: o.publicUrl, now: o.now, channel: channelFromEnv() });
  const opsKey = o.opsKey ?? process.env.TACHI_BOOK_OPS_KEY ?? nanoid(12);

  // capability pages: never leak the token through Referer
  app.use(['/b/', '/s/'], (_req, res, next) => { res.setHeader('Referrer-Policy', 'no-referrer'); next(); });
  app.use('/book-uploads', express.static(uploadsDir, { index: false, dotfiles: 'ignore', setHeaders: res => { res.setHeader('Cache-Control', 'private, no-store'); } }));

  const r = express.Router();
  r.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  const wrap = (fn: (req: Authed, res: Response) => unknown | Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve().then(() => fn(req as Authed, res)).then(v => { if (v !== undefined && !res.headersSent) res.json(v); }).catch(next);
  };
  const auth = (req: Request, res: Response, next: NextFunction) => {
    const hit = service.authenticate(tokenFrom(req as unknown as Parameters<typeof tokenFrom>[0]));
    if (!hit) { res.status(401).json({ error: '링크가 맞지 않거나 바뀌었어요. 받은 최신 링크로 다시 열어 주세요.' }); return; }
    (req as Authed).member = hit.member;
    (req as Authed).project = hit.project;
    next();
  };
  const ops = (req: Request, res: Response, next: NextFunction) => {
    const k = req.header('x-ops-key') ?? (req.method === 'GET' && typeof req.query.key === 'string' ? req.query.key : '');
    if (!k || !safeEqual(k, opsKey)) { res.status(401).json({ error: 'ops key required' }); return; }
    next();
  };
  const me = (req: Authed) => req.member!;
  const view = (req: Authed) => service.view(service.db.members.get(me(req).id) ?? me(req));
  const html = (res: Response, body: string) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data: http://book.local; style-src 'unsafe-inline'");
    res.send(body);
  };

  const upload = multer({
    storage: multer.diskStorage({
      destination: uploadsDir,
      filename: (_req, file, cb) => {
        const ext = file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : file.mimetype === 'image/gif' ? '.gif' : '.jpg';
        cb(null, `${nanoid(24)}${ext}`);
      },
    }),
    limits: { fileSize: 15 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) cb(null, true);
      else cb(new BookError(400, '사진 파일(JPG, PNG)만 올릴 수 있어요.'));
    },
  });

  // ── public ──
  r.get('/config', wrap(() => service.config()));
  r.get('/code/:code', limiter(30, 60_000), wrap(req => {
    const c = service.checkCode(String(req.params.code));
    return c ? { valid: true, kind: c.kind, discountKrw: c.discountKrw } : { valid: false };
  }));
  r.post('/track', limiter(120, 60_000), wrap((req, res) => { service.track(req.body?.type, req.body?.anonId, req.body?.data && typeof req.body.data === 'object' ? req.body.data : undefined); res.status(204).end(); }));
  r.post('/leads', limiter(10, 600_000), wrap(req => service.createLead(req.body ?? {})));
  r.post('/orders', limiter(10, 600_000), wrap(req => service.createOrder(req.body ?? {})));
  r.post('/payments/toss/confirm', limiter(20, 600_000), wrap(req => service.confirmToss(req.body ?? {})));

  // ── member ──
  const m = express.Router();
  m.use(auth);
  m.get('/', wrap(req => view(req)));
  m.patch('/project', wrap(req => service.updateProject(me(req), req.body ?? {})));
  m.post('/onboarding', wrap(req => service.completeOnboarding(me(req))));
  m.post('/members', wrap(req => { const out = service.invite(me(req), req.body ?? {}); return { ...out, view: view(req) }; }));
  m.post('/members/:id/link', wrap(req => ({ ...service.rotateLink(me(req), String(req.params.id)), view: view(req) })));
  m.delete('/members/:id', wrap(req => { service.removeMember(me(req), String(req.params.id)); return view(req); }));
  m.post('/questions', wrap(req => { service.addQuestion(me(req), req.body ?? {}); return view(req); }));
  m.delete('/questions/:id', wrap(req => { service.deleteQuestion(me(req), String(req.params.id)); return view(req); }));
  m.post('/upload', upload.single('photo'), wrap(req => {
    if (!req.file) throw new BookError(400, '사진을 골라 주세요.');
    return { url: `/book-uploads/${req.file.filename}` };
  }));
  m.post('/photos', wrap(req => ({ ...service.addPhoto(me(req), req.body ?? {}), view: view(req) })));
  m.post('/consent', wrap(req => service.giveConsent(me(req), req.body?.assisted === true)));
  m.post('/sessions', wrap(req => { const session = service.startSession(me(req), req.body ?? {}); return { session, view: view(req) }; }));
  m.post('/sessions/:id/answer', wrap(async req => ({ ...(await service.answer(me(req), String(req.params.id), req.body ?? {})), view: view(req) })));
  m.post('/sessions/:id/skip', wrap(async req => ({ session: await service.skip(me(req), String(req.params.id)), view: view(req) })));
  m.post('/sessions/:id/finish', wrap(async req => ({ ...(await service.finish(me(req), String(req.params.id))), view: view(req) })));
  m.patch('/stories/:id', wrap(req => { service.editStory(me(req), String(req.params.id), req.body ?? {}); return view(req); }));
  m.post('/stories/:id/comments', wrap(req => { service.commentStory(me(req), String(req.params.id), req.body?.text); return view(req); }));
  m.post('/stories/:id/heart', wrap(req => { service.heartStory(me(req), String(req.params.id)); return view(req); }));
  m.put('/letter', wrap(req => { service.writeLetter(me(req), req.body?.text); return view(req); }));
  m.post('/compose', wrap(req => service.composeAsOrganizer(me(req))));
  m.post('/reopen', wrap(req => service.reopen(me(req))));
  m.post('/approve', wrap(req => service.approve(me(req), req.body?.confirm)));
  m.get('/book.html', wrap((req, res) => {
    if (me(req).role === 'senior') throw new BookError(403, '책 미리보기는 가족 화면에서 볼 수 있어요.');
    html(res, service.bookHtml(me(req).projectId, req.query.print === '1' ? 'print' : 'screen', { draftLabel: true }));
  }));
  r.use('/me', m);

  // ── operator ──
  const op = express.Router();
  op.use(ops);
  op.get('/projects', wrap(req => service.opsList(typeof req.query.stage === 'string' ? req.query.stage : undefined)));
  op.get('/projects/:id', wrap(req => service.opsDetail(String(req.params.id))));
  op.post('/projects/:id/stage', wrap(req => {
    const to = String(req.body?.to ?? '') as BookStage;
    if (!STAGES.some(s => s.key === to)) throw new BookError(400, 'unknown stage');
    service.opsTransition(String(req.params.id), to, req.body?.note, req.body?.force === true);
    return service.opsDetail(String(req.params.id));
  }));
  op.post('/projects/:id/paid', wrap(req => { service.markPaid(String(req.params.id), 'ops', { depositorName: req.body?.depositorName }); return service.opsDetail(String(req.params.id)); }));
  op.post('/projects/:id/ship', wrap(req => { service.opsShip(String(req.params.id), req.body ?? {}); return service.opsDetail(String(req.params.id)); }));
  op.post('/projects/:id/compose', wrap(req => { service.compose(String(req.params.id), 'ops'); return service.opsDetail(String(req.params.id)); }));
  op.post('/projects/:id/note', wrap(req => { service.opsNote(String(req.params.id), req.body?.text); return service.opsDetail(String(req.params.id)); }));
  op.delete('/projects/:id', wrap(req => { service.opsDelete(String(req.params.id), String(req.body?.confirm ?? '')); return { ok: true }; }));
  op.get('/projects/:id/book.html', wrap((req, res) => html(res, service.bookHtml(String(req.params.id), req.query.print === '1' ? 'print' : 'screen'))));
  op.get('/projects/:id/book.pdf', wrap(async (req, res) => {
    const pdf = await service.bookPdf(String(req.params.id));
    if (!pdf) throw new BookError(501, 'PDF 변환기(Playwright)가 없어요. 인쇄용 HTML을 열어 브라우저에서 PDF로 저장해 주세요.');
    const p = service.db.projects.get(String(req.params.id))!;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${p.code}.pdf"`);
    res.send(pdf);
  }));
  op.get('/outbox', wrap(req => {
    const st = req.query.status;
    const items = st === 'sent' || st === 'failed' || st === 'skipped' ? service.db.outbox.byStatus(st) : service.db.outbox.byStatus('queued');
    return items.map(it => ({ ...it, projectCode: service.db.projects.get(it.projectId)?.code }));
  }));
  op.post('/outbox/:id', wrap(req => {
    const st = req.body?.status;
    if (st !== 'sent' && st !== 'skipped' && st !== 'queued') throw new BookError(400, 'status must be sent | skipped | queued');
    const it = service.outbox.mark(String(req.params.id), st);
    if (!it) throw new BookError(404, 'not found');
    return it;
  }));
  op.get('/metrics', wrap(() => service.metrics()));
  op.get('/leads', wrap(() => service.db.leads.all()));
  op.post('/tick', wrap(() => service.tick()));
  r.use('/ops', op);

  r.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof BookError) { res.status(err.status).json({ error: err.message }); return; }
    if (err instanceof multer.MulterError) { res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? '사진은 15MB까지 올릴 수 있어요.' : '사진을 올리지 못했어요.' }); return; }
    console.warn('[book] request failed:', err);
    res.status(500).json({ error: '잠시 문제가 생겼어요. 조금 뒤에 다시 시도해 주세요.' });
  });
  r.use((_req, res) => { res.status(404).json({ error: 'not found' }); });
  app.use('/api/book', r);

  let timer: NodeJS.Timeout | undefined;
  const tickMs = o.tickMs ?? Number(process.env.TACHI_BOOK_TICK_MS || 60_000);
  if (tickMs > 0) {
    timer = setInterval(() => { service.tick().catch(e => console.warn('[book] tick failed:', e)); }, tickMs);
    timer.unref();
  }
  return {
    service, opsKey,
    close() { if (timer) clearInterval(timer); try { db.close(); } catch { /* closed */ } },
  };
}
