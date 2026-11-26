// Bootstrapping dashboard numbers, straight from the event log and projects (no external analytics needed).
import { STAGES, kstDate, type BookStage, type FunnelEvent, type OpsMetrics } from '../../shared/book';
import type { BookDb } from './db';
import { weekStart } from './schedule';

const FUNNEL: { key: FunnelEvent; label: string; unique: 'anon' | 'project' }[] = [
  { key: 'landing_view', label: '랜딩 방문', unique: 'anon' },
  { key: 'order_started', label: '주문서 열기', unique: 'anon' },
  { key: 'order_created', label: '주문 접수', unique: 'project' },
  { key: 'paid', label: '결제 완료', unique: 'project' },
  { key: 'onboarding_done', label: '인터뷰 시작', unique: 'project' },
  { key: 'senior_joined', label: '부모님 첫 접속', unique: 'project' },
  { key: 'story_created', label: '첫 이야기', unique: 'project' },
  { key: 'composed', label: '원고 완성', unique: 'project' },
  { key: 'approved', label: '가족 확정', unique: 'project' },
  { key: 'completed', label: '책 전달 완료', unique: 'project' },
];

export function computeMetrics(db: BookDb, now: Date): OpsMetrics {
  const events = db.events.all();
  const projects = db.projects.all();
  const funnel = FUNNEL.map(f => {
    const hits = events.filter(e => e.type === f.key);
    const ids = new Set(hits.map(e => (f.unique === 'anon' ? e.anonId ?? `e${e.id}` : e.projectId ?? `e${e.id}`)));
    return { key: f.key, label: f.label, count: ids.size };
  });
  const paid = projects.filter(p => p.payment.status === 'paid');
  const revenueKrw = paid.reduce((a, p) => a + p.quote.totalKrw, 0);
  const byStage = Object.fromEntries(STAGES.map(s => [s.key, 0])) as Record<BookStage, number>;
  for (const p of projects) byStage[p.stage]++;
  const storyCounts = paid.map(p => db.stories.byProject(p.id).filter(s => !s.hidden).length);
  const closedAfterPay = paid.filter(p => p.stage === 'completed' || p.stage === 'cancelled');
  const completed = closedAfterPay.filter(p => p.stage === 'completed').length;
  const referred = paid.filter(p => p.referredBy).length;

  // last 8 ISO weeks (KST, Monday start)
  const weeks: string[] = [];
  let w = weekStart(now);
  for (let i = 0; i < 8; i++) { weeks.unshift(w); const d = new Date(`${w}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 7); w = d.toISOString().slice(0, 10); }
  const weekOf = (iso: string) => { const day = kstDate(new Date(iso)); return [...weeks].reverse().find(x => day >= x); };
  const weekly = weeks.map(week => ({
    week,
    orders: events.filter(e => e.type === 'order_created' && weekOf(e.at) === week).length,
    paid: events.filter(e => e.type === 'paid' && weekOf(e.at) === week).length,
    stories: events.filter(e => e.type === 'story_created' && weekOf(e.at) === week).length,
  }));

  return {
    funnel, revenueKrw, paidOrders: paid.length, avgOrderKrw: paid.length ? Math.round(revenueKrw / paid.length) : 0, byStage,
    avgStoriesPerProject: storyCounts.length ? Math.round((storyCounts.reduce((a, b) => a + b, 0) / storyCounts.length) * 10) / 10 : 0,
    completionRate: closedAfterPay.length ? completed / closedAfterPay.length : 0,
    referralShare: paid.length ? referred / paid.length : 0,
    queuedMessages: db.outbox.byStatus('queued').length + db.outbox.byStatus('failed').length,
    atRisk: 0,
    weekly,
  };
}
