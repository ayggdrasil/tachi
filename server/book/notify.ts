// Outbox: every customer message is a row first (idempotent by dedupeKey), then a channel delivers it.
//  manual  — default for bootstrapping: the operator copies each message into KakaoTalk/SMS from the ops console and marks it sent
//  webhook — POST JSON to TACHI_BOOK_WEBHOOK_URL (Make/Zapier/n8n → 알림톡/SMS/email), marked sent on 2xx
//  log     — print to the server log and mark sent (development)
import { nanoid } from 'nanoid';
import type { BookMember, BookProject, NotifyTemplate, OutboxChannel, OutboxItem } from '../../shared/book';
import type { BookDb } from './db';
import { hasBatchim } from './ko';

export interface Recipient { memberId?: string; name: string; phone?: string; email?: string; via?: string }

export function channelFromEnv(): OutboxChannel {
  const c = process.env.TACHI_BOOK_NOTIFY;
  return c === 'webhook' || c === 'log' ? c : 'manual';
}

export function recipientOf(m: BookMember): Recipient {
  return { memberId: m.id, name: m.name, phone: m.phone, email: m.email };
}

/** The senior is reached directly when they have a phone of their own, otherwise through the organizer ("부모님께 전해 주세요"). */
export function seniorRecipient(project: BookProject, senior: BookMember | undefined, organizer: BookMember): Recipient {
  if (project.senior.hasPhone && project.senior.phone) return { memberId: senior?.id, name: project.senior.name, phone: project.senior.phone };
  return { ...recipientOf(organizer), via: `${project.senior.callName}께 전달` };
}

export interface EnqueueInput {
  project: BookProject;
  template: NotifyTemplate;
  to: Recipient;
  text: string;
  link?: string;
  dedupeKey: string;
  dueAt?: string;
}

export class Outbox {
  constructor(private db: BookDb, private channel: OutboxChannel, private now: () => Date, private webhookUrl = process.env.TACHI_BOOK_WEBHOOK_URL) {}

  /** Returns the new item, or undefined when this dedupeKey was already queued (scheduler re-runs are safe). */
  enqueue(i: EnqueueInput): OutboxItem | undefined {
    if (this.db.outbox.hasKey(i.dedupeKey)) return undefined;
    const at = this.now().toISOString();
    const item: OutboxItem = {
      id: `ob_${nanoid(10)}`, projectId: i.project.id, template: i.template, channel: this.channel, to: i.to,
      text: i.text, link: i.link, status: 'queued', dueAt: i.dueAt ?? at, dedupeKey: i.dedupeKey, createdAt: at,
    };
    this.db.outbox.put(item);
    return item;
  }

  mark(id: string, status: 'sent' | 'skipped' | 'queued'): OutboxItem | undefined {
    const it = this.db.outbox.get(id);
    if (!it) return undefined;
    const next: OutboxItem = { ...it, status, sentAt: status === 'sent' ? this.now().toISOString() : undefined, error: status === 'queued' ? undefined : it.error };
    this.db.outbox.put(next);
    return next;
  }

  /** Deliver due items on automatic channels. Manual items wait for the operator. */
  async flush(projectCode: (projectId: string) => string | undefined): Promise<number> {
    const now = this.now().toISOString();
    let sent = 0;
    for (const it of this.db.outbox.byStatus('queued')) {
      if (it.dueAt > now || it.channel === 'manual') continue;
      if (it.channel === 'log') {
        console.log(`[book:notify] ${it.template} → ${it.to.name}${it.to.via ? ` (${it.to.via})` : ''}: ${it.text}${it.link ? ` ${it.link}` : ''}`);
        this.db.outbox.put({ ...it, status: 'sent', sentAt: now });
        sent++;
        continue;
      }
      if (!this.webhookUrl) { this.db.outbox.put({ ...it, status: 'failed', error: 'TACHI_BOOK_WEBHOOK_URL is not set' }); continue; }
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        const res = await fetch(this.webhookUrl, {
          method: 'POST', signal: ctrl.signal, headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: it.id, template: it.template, project: projectCode(it.projectId), to: it.to, text: it.text, link: it.link }),
        }).finally(() => clearTimeout(timer));
        if (!res.ok) throw new Error(`webhook ${res.status}`);
        this.db.outbox.put({ ...it, status: 'sent', sentAt: now });
        sent++;
      } catch (e) {
        this.db.outbox.put({ ...it, status: 'failed', error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      }
    }
    return sent;
  }
}

// ── message copy (Korean, short enough for a KakaoTalk bubble / LMS) ───────
export const given = (full: string): string => { const n = full.trim(); return n.length === 3 ? n.slice(1) : n; };
const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;

