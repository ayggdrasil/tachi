// Memory Book service: the whole customer workflow (order → payment → onboarding → interviews → manuscript → review →
// production → shipping → referral) plus the scheduler that keeps it moving without the operator.
// Every role check and privacy rule lives here, not in the UI.
import fs from 'node:fs';
import path from 'node:path';
import { nanoid } from 'nanoid';
import {
  BOOK_PLANS, CHAPTERS, OCCASIONS, REFERRAL_DISCOUNT_KRW, EXTRA_COPY_KRW, SCHEDULE_RULES, addDays, chapterByKey, daysBetween, formatKoDate, kstDate,
  occasionByKey, planByKey, quote,
  type BookLetter, type BookMember, type BookPhoto, type BookProgress, type BookProject, type BookQuestion, type BookSession,
  type BookStage, type BookStory, type BookView, type Cadence, type ChapterKey, type FunnelEvent, type MemberRole, type OpsProjectDetail,
  type OpsProjectRow, type OrderInput, type OrderResult, type OutboxChannel, type PublicConfig, type SeniorProfile, type Shipping, type TurnVia,
  type VoiceStyle,
} from '../../shared/book';
import type { BookDb } from './db';
import { createSealer, hashToken, loadSecret, newProjectCode, newReferralCode, newToken, type Sealer } from './auth';
import type { BookAI } from './ai';
import { Outbox, T, recipientOf, seniorRecipient } from './notify';
import { bankFromEnv, confirmTossPayment, promosFromEnv, tossFromEnv } from './payments';
import { computeSchedule, defaultCadence, kstParts, nextQuestion, progressOf, sessionDue, weekStart } from './schedule';
import { OPEN_FOR_EDITS, OPEN_FOR_STORIES, transitionBlocker } from './state';
import { composeManuscript, renderBookHtml } from './render';
import { playwrightAvailable, renderPdf } from './pdf';
import { isNonAnswer } from './ko';
import { computeMetrics } from './metrics';

export class BookError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const bad = (msg: string) => new BookError(400, msg);
const forbidden = (msg = '이 링크로는 할 수 없는 일이에요.') => new BookError(403, msg);
const notFound = (msg = '찾을 수 없어요.') => new BookError(404, msg);

export interface BookServiceOptions {
  db: BookDb;
  ai: BookAI;
  dataDir: string;
  uploadsDir: string;
  publicUrl: () => string;
  now?: () => Date;
  channel?: OutboxChannel;
}

export interface ProjectPatch {
  title?: string;
  senior?: Partial<SeniorProfile>;
  voice?: VoiceStyle;
  cadence?: Cadence;
  occasionDate?: string | null;
  dedication?: string;
  shipping?: Shipping;
}

const PHONE_RE = /^0\d{1,2}-?\d{3,4}-?\d{4}$/;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const AGE_TITLE: Record<number, string> = { 60: '예순 해', 70: '일흔 해', 80: '여든 해', 88: '여든여덟 해', 90: '아흔 해' };
const s = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const CHAPTER_HINTS: [RegExp, ChapterKey][] = [
  [/고향|어릴|어렸|어린 시절|태어|할머니 댁|놀이/, 'roots'], [/학교|선생님|청춘|젊었|스무|처녀|총각/, 'youth'],
  [/일하|직장|회사|장사|가게|농사|월급|공장|살림/, 'work'], [/결혼|연애|만나셨|처음 만난|신혼|프러포즈|아빠를|엄마를|할아버지를|할머니를/, 'love'],
  [/나를 낳|우리를|키우|임신|첫째|막내|육아|학교 보내/, 'parenting'], [/형제|자매|친구|이웃|은인/, 'people'],
  [/여행|처음|가장|전쟁|이사|사건/, 'moments'], [/하고 싶은 말|손주|교훈|후회|요즘|건강|바라는/, 'legacy'],
];
const guessChapter = (text: string): ChapterKey => CHAPTER_HINTS.find(([re]) => re.test(text))?.[1] ?? 'moments';

export class BookService {
  readonly db: BookDb;
  readonly ai: BookAI;
  readonly outbox: Outbox;
  readonly uploadsDir: string;
  private sealer: Sealer;
  private publicUrl: () => string;
  private clock: () => Date;
  private locks = new Map<string, Promise<unknown>>();

  constructor(o: BookServiceOptions) {
    this.db = o.db;
    this.ai = o.ai;
    this.uploadsDir = o.uploadsDir;
    this.publicUrl = o.publicUrl;
    this.clock = o.now ?? (() => new Date());
    this.sealer = createSealer(loadSecret(o.dataDir));
    this.outbox = new Outbox(o.db, o.channel ?? 'manual', () => this.clock());
  }

  /** tests move time; production uses the wall clock */
  setClock(fn: () => Date): void { this.clock = fn; }
  now(): Date { return this.clock(); }
  private iso(): string { return this.clock().toISOString(); }
  private today(): string { return kstDate(this.clock()); }