export const T = {
  orderReceived: (p: BookProject, organizer: string, bank?: { bankName: string; account: string; holder: string }, depositor?: string) =>
    `[타치 추억책] ${organizer}님, 주문이 접수됐어요 (${p.code}).\n` +
    (bank ? `입금 ${won(p.quote.totalKrw)} · ${bank.bankName} ${bank.account} (${bank.holder}) · 입금자명 ${depositor}\n` : `결제 금액 ${won(p.quote.totalKrw)} · 입금 계좌는 곧 따로 알려 드릴게요.\n`) +
    '입금이 확인되면 바로 시작 안내를 드릴게요.',
  paymentWaiting: (p: BookProject) => `[타치 추억책] ${p.code} 주문의 입금을 아직 기다리고 있어요. 궁금한 점이 있으면 이 메시지에 답장 주세요.`,
  paymentConfirmed: (p: BookProject, organizer: string) =>
    `[타치 추억책] ${organizer}님, 결제가 확인됐어요. 이제 추억책 방에서 세 가지만 정해 주세요: ① 부모님 정보 ② 인터뷰 요일 ③ 부모님께 링크 전하기.`,
  seniorInvite: (p: BookProject, organizer: string) =>
    `${p.senior.callName}, ${given(organizer)}${hasBatchim(given(organizer)) ? '이에요' : '예요'}. ${p.senior.callName} 이야기를 책으로 남기고 싶어서 타치를 불렀어요. ` +
    '아래 링크를 누르면 타치가 질문을 하나씩 드려요. 글씨가 크고, 말로 대답하셔도 돼요.',
  sessionReminder: (p: BookProject, question: string) =>
    `${p.senior.callName}, 오늘은 타치와 이야기 나누는 날이에요.\n오늘의 질문: “${question}”\n편하실 때 눌러 주세요.`,
  sessionNudge: (p: BookProject) =>
    `[타치 추억책] ${p.senior.callName}께서 지난 일주일 동안 이야기를 못 하셨어요. 통화하거나 찾아뵐 때 '함께 인터뷰'로 같이 해 보시겠어요? 질문은 타치가 띄워 드려요.`,
  newStory: (p: BookProject, title: string) =>
    `[타치 추억책] ${p.senior.callName}의 새 이야기가 도착했어요: 「${title}」. 읽고 하트나 한마디를 남겨 주세요.`,
  questionAnswered: (p: BookProject, asker: string, title: string) =>
    `[타치 추억책] ${given(asker)}님이 남긴 질문에 ${p.senior.callName}께서 답하셨어요: 「${title}」`,
  familyDigest: (p: BookProject, titles: string[], done: number, target: number) =>
    `[타치 추억책] 이번 주 ${p.senior.callName}의 이야기 ${titles.length}편: ${titles.slice(0, 3).map(t => `「${t}」`).join(', ')}${titles.length > 3 ? ' 외' : ''}.\n` +
    `지금까지 ${done}/${target}편. 궁금한 걸 질문으로 남겨 주시면 다음 인터뷰에서 여쭤볼게요.`,
  deadlineRisk: (p: BookProject, done: number, target: number, end: string) =>
    `[타치 추억책] ${end}까지 이야기 ${target}편이 목표인데 지금 ${done}편이에요. 이번 주에 '함께 인터뷰'를 한 번 해 보시면 금방 따라잡을 수 있어요.`,
  reviewReady: (p: BookProject, approveBy: string) =>
    `[타치 추억책] ${p.senior.callName}의 추억책 원고가 나왔어요! ${approveBy}까지 읽어 보시고, 고칠 곳은 고친 뒤 '확정'을 눌러 주세요.`,
  reviewNudge: (p: BookProject, deliverBy: string) =>
    `[타치 추억책] 원고 확정을 기다리고 있어요. ${deliverBy}에 책을 받으시려면 오늘이나 내일 확정해 주세요.`,
  approved: (p: BookProject, deliverBy: string) =>
    p.copies > 0 ? `[타치 추억책] 원고를 확정해 주셔서 고마워요. 이제 인쇄에 들어가요. ${deliverBy}까지 받아 보실 수 있게 할게요.`
      : '[타치 추억책] 원고를 확정해 주셔서 고마워요. PDF와 웹북을 정리해서 곧 보내 드릴게요.',
  shipped: (p: BookProject) => `[타치 추억책] 추억책이 출발했어요! ${p.tracking?.carrier ?? ''} ${p.tracking?.number ?? ''}`.trim(),
  completedReferral: (p: BookProject, organizer: string) =>
    `[타치 추억책] 추억책은 잘 받으셨나요? 주변에 칠순·팔순을 앞둔 부모님이 계시면 코드 ${p.referralCode}를 알려 주세요. ` +
    `그 코드로 주문하면 3만 원 할인, ${given(organizer)}님께도 3만 원을 돌려 드려요.`,
};