  /** Serialize async work per key (an answer + its LLM call must not interleave with another answer). */
  private async locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    this.locks.set(key, tail);
    try { return await run; } finally { if (this.locks.get(key) === tail) this.locks.delete(key); }
  }

  // ── small helpers ─────────────────────────────────────────────────────
  private project(id: string): BookProject {
    const p = this.db.projects.get(id);
    if (!p) throw notFound('주문을 찾을 수 없어요.');
    return p;
  }
  private save(p: BookProject): BookProject { p.updatedAt = this.iso(); return this.db.projects.put(p); }
  private members(pid: string): BookMember[] { return this.db.members.byProject(pid); }
  private organizer(pid: string): BookMember {
    const m = this.members(pid).find(x => x.role === 'organizer');
    if (!m) throw new BookError(500, 'organizer missing');
    return m;
  }
  private seniorMember(pid: string): BookMember | undefined { return this.members(pid).find(x => x.role === 'senior'); }
  private event(type: FunnelEvent, projectId?: string, data?: Record<string, unknown>, anonId?: string): void {
    this.db.events.add({ type, projectId, at: this.iso(), anonId, data });
  }
  private audit(pid: string, actor: string, action: string, data?: Record<string, unknown>): void { this.db.audit.add(pid, actor, action, data, this.iso()); }

  private issueToken(memberId: string): string {
    const t = newToken();
    this.db.members.setToken(memberId, hashToken(t), this.sealer.seal(t));
    return t;
  }
  /** the member's current link (recovered from the sealed token) */
  memberLink(m: BookMember): string | undefined {
    const enc = this.db.members.tokenEnc(m.id);
    const t = enc ? this.sealer.open(enc) : undefined;
    return t ? `${this.publicUrl()}/${m.role === 'senior' ? 's' : 'b'}/${t}` : undefined;
  }
  private linkFor(pid: string, role: MemberRole): string | undefined {
    const m = this.members(pid).find(x => x.role === role);
    return m ? this.memberLink(m) : undefined;
  }

  private setStage(p: BookProject, to: BookStage, actor: string, opts: { force?: boolean; note?: string } = {}): BookProject {
    const blocker = transitionBlocker(p.stage, to, { project: p, stories: this.db.stories.byProject(p.id) }, opts.force);
    if (blocker) throw new BookError(409, blocker);
    const from = p.stage;
    p.stage = to;
    p.stageChangedAt = this.iso();
    this.save(p);
    this.audit(p.id, actor, 'stage', { from, to, ...(opts.note ? { note: opts.note } : {}) });
    const ev: Partial<Record<BookStage, FunnelEvent>> = { shipped: 'shipped', completed: 'completed', cancelled: 'cancelled' };
    if (ev[to]) this.event(ev[to]!, p.id);
    return p;
  }

  // ── public: config, codes, orders, leads ──────────────────────────────
  config(): PublicConfig {
    const toss = tossFromEnv();
    return {
      plans: BOOK_PLANS, occasions: OCCASIONS, extraCopyKrw: EXTRA_COPY_KRW, referralDiscountKrw: REFERRAL_DISCOUNT_KRW,
      bank: bankFromEnv(), toss: toss ? { clientKey: toss.clientKey } : undefined,
    };
  }

  checkCode(raw: string | undefined): { kind: 'referral' | 'promo'; code: string; discountKrw: number } | undefined {
    const code = s(raw, 20).toUpperCase();
    if (!code) return undefined;
    const ref = this.db.projects.byReferral(code);
    if (ref && ref.payment.status === 'paid') return { kind: 'referral', code, discountKrw: REFERRAL_DISCOUNT_KRW };
    const promo = promosFromEnv().get(code);
    if (promo) {
      const used = this.db.kv.get<number>(`promo:${code}`) ?? 0;
      if (used < promo.limit) return { kind: 'promo', code, discountKrw: promo.discountKrw };
    }
    return undefined;
  }

  track(type: FunnelEvent, anonId?: string, data?: Record<string, unknown>): void {
    if (!['landing_view', 'pricing_view', 'order_started'].includes(type)) throw bad('unknown event');
    this.event(type, undefined, data, s(anonId, 40) || undefined);
  }

  createLead(input: { name?: string; contact?: string; occasion?: string; occasionDate?: string; message?: string; anonId?: string }) {
    const name = s(input.name, 20), contact = s(input.contact, 60);
    if (!name || !contact) throw bad('이름과 연락처를 적어 주세요.');
    const lead = { id: `ld_${nanoid(10)}`, name, contact, occasion: s(input.occasion, 20) || undefined, occasionDate: YMD_RE.test(input.occasionDate ?? '') ? input.occasionDate : undefined,
      message: s(input.message, 500) || undefined, createdAt: this.iso(), anonId: s(input.anonId, 40) || undefined };
    this.db.leads.add(lead);
    this.event('lead_created', undefined, { occasion: lead.occasion }, lead.anonId);
    return { ok: true };
  }

  createOrder(input: OrderInput): OrderResult {
    const org = input.organizer ?? ({} as OrderInput['organizer']);
    const sen = input.senior ?? ({} as OrderInput['senior']);
    const name = s(org.name, 20), phone = s(org.phone, 20).replace(/\s/g, ''), relation = s(org.relation, 10) || '자녀';
    if (!name) throw bad('주문하시는 분 성함을 적어 주세요.');
    if (!PHONE_RE.test(phone)) throw bad('연락받으실 휴대폰 번호를 확인해 주세요.');
    const email = s(org.email, 80);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('이메일 주소를 확인해 주세요.');
    const seniorName = s(sen.name, 20), callName = s(sen.callName, 10);
    if (!seniorName) throw bad('부모님 성함을 적어 주세요.');
    if (!callName) throw bad('부모님을 어떻게 부르는지 골라 주세요.');
    const birthYear = Number(sen.birthYear) || undefined;
    if (birthYear && (birthYear < 1915 || birthYear > 1975)) throw bad('태어나신 해를 확인해 주세요.');
    const plan = planByKey(input.plan);
    if (!plan) throw bad('상품을 골라 주세요.');
    const occ = occasionByKey(input.occasion);
    if (!occ) throw bad('어떤 날을 위한 책인지 골라 주세요.');
    const today = this.today();
    let occasionDate: string | undefined;
    if (input.occasionDate) {
      if (!YMD_RE.test(input.occasionDate)) throw bad('날짜 형식을 확인해 주세요.');
      if (input.occasionDate <= today) throw bad('기념일은 오늘 이후 날짜로 골라 주세요.');
      if (daysBetween(today, input.occasionDate) > 730) throw bad('기념일은 2년 안의 날짜로 골라 주세요.');
      occasionDate = input.occasionDate;
    }
    if (!input.consent?.privacy || !input.consent?.terms || !input.consent?.overseas) throw bad('필수 동의 항목에 체크해 주세요.');
    const method = input.paymentMethod === 'toss' ? 'toss' : 'bank';
    if (method === 'toss' && !tossFromEnv()) throw bad('지금은 카드 결제를 쓸 수 없어요. 계좌이체로 주문해 주세요.');
    const code = this.checkCode(input.code);
    if (input.code && !code) throw bad('할인 코드를 확인해 주세요.');
    const q = quote(plan, Number(input.extraCopies) || 0, code?.discountKrw ?? 0);

    const now = this.iso();
    let pcode = newProjectCode();
    while (this.db.projects.byCode(pcode)) pcode = newProjectCode();
    let ref = newReferralCode();
    while (this.db.projects.byReferral(ref)) ref = newReferralCode();
    const schedule = computeSchedule({ plan: plan.key, copies: q.copies, occasionDate }, today);
    const project: BookProject = {
      id: `bp_${nanoid(10)}`, code: pcode, stage: 'awaiting_payment', stageChangedAt: now, plan: plan.key, copies: q.copies, quote: q,
      occasion: occ.key, occasionDate,
      title: occ.age && AGE_TITLE[occ.age] ? `${seniorName}의 ${AGE_TITLE[occ.age]}` : `${seniorName}의 이야기`,
      senior: { name: seniorName, callName, birthYear, hasPhone: false },
      voice: 'spoken', cadence: defaultCadence(schedule.sessionsPerWeek), schedule,
      payment: { method, status: 'pending', orderId: `tb_${nanoid(18)}`, depositorName: `${name}${pcode.slice(3)}` },
      referralCode: ref, ...(code?.kind === 'referral' ? { referredBy: code.code } : {}), ...(code?.kind === 'promo' ? { promoCode: code.code } : {}),
      createdAt: now, updatedAt: now,
    };
    const organizer: BookMember = { id: `bm_${nanoid(10)}`, projectId: project.id, role: 'organizer', name, relation, phone, email: email || undefined, createdAt: now };
    const senior: BookMember = { id: `bm_${nanoid(10)}`, projectId: project.id, role: 'senior', name: seniorName, relation: '본인', createdAt: now };
    let token = '';
    this.db.tx(() => {
      this.db.projects.put(project);
      this.db.members.put(organizer);
      this.db.members.put(senior);
      token = this.issueToken(organizer.id);
      this.issueToken(senior.id);
      CHAPTERS.forEach((c, ci) => c.questions.forEach((text, qi) => this.db.questions.put({
        id: `bq_${nanoid(10)}`, projectId: project.id, chapter: c.key, text, title: c.titles[qi], source: 'plan', status: 'queued', order: ci * 100 + qi, createdAt: now,
      })));
      if (code?.kind === 'promo') this.db.kv.set(`promo:${code.code}`, (this.db.kv.get<number>(`promo:${code.code}`) ?? 0) + 1);
    });
    this.audit(project.id, organizer.id, 'order', { plan: plan.key, total: q.totalKrw, method, code: code?.code });
    this.event('order_created', project.id, { plan: plan.key, total: q.totalKrw, occasion: occ.key }, s(input.anonId, 40) || undefined);
    if (code?.kind === 'referral') this.event('referral_used', project.id, { code: code.code });
    const bank = bankFromEnv();
    const link = `${this.publicUrl()}/b/${token}`;
    if (method === 'bank') {
      this.outbox.enqueue({ project, template: 'order_received', to: recipientOf(organizer), text: T.orderReceived(project, name, bank, project.payment.depositorName), link, dedupeKey: `order:${project.id}` });
    }
    this.outbox.enqueue({ project, template: 'ops_alert', to: { name: '운영팀' }, text: `새 주문 ${pcode} · ${plan.name} · ${q.totalKrw.toLocaleString('ko-KR')}원 · ${name}(${relation}) · ${occ.label}${occasionDate ? ` ${occasionDate}` : ''}`, dedupeKey: `ops:new:${project.id}` });
    return {
      projectId: project.id, code: pcode, organizerLink: link, quote: q, schedule,
      payment: { method, orderId: project.payment.orderId, amount: q.totalKrw, orderName: `타치 추억책 · ${plan.name}`, depositorName: project.payment.depositorName!, bank },
    };
  }

  /** Payment confirmed (operator for bank transfers, Toss confirm for cards) → onboarding. Idempotent. */
  markPaid(projectId: string, actor: string, extra: { depositorName?: string; tossPaymentKey?: string } = {}): BookProject {
    const p = this.project(projectId);
    if (p.payment.status === 'paid') return p;
    if (p.stage !== 'awaiting_payment') throw new BookError(409, '결제 대기 상태가 아니에요.');
    p.payment = { ...p.payment, status: 'paid', paidAt: this.iso(), ...(extra.depositorName ? { depositorName: s(extra.depositorName, 20) } : {}), ...(extra.tossPaymentKey ? { tossPaymentKey: extra.tossPaymentKey } : {}) };
    this.save(p);
    this.audit(p.id, actor, 'paid', { method: p.payment.method, amount: p.quote.totalKrw });
    this.event('paid', p.id, { total: p.quote.totalKrw, method: p.payment.method });
    this.setStage(p, 'onboarding', actor);
    const org = this.organizer(p.id);
    this.outbox.enqueue({ project: p, template: 'payment_confirmed', to: recipientOf(org), text: T.paymentConfirmed(p, org.name), link: this.memberLink(org), dedupeKey: `paid:${p.id}` });
    return p;
  }

  async confirmToss(input: { paymentKey?: unknown; orderId?: unknown; amount?: unknown }): Promise<{ organizerLink?: string; code: string }> {
    const orderId = s(input.orderId, 80), paymentKey = s(input.paymentKey, 200), amount = Number(input.amount);
    const p = orderId ? this.db.projects.byOrderId(orderId) : undefined;
    if (!p || !paymentKey) throw notFound('주문을 찾을 수 없어요.');
    if (p.payment.status === 'paid') return { code: p.code, organizerLink: this.memberLink(this.organizer(p.id)) };
    if (amount !== p.quote.totalKrw) { this.audit(p.id, 'toss', 'amount_mismatch', { amount, expected: p.quote.totalKrw }); throw bad('결제 금액이 주문과 달라요.'); }
    const r = await confirmTossPayment({ paymentKey, orderId, amount });
    if (!r.ok) { this.audit(p.id, 'toss', 'confirm_failed', { status: r.status, code: r.code }); throw new BookError(402, r.message || '결제를 확인하지 못했어요.'); }
    this.markPaid(p.id, 'toss', { tossPaymentKey: paymentKey });
    return { code: p.code, organizerLink: this.memberLink(this.organizer(p.id)) };
  }

  // ── members ───────────────────────────────────────────────────────────
  authenticate(token: string | undefined): { member: BookMember; project: BookProject } | undefined {
    if (!token || token.length < 16 || token.length > 64) return undefined;
    const member = this.db.members.byTokenHash(hashToken(token));
    if (!member) return undefined;
    const project = this.db.projects.get(member.projectId);
    if (!project) return undefined;
    const now = this.iso();
    if (!member.joinedAt) {
      member.joinedAt = now;
      if (member.role === 'senior') this.event('senior_joined', project.id);
      else if (member.role === 'family') this.event('family_joined', project.id);
    }
    if (!member.lastSeenAt || Date.parse(now) - Date.parse(member.lastSeenAt) > 60_000) { member.lastSeenAt = now; this.db.members.put(member); }
    else if (member.joinedAt === now) this.db.members.put(member);
    return { member, project };
  }

  private progress(p: BookProject): BookProgress {
    return progressOf(p, this.db.stories.byProject(p.id), this.db.sessions.byProject(p.id), this.now());
  }

  /** Role-filtered view: the senior sees their own stories and the next question; family never sees contacts or hidden text. */
  view(me: BookMember): BookView {
    const p = this.project(me.projectId);
    const members = this.members(p.id);
    const stories = this.db.stories.byProject(p.id);
    const questions = this.db.questions.byProject(p.id).sort((a, b) => a.order - b.order);
    const sessions = this.db.sessions.byProject(p.id);
    const open = sessions.find(x => x.status === 'open');
    const progress = this.progress(p);
    const next = p.stage === 'interviewing' ? nextQuestion(questions, stories) : undefined;
    const photos = this.db.photos.byProject(p.id);
    const letters = this.db.letters.byProject(p.id);
    if (me.role === 'senior') {
      const project: BookProject = { ...p, payment: { ...p.payment, orderId: '', depositorName: undefined, tossPaymentKey: undefined }, shipping: undefined, quote: { ...p.quote }, referralCode: '', referredBy: undefined, promoCode: undefined };
      const qids = new Set([open?.questionId, next?.id].filter(Boolean));
      const needPhotos = new Set(stories.flatMap(x => x.photoIds).concat(questions.filter(q => qids.has(q.id) && q.photoId).map(q => q.photoId!)));
      return {
        me, project, members: members.map(m => ({ id: m.id, projectId: m.projectId, role: m.role, name: m.name, relation: m.relation, createdAt: m.createdAt })),
        questions: questions.filter(q => qids.has(q.id)), stories, photos: photos.filter(x => needPhotos.has(x.id)), letters: [],
        progress, openSession: open, nextQuestion: next,
      };
    }
    const isOrg = me.role === 'organizer';
    const visibleStories = stories.map(x => (x.hidden && x.hiddenBy === 'senior'
      ? { ...x, title: '부모님이 빼 두신 이야기', body: '', pullQuote: undefined, people: [], place: undefined, comments: [] } : x));
    const project: BookProject = isOrg ? p : { ...p, payment: { method: p.payment.method, status: p.payment.status, orderId: '' }, shipping: undefined, quote: { ...p.quote } };
    const links: Record<string, string> = {};
    if (isOrg) for (const m of members) { const l = this.memberLink(m); if (l) links[m.id] = l; }
    return {
      me, project,
      members: members.map(m => (isOrg || m.id === me.id ? m : { ...m, phone: undefined, email: undefined })),
      questions, stories: visibleStories, photos, letters, progress, openSession: open, nextQuestion: next,
      ...(isOrg ? { links } : {}),
    };
  }

  private requireRole(me: BookMember, roles: MemberRole[]): void { if (!roles.includes(me.role)) throw forbidden(); }
  private requireStage(p: BookProject, stages: BookStage[], msg = '지금 단계에서는 할 수 없어요.'): void { if (!stages.includes(p.stage)) throw new BookError(409, msg); }

  updateProject(me: BookMember, patch: ProjectPatch): BookView {
    this.requireRole(me, ['organizer']);
    const p = this.project(me.projectId);
    this.requireStage(p, ['onboarding', 'interviewing', 'drafting', 'review'], '제작이 시작된 뒤에는 바꿀 수 없어요. 운영팀에 문의해 주세요.');
    if (patch.title !== undefined) { const t = s(patch.title, 30); if (!t) throw bad('책 제목을 적어 주세요.'); p.title = t; }
    if (patch.senior) {
      const x = patch.senior;
      if (x.name !== undefined) { const n = s(x.name, 20); if (!n) throw bad('부모님 성함을 적어 주세요.'); p.senior.name = n; const sm = this.seniorMember(p.id); if (sm) this.db.members.put({ ...sm, name: n }); }
      if (x.callName !== undefined) { const c = s(x.callName, 10); if (!c) throw bad('호칭을 골라 주세요.'); p.senior.callName = c; }
      if (x.birthYear !== undefined) { const y = Number(x.birthYear) || undefined; if (y && (y < 1915 || y > 1975)) throw bad('태어나신 해를 확인해 주세요.'); p.senior.birthYear = y; }
      if (x.hometown !== undefined) p.senior.hometown = s(x.hometown, 30) || undefined;
      if (x.hasPhone !== undefined) p.senior.hasPhone = !!x.hasPhone;
      if (x.phone !== undefined) { const ph = s(x.phone, 20).replace(/\s/g, ''); if (ph && !PHONE_RE.test(ph)) throw bad('부모님 휴대폰 번호를 확인해 주세요.'); p.senior.phone = ph || undefined; }
      if (p.senior.hasPhone && !p.senior.phone) p.senior.hasPhone = false;
    }
    if (patch.voice !== undefined) p.voice = patch.voice === 'written' ? 'written' : 'spoken';
    if (patch.cadence) {
      const days = [...new Set((patch.cadence.days ?? []).map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
      const hour = Number(patch.cadence.hour);
      if (!days.length) throw bad('인터뷰 요일을 하나 이상 골라 주세요.');
      if (!Number.isInteger(hour) || hour < 7 || hour > 21) throw bad('시간은 오전 7시부터 저녁 9시 사이로 골라 주세요.');
      p.cadence = { days, hour };
    }
    if (patch.occasionDate !== undefined) {
      if (patch.occasionDate === null || patch.occasionDate === '') p.occasionDate = undefined;
      else {
        if (!YMD_RE.test(patch.occasionDate) || patch.occasionDate <= this.today()) throw bad('기념일은 오늘 이후 날짜로 골라 주세요.');
        p.occasionDate = patch.occasionDate;
      }
      const start = p.stage === 'onboarding' ? this.today() : (p.schedule?.interviewStart ?? this.today());
      p.schedule = computeSchedule({ plan: p.plan, copies: p.copies, occasionDate: p.occasionDate }, start);
    }
    if (patch.dedication !== undefined) p.dedication = s(patch.dedication, 600) || undefined;
    if (patch.shipping) {
      const sh = patch.shipping;
      const name = s(sh.name, 20), phone = s(sh.phone, 20).replace(/\s/g, ''), address = s(sh.address, 200);
      if (!name || !address) throw bad('받는 분과 주소를 적어 주세요.');
      if (!PHONE_RE.test(phone)) throw bad('받는 분 휴대폰 번호를 확인해 주세요.');
      p.shipping = { name, phone, address, postcode: s(sh.postcode, 10) || undefined, memo: s(sh.memo, 100) || undefined };
    }
    this.save(p);
    this.audit(p.id, me.id, 'update', { fields: Object.keys(patch) });
    return this.view(me);
  }

  completeOnboarding(me: BookMember): BookView {
    this.requireRole(me, ['organizer']);
    const p = this.project(me.projectId);
    this.requireStage(p, ['onboarding'], '이미 시작했어요.');
    p.schedule = computeSchedule({ plan: p.plan, copies: p.copies, occasionDate: p.occasionDate }, this.today());
    this.save(p);
    this.setStage(p, 'interviewing', me.id);
    this.event('onboarding_done', p.id);
    const sm = this.seniorMember(p.id);
    const link = sm ? this.memberLink(sm) : undefined;
    this.outbox.enqueue({ project: p, template: 'senior_invite', to: seniorRecipient(p, sm, me), text: T.seniorInvite(p, me.name), link, dedupeKey: `invite:${p.id}` });
    return this.view(me);
  }

  invite(me: BookMember, input: { name?: string; relation?: string; phone?: string }): { member: BookMember; link: string } {
    this.requireRole(me, ['organizer']);
    const p = this.project(me.projectId);
    this.requireStage(p, OPEN_FOR_STORIES, '이제는 가족을 더 초대할 수 없어요.');
    const name = s(input.name, 20), relation = s(input.relation, 10);
    if (!name || !relation) throw bad('이름과 관계를 적어 주세요.');
    const phone = s(input.phone, 20).replace(/\s/g, '');
    if (phone && !PHONE_RE.test(phone)) throw bad('휴대폰 번호를 확인해 주세요.');
    if (this.members(p.id).filter(m => m.role === 'family').length >= 20) throw bad('가족은 20명까지 초대할 수 있어요.');
    const m: BookMember = { id: `bm_${nanoid(10)}`, projectId: p.id, role: 'family', name, relation, phone: phone || undefined, createdAt: this.iso() };
    this.db.members.put(m);
    const t = this.issueToken(m.id);
    this.audit(p.id, me.id, 'invite', { member: m.id, relation });
    return { member: m, link: `${this.publicUrl()}/b/${t}` };
  }

  rotateLink(me: BookMember, memberId: string): { link: string } {
    this.requireRole(me, ['organizer']);
    const target = this.db.members.get(memberId);
    if (!target || target.projectId !== me.projectId) throw notFound();
    const t = this.issueToken(target.id);
    this.audit(me.projectId, me.id, 'rotate_link', { member: target.id });
    return { link: `${this.publicUrl()}/${target.role === 'senior' ? 's' : 'b'}/${t}` };
  }

  removeMember(me: BookMember, memberId: string): void {
    this.requireRole(me, ['organizer']);
    const target = this.db.members.get(memberId);
    if (!target || target.projectId !== me.projectId) throw notFound();
    if (target.role !== 'family') throw bad('주문하신 분과 부모님은 뺄 수 없어요.');
    this.db.members.delete(target.id);
    this.audit(me.projectId, me.id, 'remove_member', { member: target.id });
  }

  // ── questions & photos ────────────────────────────────────────────────
  addQuestion(me: BookMember, input: { text?: string; chapter?: string; photoId?: string; title?: string }): BookQuestion {
    this.requireRole(me, ['organizer', 'family']);
    const p = this.project(me.projectId);
    this.requireStage(p, OPEN_FOR_STORIES, '이제는 질문을 더 받을 수 없어요.');
    const text = s(input.text, 200);
    if (text.length < 4) throw bad('질문을 조금 더 자세히 적어 주세요.');
    const qs = this.db.questions.byProject(p.id);
    if (qs.filter(q => q.source !== 'plan' && q.status === 'queued').length >= 40) throw bad('기다리는 질문이 너무 많아요. 먼저 답을 들은 뒤에 더 남겨 주세요.');
    const chapter = chapterByKey(input.chapter ?? '')?.key ?? guessChapter(text);
    let photoId: string | undefined;
    if (input.photoId) { const ph = this.db.photos.get(input.photoId); if (!ph || ph.projectId !== p.id) throw notFound('사진을 찾을 수 없어요.'); photoId = ph.id; }
    const q: BookQuestion = {
      id: `bq_${nanoid(10)}`, projectId: p.id, chapter, text: /[?？]$/.test(text) ? text : `${text}`, source: photoId ? 'photo' : 'family',
      askedBy: me.id, photoId, title: s(input.title, 30) || undefined, status: 'queued', order: 10_000 + qs.length, createdAt: this.iso(),
    };
    this.db.questions.put(q);
    this.event('question_added', p.id, { chapter });
    return q;
  }

  deleteQuestion(me: BookMember, id: string): void {
    this.requireRole(me, ['organizer', 'family']);
    const q = this.db.questions.get(id);
    if (!q || q.projectId !== me.projectId) throw notFound();
    if (q.status !== 'queued' && q.status !== 'skipped') throw bad('이미 여쭤본 질문은 지울 수 없어요.');
    if (q.source === 'plan' ? me.role !== 'organizer' : !(q.askedBy === me.id || me.role === 'organizer')) throw forbidden('내가 남긴 질문만 지울 수 있어요.');
    this.db.questions.delete(id);
  }

  addPhoto(me: BookMember, input: { url?: string; caption?: string; year?: number | string; askAbout?: boolean }): { photo: BookPhoto; question?: BookQuestion } {
    const p = this.project(me.projectId);
    this.requireStage(p, OPEN_FOR_STORIES, '이제는 사진을 더 받을 수 없어요.');
    const url = s(input.url, 200);
    const m = url.match(/^\/book-uploads\/([A-Za-z0-9_-]{16,40}\.(?:jpe?g|png|webp|gif))$/);
    if (!m || !fs.existsSync(path.join(this.uploadsDir, m[1]))) throw bad('사진을 먼저 올려 주세요.');
    if (this.db.photos.byProject(p.id).length >= 200) throw bad('사진은 200장까지 올릴 수 있어요.');
    const year = Number(input.year) || undefined;
    const photo: BookPhoto = { id: `bf_${nanoid(10)}`, projectId: p.id, url, caption: s(input.caption, 120) || undefined, year: year && year > 1900 && year < 2100 ? year : undefined, uploadedBy: me.id, createdAt: this.iso() };
    this.db.photos.put(photo);
    this.event('photo_added', p.id);
    let question: BookQuestion | undefined;
    if (input.askAbout && me.role !== 'senior') {
      const text = photo.caption ? `이 사진 기억나세요? (${photo.caption}) 이때 이야기를 들려주세요.` : '이 사진 기억나세요? 언제, 누구와 찍은 사진인지 들려주세요.';
      question = this.addQuestion(me, { text, chapter: 'moments', photoId: photo.id, title: photo.caption ? `사진 한 장 — ${photo.caption}` : undefined });
    }
    return { photo, question };
  }

  // ── interview sessions ────────────────────────────────────────────────
  giveConsent(me: BookMember, assisted = false): BookView {
    if (me.role !== 'senior' && !assisted) throw forbidden();
    const p = this.project(me.projectId);
    if (!p.seniorConsentAt) {
      p.seniorConsentAt = this.iso();
      this.save(p);
      this.audit(p.id, me.id, 'senior_consent', { assisted: me.role !== 'senior' });
    }
    return this.view(me);
  }

  startSession(me: BookMember, input: { questionId?: string; consent?: boolean } = {}): BookSession {
    const p = this.project(me.projectId);
    this.requireStage(p, ['interviewing'], p.stage === 'onboarding' ? '아직 시작 전이에요. 가족이 준비를 마치면 시작돼요.' : '지금은 인터뷰 기간이 아니에요.');
    if (!p.seniorConsentAt) {
      if (me.role !== 'senior' && input.consent) this.giveConsent(me, true);
      else throw new BookError(428, '시작하기 전에 안내를 읽고 동의해 주세요.');
    }
    const sessions = this.db.sessions.byProject(p.id);
    const open = sessions.find(x => x.status === 'open');
    if (open) {
      const answered = open.turns.some(t => t.role === 'senior');
      if (!input.questionId || input.questionId === open.questionId || answered) return open;
      this.abandon(open);
    }
    const questions = this.db.questions.byProject(p.id);
    let q: BookQuestion | undefined;
    if (input.questionId) {
      q = questions.find(x => x.id === input.questionId);
      if (!q || (q.status !== 'queued' && q.status !== 'skipped')) throw notFound('그 질문은 지금 고를 수 없어요.');
    } else q = nextQuestion(questions, this.db.stories.byProject(p.id));
    if (!q) throw new BookError(409, '준비된 질문을 모두 여쭤봤어요. 가족이 새 질문을 남기면 이어서 할 수 있어요.');
    q.status = 'asked';
    this.db.questions.put(q);
    const asker = q.askedBy ? this.db.members.get(q.askedBy) : undefined;
    const photo = q.photoId ? this.db.photos.get(q.photoId) : undefined;
    const firstEver = !sessions.some(x => x.status === 'done');
    const draft: BookSession = {
      id: `bs_${nanoid(10)}`, projectId: p.id, questionId: q.id, status: 'open', turns: [], followUps: 0, startedAt: this.iso(),
      ...(me.role !== 'senior' ? { assistedBy: me.id } : {}),
    };
    const o = this.ai.opening({ project: p, question: q, session: draft, asker, photo }, firstEver);
    draft.turns.push({ role: 'tachi', text: o.reply, at: this.iso() });
    draft.quickReplies = ['다른 질문 주세요'];
    draft.source = 'heuristic';
    this.db.sessions.put(draft);
    this.event('session_started', p.id, { assisted: me.role !== 'senior', source: q.source });
    return draft;
  }

  private abandon(sess: BookSession): void {
    sess.status = 'abandoned';
    sess.endedAt = this.iso();
    this.db.sessions.put(sess);
    const q = this.db.questions.get(sess.questionId);
    if (q && q.status === 'asked') { q.status = 'queued'; this.db.questions.put(q); }
  }

  private sessionFor(me: BookMember, id: string): BookSession {
    const sess = this.db.sessions.get(id);
    if (!sess || sess.projectId !== me.projectId) throw notFound('이야기 나누던 자리를 찾을 수 없어요.');
    return sess;
  }

  /** Skip the current question (it comes back at the end) and open the next one. */
  async skip(me: BookMember, sessionId: string): Promise<BookSession> {
    return this.locked(`s:${sessionId}`, async () => {
      const sess = this.sessionFor(me, sessionId);
      if (sess.status !== 'open') throw new BookError(409, '이미 끝난 이야기예요.');
      const q = this.db.questions.get(sess.questionId);
      sess.status = 'abandoned'; sess.endedAt = this.iso();
      this.db.sessions.put(sess);
      if (q) { q.status = 'skipped'; q.order += 1_000; this.db.questions.put(q); }
      return this.startSession(me, {});
    });
  }

  async answer(me: BookMember, sessionId: string, input: { text?: string; via?: TurnVia; photoId?: string }): Promise<{ session: BookSession; story?: BookStory; skipped?: boolean }> {
    const text = s(input.text, 2000);
    if (!text) throw bad('대답을 말하거나 적어 주세요.');
    if (/^다른 질문/.test(text)) return { session: await this.skip(me, sessionId), skipped: true };
    return this.locked(`s:${sessionId}`, async () => {
      const sess = this.sessionFor(me, sessionId);
      if (sess.status !== 'open') throw new BookError(409, '이미 끝난 이야기예요.');
      const p = this.project(me.projectId);
      this.requireStage(p, ['interviewing']);
      const q = this.db.questions.get(sess.questionId)!;
      const via: TurnVia = me.role !== 'senior' ? 'assisted' : input.via === 'voice' ? 'voice' : 'text';
      sess.turns.push({ role: 'senior', text, at: this.iso(), via });
      if (input.photoId) {
        const ph = this.db.photos.get(input.photoId);
        if (ph && ph.projectId === p.id) sess.photoIds = [...(sess.photoIds ?? []), ph.id];
      }
      const asker = q.askedBy ? this.db.members.get(q.askedBy) : undefined;
      const r = await this.ai.followUp({ project: p, question: q, session: sess, asker });
      sess.turns.push({ role: 'tachi', text: r.value.reply, at: this.iso() });
      sess.source = r.source;
      if (r.value.done) {
        const story = await this.finalize(p, sess, q);
        return { session: this.db.sessions.get(sess.id)!, story };
      }
      sess.followUps += 1;
      if (r.value.slot) sess.askedSlots = [...(sess.askedSlots ?? []), r.value.slot];
      sess.quickReplies = r.value.quickReplies.length ? r.value.quickReplies : [];
      this.db.sessions.put(sess);
      return { session: sess };
    });
  }

  /** "이야기 마치기": write the story now (or put the question back when nothing was said). */
  async finish(me: BookMember, sessionId: string): Promise<{ session: BookSession; story?: BookStory }> {
    return this.locked(`s:${sessionId}`, async () => {
      const sess = this.sessionFor(me, sessionId);
      if (sess.status !== 'open') return { session: sess, story: sess.storyId ? this.db.stories.get(sess.storyId) : undefined };
      const p = this.project(me.projectId);
      const q = this.db.questions.get(sess.questionId)!;
      const said = sess.turns.filter(t => t.role === 'senior' && !isNonAnswer(t.text));
      if (!said.length) { this.abandon(sess); return { session: this.db.sessions.get(sess.id)! }; }
      sess.turns.push({ role: 'tachi', text: `들려주셔서 고마워요, ${p.senior.callName}. 이 이야기는 책에 잘 담아 둘게요.`, at: this.iso() });
      const story = await this.finalize(p, sess, q);
      return { session: this.db.sessions.get(sess.id)!, story };
    });
  }

  private async finalize(p: BookProject, sess: BookSession, q: BookQuestion): Promise<BookStory> {
    const w = await this.ai.writeStory({ project: p, question: q, session: sess });
    const now = this.iso();
    const photoIds = [...new Set([q.photoId, ...(sess.photoIds ?? [])].filter(Boolean) as string[])];
    const story: BookStory = {
      id: `st_${nanoid(10)}`, projectId: p.id, sessionId: sess.id, questionId: q.id, chapter: q.chapter,
      title: w.value.title, body: w.value.body, pullQuote: w.value.pullQuote, year: w.value.year, place: w.value.place, people: w.value.people,
      photoIds, status: 'draft', hidden: false, source: w.source, model: w.model, needsCheck: w.value.needsCheck || undefined,
      version: 1, hearts: [], comments: [], createdAt: now, updatedAt: now,
    };
    this.db.tx(() => {
      this.db.stories.put(story);
      sess.status = 'done'; sess.endedAt = now; sess.storyId = story.id; sess.quickReplies = [];
      this.db.sessions.put(sess);
      q.status = 'answered'; q.answeredAt = now;
      this.db.questions.put(q);
    });
    this.event('story_created', p.id, { source: w.source, chapter: q.chapter, assisted: !!sess.assistedBy });
    const org = this.organizer(p.id);
    this.outbox.enqueue({ project: p, template: 'new_story', to: recipientOf(org), text: T.newStory(p, story.title), link: this.memberLink(org), dedupeKey: `story:${story.id}` });
    const asker = q.askedBy ? this.db.members.get(q.askedBy) : undefined;
    if (asker && asker.role === 'family') {
      this.outbox.enqueue({ project: p, template: 'question_answered', to: recipientOf(asker), text: T.questionAnswered(p, asker.name, story.title), link: this.memberLink(asker), dedupeKey: `answered:${q.id}` });
    }
    return story;
  }

  // ── stories, letters ──────────────────────────────────────────────────
  private storyFor(me: BookMember, id: string): BookStory {
    const st = this.db.stories.get(id);
    if (!st || st.projectId !== me.projectId) throw notFound('이야기를 찾을 수 없어요.');
    return st;
  }

  editStory(me: BookMember, id: string, patch: { title?: string; body?: string; chapter?: string; hidden?: boolean; photoIds?: string[]; year?: number | null }): BookStory {
    const st = this.storyFor(me, id);
    const p = this.project(me.projectId);
    this.requireStage(p, OPEN_FOR_EDITS, '원고가 확정된 뒤에는 고칠 수 없어요.');
    if (me.role === 'senior') {
      // the senior decides only whether their story goes in the book
      if (patch.hidden === undefined || Object.keys(patch).some(k => k !== 'hidden')) throw forbidden('이야기를 빼거나 다시 넣는 것만 할 수 있어요.');
      st.hidden = !!patch.hidden;
      st.hiddenBy = st.hidden ? 'senior' : undefined;
    } else {
      this.requireRole(me, ['organizer']);
      if (st.hidden && st.hiddenBy === 'senior') throw forbidden('부모님이 빼 두신 이야기는 부모님만 다시 넣을 수 있어요.');
      if (patch.title !== undefined) { const t = s(patch.title, 30); if (!t) throw bad('제목을 적어 주세요.'); st.title = t; }
      if (patch.body !== undefined) { const b = (typeof patch.body === 'string' ? patch.body : '').trim().slice(0, 6000); if (b.length < 10) throw bad('본문이 너무 짧아요.'); st.body = b; st.needsCheck = undefined; }
      if (patch.chapter !== undefined) { const c = chapterByKey(patch.chapter); if (!c) throw bad('장을 골라 주세요.'); st.chapter = c.key; }
      if (patch.year !== undefined) { const y = patch.year === null ? undefined : Number(patch.year); st.year = y && y > 1900 && y < 2100 ? y : undefined; }
      if (patch.photoIds) {
        const own = new Set(this.db.photos.byProject(p.id).map(x => x.id));
        st.photoIds = [...new Set(patch.photoIds.filter(x => own.has(x)))].slice(0, 4);
      }
      if (patch.hidden !== undefined) { st.hidden = !!patch.hidden; st.hiddenBy = st.hidden ? 'organizer' : undefined; }
      st.status = 'edited';
      st.editedBy = me.id;
    }
    st.version += 1;
    st.updatedAt = this.iso();
    this.db.stories.put(st);
    this.audit(p.id, me.id, 'edit_story', { story: st.id, fields: Object.keys(patch) });
    return st;
  }

  commentStory(me: BookMember, id: string, text: string): BookStory {
    this.requireRole(me, ['organizer', 'family']);
    const st = this.storyFor(me, id);
    if (st.hidden && st.hiddenBy === 'senior') throw forbidden();
    const t = s(text, 500);
    if (!t) throw bad('한마디를 적어 주세요.');
    if (st.comments.length >= 100) throw bad('댓글이 너무 많아요.');
    st.comments.push({ id: `cm_${nanoid(8)}`, memberId: me.id, text: t, at: this.iso() });
    this.db.stories.put(st);
    return st;
  }

  heartStory(me: BookMember, id: string): BookStory {
    const st = this.storyFor(me, id);
    if (st.hidden && st.hiddenBy === 'senior' && me.role !== 'senior') throw forbidden();
    st.hearts = st.hearts.includes(me.id) ? st.hearts.filter(x => x !== me.id) : [...st.hearts, me.id];
    this.db.stories.put(st);
    return st;
  }

  writeLetter(me: BookMember, text: string): BookLetter {
    this.requireRole(me, ['organizer', 'family']);
    const p = this.project(me.projectId);
    this.requireStage(p, OPEN_FOR_EDITS, '원고가 확정된 뒤에는 편지를 고칠 수 없어요.');
    const t = (typeof text === 'string' ? text : '').trim().slice(0, 2000);
    const existing = this.db.letters.byProject(p.id).find(l => l.memberId === me.id);
    if (!t) { if (existing) this.db.letters.delete(existing.id); return { id: existing?.id ?? '', projectId: p.id, memberId: me.id, text: '', updatedAt: this.iso() }; }
    const letter: BookLetter = { id: existing?.id ?? `bl_${nanoid(10)}`, projectId: p.id, memberId: me.id, text: t, updatedAt: this.iso() };
    this.db.letters.put(letter);
    if (!existing) this.event('letter_written', p.id);
    return letter;
  }

  // ── manuscript, review, approval ──────────────────────────────────────
  /** Assemble the manuscript and hand it to the family for review. From interviewing this passes through drafting. */
  compose(projectId: string, actor: string): BookProject {
    const p = this.project(projectId);
    this.requireStage(p, ['interviewing', 'drafting', 'review'], '지금은 원고를 만들 수 없어요.');
    const visible = this.db.stories.byProject(p.id).filter(x => !x.hidden);
    if (!visible.length) throw new BookError(409, '책에 넣을 이야기가 아직 없어요.');
    const open = this.db.sessions.byProject(p.id).find(x => x.status === 'open');
    if (open && p.stage === 'interviewing') this.abandon(open);
    if (p.stage === 'interviewing') this.setStage(p, 'drafting', actor);
    p.composedAt = this.iso();
    this.save(p);
    const firstReview = p.stage === 'drafting';
    if (firstReview) this.setStage(p, 'review', actor);
    this.event('composed', p.id, { stories: visible.length });
    if (firstReview) {
      const approveBy = p.schedule ? formatKoDate(p.schedule.approveBy) : '일주일 안에';
      for (const m of this.members(p.id).filter(x => x.role !== 'senior')) {
        this.outbox.enqueue({ project: p, template: 'review_ready', to: recipientOf(m), text: T.reviewReady(p, approveBy), link: this.memberLink(m), dedupeKey: `review:${p.id}:${m.id}:${p.composedAt.slice(0, 10)}` });
      }
    }
    return p;
  }

  composeAsOrganizer(me: BookMember): BookView {
    this.requireRole(me, ['organizer']);
    this.compose(me.projectId, me.id);
    return this.view(me);
  }

  /** Back to interviews from review (more stories wanted). Gives at least one more week. */
  reopen(me: BookMember): BookView {
    this.requireRole(me, ['organizer']);
    const p = this.project(me.projectId);
    this.requireStage(p, ['review', 'drafting'], '지금은 인터뷰를 다시 열 수 없어요.');
    p.approvedAt = undefined;
    if (p.schedule) {
      const end = addDays(this.today(), 7);
      const R = SCHEDULE_RULES;
      if (p.schedule.interviewEnd < end) p.schedule = { ...p.schedule, interviewEnd: end, approveBy: addDays(end, R.reviewDays), deliverBy: addDays(end, R.reviewDays + (p.copies > 0 ? R.productionDays : R.digitalProductionDays)) };
    }
    this.save(p);
    this.setStage(p, 'interviewing', me.id, { note: 'reopened' });
    return this.view(me);
  }

  approve(me: BookMember, confirm: unknown): BookView {
    this.requireRole(me, ['organizer']);
    if (confirm !== true) throw bad('확정 버튼을 다시 눌러 주세요.');
    const p = this.project(me.projectId);
    this.requireStage(p, ['review'], '검토 단계에서만 확정할 수 있어요.');
    if (p.copies > 0 && !p.shipping?.address) throw bad('책을 받을 주소를 먼저 적어 주세요.');
    p.approvedAt = this.iso();
    p.approvedBy = me.id;
    this.save(p);
    this.setStage(p, 'production', me.id);
    this.event('approved', p.id);
    const deliverBy = p.schedule ? formatKoDate(p.schedule.deliverBy) : '';
    this.outbox.enqueue({ project: p, template: 'approved', to: recipientOf(me), text: T.approved(p, deliverBy), dedupeKey: `approved:${p.id}:${p.approvedAt.slice(0, 10)}` });
    this.outbox.enqueue({ project: p, template: 'ops_alert', to: { name: '운영팀' }, text: `원고 확정 ${p.code} · ${p.copies}권 · ${deliverBy}까지 · PDF 내려받아 인쇄 주문하기`, dedupeKey: `ops:approved:${p.id}:${p.approvedAt.slice(0, 10)}` });
    return this.view(me);
  }

  // ── book output ───────────────────────────────────────────────────────
  bookHtml(projectId: string, mode: 'screen' | 'print', opts: { assetBase?: string; draftLabel?: boolean } = {}): string {
    const p = this.project(projectId);
    return renderBookHtml({
      project: p, stories: this.db.stories.byProject(p.id), photos: this.db.photos.byProject(p.id), letters: this.db.letters.byProject(p.id),
      members: this.members(p.id), questions: this.db.questions.byProject(p.id), maxStories: planByKey(p.plan)?.maxStories, mode, ...opts,
    });
  }
  async bookPdf(projectId: string): Promise<Buffer | undefined> {
    return renderPdf(this.bookHtml(projectId, 'print', { assetBase: 'http://book.local' }), this.uploadsDir);
  }

  // ── operator ──────────────────────────────────────────────────────────
  private risks(p: BookProject, progress: BookProgress): string[] {
    const r: string[] = [];
    const today = this.today();
    if (p.stage === 'awaiting_payment' && daysBetween(p.createdAt.slice(0, 10), today) >= 3) r.push('입금 3일 지남');
    if (p.stage === 'onboarding' && daysBetween(p.stageChangedAt.slice(0, 10), today) >= 3) r.push('시작 준비 3일 넘게 멈춤');
    if (p.stage === 'interviewing' && !progress.onTrack) r.push(`진도 늦음 (${progress.done}/${progress.expectedByNow})`);
    if (p.stage === 'interviewing' && !this.seniorMember(p.id)?.joinedAt && daysBetween(p.stageChangedAt.slice(0, 10), today) >= 2) r.push('부모님 링크 미접속');
    if (p.stage === 'review' && p.schedule && today > p.schedule.approveBy) r.push('검토 기한 지남');
    if (p.stage === 'production' && p.schedule && daysBetween(today, p.schedule.deliverBy) <= 5) r.push('배송 기한 임박');
    if (p.schedule?.rush && ['onboarding', 'interviewing', 'drafting', 'review', 'production'].includes(p.stage)) r.push('촉박한 일정');
    return r;
  }

  opsList(stage?: string): OpsProjectRow[] {
    const queued = this.db.outbox.byStatus('queued');
    return this.db.projects.all().filter(p => !stage || p.stage === stage).map(p => {
      const progress = this.progress(p);
      const org = this.members(p.id).find(m => m.role === 'organizer');
      const sess = this.db.sessions.byProject(p.id);
      const last = [...sess.map(x => x.endedAt ?? x.startedAt), p.updatedAt].sort().at(-1);
      return {
        id: p.id, code: p.code, stage: p.stage, stageChangedAt: p.stageChangedAt, title: p.title, seniorName: p.senior.name,
        organizerName: org?.name ?? '', organizerPhone: org?.phone, plan: p.plan, totalKrw: p.quote.totalKrw, paymentStatus: p.payment.status,
        occasionDate: p.occasionDate, stories: progress.done, target: progress.target, onTrack: progress.onTrack, lastActivityAt: last,
        daysInStage: daysBetween(p.stageChangedAt.slice(0, 10), this.today()), queuedMessages: queued.filter(o => o.projectId === p.id).length,
        risks: this.risks(p, progress),
      };
    });
  }

  opsDetail(id: string): OpsProjectDetail {
    const p = this.project(id);
    const members = this.members(p.id);
    const links: Record<string, string> = {};
    for (const m of members) { const l = this.memberLink(m); if (l) links[m.id] = l; }
    const progress = this.progress(p);
    return {
      project: p, members, links,
      questions: this.db.questions.byProject(p.id).sort((a, b) => a.order - b.order),
      // senior-hidden text stays private even from the operator; the printer never needs it
      stories: this.db.stories.byProject(p.id).map(x => (x.hidden && x.hiddenBy === 'senior' ? { ...x, body: '', pullQuote: undefined, title: '(부모님이 빼 두신 이야기)' } : x)),
      sessions: this.db.sessions.byProject(p.id).map(x => ({ id: x.id, questionId: x.questionId, status: x.status, startedAt: x.startedAt, endedAt: x.endedAt, followUps: x.followUps, assistedBy: x.assistedBy, storyId: x.storyId })),
      photos: this.db.photos.byProject(p.id), letters: this.db.letters.byProject(p.id),
      outbox: this.db.outbox.byProject(p.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      audit: this.db.audit.byProject(p.id), progress, risks: this.risks(p, progress), pdfAvailable: playwrightAvailable(),
    };
  }

  opsTransition(id: string, to: BookStage, note?: string, force = false): BookProject {
    const p = this.project(id);
    if (to === 'review' && !p.composedAt) return this.compose(id, 'ops');
    if (to === 'onboarding' && p.stage === 'awaiting_payment') return this.markPaid(id, 'ops');
    return this.setStage(p, to, 'ops', { force, note: s(note, 200) || undefined });
  }

  opsShip(id: string, input: { carrier?: string; number?: string }): BookProject {
    const p = this.project(id);
    const carrier = s(input.carrier, 20) || 'CJ대한통운', number = s(input.number, 40);
    if (!number) throw bad('송장 번호를 적어 주세요.');
    p.tracking = { carrier, number, shippedAt: this.iso() };
    this.save(p);
    this.setStage(p, 'shipped', 'ops');
    const org = this.organizer(p.id);
    this.outbox.enqueue({ project: p, template: 'shipped', to: recipientOf(org), text: T.shipped(p), link: this.memberLink(org), dedupeKey: `shipped:${p.id}` });
    return p;
  }

  opsNote(id: string, text: string): void {
    this.project(id);
    const t = s(text, 1000);
    if (!t) throw bad('메모를 적어 주세요.');
    this.audit(id, 'ops', 'note', { text: t });
  }

  /** Data deletion request: everything the project owns, including uploaded photos. `confirm` must equal the project code. */
  opsDelete(id: string, confirm: string): void {
    const p = this.project(id);
    if (confirm !== p.code) throw bad('확인 코드가 맞지 않아요.');
    for (const ph of this.db.photos.byProject(p.id)) {
      try { fs.unlinkSync(path.join(this.uploadsDir, path.basename(ph.url))); } catch { /* already gone */ }
    }
    this.db.purgeProject(p.id);
  }

  metrics() {
    const m = computeMetrics(this.db, this.now());
    m.atRisk = this.opsList().filter(r => r.risks.length && !['completed', 'cancelled'].includes(r.stage)).length;
    return m;
  }

  // ── scheduler ─────────────────────────────────────────────────────────
  /**
   * One pass over every live project. Idempotent (dedupe keys), so it can run every minute and after a restart.
   * Returns what it did, for the ops console and tests.
   */
  async tick(): Promise<{ reminders: number; nudges: number; composed: number; completed: number; sent: number }> {
    const now = this.now();
    const k = kstParts(now);
    const out = { reminders: 0, nudges: 0, composed: 0, completed: 0, sent: 0 };
    for (const p of this.db.projects.inStages(['awaiting_payment', 'interviewing', 'review', 'shipped', 'production'])) {
      try {
        const org = this.organizer(p.id);
        if (p.stage === 'awaiting_payment' && p.payment.method === 'bank' && daysBetween(p.createdAt.slice(0, 10), k.ymd) >= 2) {
          if (this.outbox.enqueue({ project: p, template: 'order_received', to: recipientOf(org), text: T.paymentWaiting(p), dedupeKey: `paywait:${p.id}` })) out.nudges++;
        }
        if (p.stage === 'interviewing' && p.schedule) {
          const stories = this.db.stories.byProject(p.id);
          const visible = stories.filter(x => !x.hidden).length;
          const max = planByKey(p.plan)?.maxStories ?? 24;
          if (k.ymd > p.schedule.interviewEnd || visible >= max) {
            if (visible > 0) { this.compose(p.id, 'system'); out.composed++; }
            else if (this.outbox.enqueue({ project: p, template: 'ops_alert', to: { name: '운영팀' }, text: `${p.code} 인터뷰 기간이 끝났는데 이야기가 없어요. 가족에게 연락해 주세요.`, dedupeKey: `ops:empty:${p.id}:${k.ymd}` })) out.nudges++;
            continue;
          }
          const sessions = this.db.sessions.byProject(p.id);
          const sm = this.seniorMember(p.id);
          const startedToday = sessions.some(x => kstDate(new Date(x.startedAt)) === k.ymd);
          if (sessionDue(p.cadence, now) && !startedToday) {
            const next = nextQuestion(this.db.questions.byProject(p.id), stories);
            if (next && this.outbox.enqueue({ project: p, template: 'session_reminder', to: seniorRecipient(p, sm, org), text: T.sessionReminder(p, next.text), link: sm ? this.memberLink(sm) : undefined, dedupeKey: `remind:${p.id}:${k.ymd}` })) out.reminders++;
          }
          const lastDone = sessions.filter(x => x.status === 'done').map(x => x.endedAt ?? x.startedAt).sort().at(-1);
          const since = lastDone ? kstDate(new Date(lastDone)) : p.schedule.interviewStart;
          const ws = weekStart(now);
          if (daysBetween(since, k.ymd) >= 7) {
            if (this.outbox.enqueue({ project: p, template: 'session_nudge', to: recipientOf(org), text: T.sessionNudge(p), link: this.memberLink(org), dedupeKey: `nudge:${p.id}:${ws}` })) out.nudges++;
          }
          const prog = this.progress(p);
          if (!prog.onTrack && prog.expectedByNow >= 3) {
            if (this.outbox.enqueue({ project: p, template: 'deadline_risk', to: recipientOf(org), text: T.deadlineRisk(p, prog.done, prog.target, formatKoDate(p.schedule.interviewEnd)), link: this.memberLink(org), dedupeKey: `risk:${p.id}:${ws}` })) out.nudges++;
          }
          if (k.day === 0 && k.hour >= 19) {
            const weekTitles = stories.filter(x => !x.hidden && kstDate(new Date(x.createdAt)) >= ws).map(x => x.title);
            if (weekTitles.length) {
              for (const m of this.members(p.id).filter(x => x.role !== 'senior')) {
                this.outbox.enqueue({ project: p, template: 'family_digest', to: recipientOf(m), text: T.familyDigest(p, weekTitles, prog.done, prog.target), link: this.memberLink(m), dedupeKey: `digest:${p.id}:${m.id}:${k.ymd}` });
              }
            }
          }
        }
        if (p.stage === 'review' && p.schedule) {
          const over = daysBetween(p.schedule.approveBy, k.ymd);
          if (over === 1 || over === 4) {
            if (this.outbox.enqueue({ project: p, template: 'review_nudge', to: recipientOf(org), text: T.reviewNudge(p, formatKoDate(p.schedule.deliverBy)), link: this.memberLink(org), dedupeKey: `reviewnudge:${p.id}:${over}` })) out.nudges++;
          }
        }
        if (p.stage === 'production' && p.copies === 0 && p.approvedAt && daysBetween(p.approvedAt.slice(0, 10), k.ymd) >= 3) {
          if (this.outbox.enqueue({ project: p, template: 'ops_alert', to: { name: '운영팀' }, text: `${p.code} 디지털 추억책 PDF 전달 후 '완료'로 바꿔 주세요.`, dedupeKey: `ops:digital:${p.id}` })) out.nudges++;
        }
        if (p.stage === 'shipped' && p.tracking) {
          const arrived = daysBetween(p.tracking.shippedAt.slice(0, 10), k.ymd) >= 4;
          const afterOccasion = p.occasionDate ? k.ymd >= addDays(p.occasionDate, 2) : true;
          if (arrived && afterOccasion) {
            this.setStage(p, 'completed', 'system');
            this.outbox.enqueue({ project: p, template: 'completed_referral', to: recipientOf(org), text: T.completedReferral(p, org.name), link: this.memberLink(org), dedupeKey: `referral:${p.id}` });
            out.completed++;
          }
        }
      } catch (e) {
        console.warn(`[book] tick failed for ${p.code}:`, e instanceof Error ? e.message : e);
      }
    }
    out.sent = await this.outbox.flush(id => this.db.projects.get(id)?.code);
    return out;
  }
}
