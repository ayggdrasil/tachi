// Pure scheduling logic: backward planning from the occasion, cadence, progress, and which question comes next.
import {
  CHAPTERS, KST_OFFSET_MIN, addDays, daysBetween, kstDate, planByKey,
  type BookProgress, type BookProject, type BookQuestion, type BookSchedule, type BookSession, type BookStory, type Cadence, type ChapterKey,
} from '../../shared/book';

export const MAX_FOLLOW_UPS = 3;
export { computeSchedule, interviewWeeks, SCHEDULE_RULES } from '../../shared/book';

export function defaultCadence(sessionsPerWeek: number): Cadence {
  const days = sessionsPerWeek >= 4 ? [1, 2, 4, 6] : sessionsPerWeek === 3 ? [1, 3, 5] : [2, 5];
  return { days, hour: 10 };
}

/** KST wall-clock parts of an instant */
export function kstParts(d: Date): { ymd: string; day: number; hour: number; minute: number } {
  const k = new Date(d.getTime() + KST_OFFSET_MIN * 60000);
  return { ymd: k.toISOString().slice(0, 10), day: k.getUTCDay(), hour: k.getUTCHours(), minute: k.getUTCMinutes() };
}

/** UTC ISO instant of a KST date + hour */
export function kstInstant(ymd: string, hour: number, minute = 0): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + ((hour * 60 + minute) - KST_OFFSET_MIN) * 60000).toISOString();
}

/** Is `now` a cadence day at or after the session hour (KST)? */
export function sessionDue(cadence: Cadence, now: Date): boolean {
  const p = kstParts(now);
  return cadence.days.includes(p.day) && p.hour >= cadence.hour;
}

/** Monday (KST) of the week containing `now`, as YYYY-MM-DD */
export function weekStart(now: Date): string {
  const p = kstParts(now);
  return addDays(p.ymd, -((p.day + 6) % 7));
}

export function expectedByNow(schedule: BookSchedule | undefined, target: number, now: Date): number {
  if (!schedule) return 0;
  const today = kstDate(now);
  const window = Math.max(1, daysBetween(schedule.interviewStart, schedule.interviewEnd));
  const elapsed = Math.max(0, Math.min(window, daysBetween(schedule.interviewStart, today)));
  return Math.floor((target * elapsed) / window);
}

export function progressOf(project: BookProject, stories: BookStory[], sessions: BookSession[], now: Date): BookProgress {
  const target = planByKey(project.plan)?.targetStories ?? 16;
  const visible = stories.filter(s => !s.hidden);
  const byChapter = Object.fromEntries(CHAPTERS.map(c => [c.key, 0])) as Record<ChapterKey, number>;
  for (const s of visible) byChapter[s.chapter] = (byChapter[s.chapter] ?? 0) + 1;
  const expected = project.stage === 'interviewing' ? expectedByNow(project.schedule, target, now) : 0;
  const ws = weekStart(now);
  const sessionsThisWeek = sessions.filter(s => s.status === 'done' && kstDate(new Date(s.startedAt)) >= ws).length;
  return {
    target,
    done: visible.length,
    hidden: stories.length - visible.length,
    byChapter,
    expectedByNow: expected,
    onTrack: visible.length >= Math.floor(expected * 0.7),
    daysLeft: project.schedule ? daysBetween(kstDate(now), project.schedule.interviewEnd) : undefined,
    sessionsThisWeek,
  };
}

/**
 * The next question to ask. Family-written and photo questions first (the family sees their question answered — the
 * strongest engagement loop), then the plan question from the chapter with the fewest stories so the book stays balanced.
 * Skipped questions come back only when nothing else is queued.
 */
export function nextQuestion(questions: BookQuestion[], stories: BookStory[]): BookQuestion | undefined {
  const queued = questions.filter(q => q.status === 'queued');
  const family = queued.filter(q => q.source !== 'plan').sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.order - b.order);
  if (family.length) return family[0];
  const counts = new Map<ChapterKey, number>();
  for (const s of stories) if (!s.hidden) counts.set(s.chapter, (counts.get(s.chapter) ?? 0) + 1);
  const chapters = CHAPTERS.map((c, i) => ({ key: c.key, i, n: counts.get(c.key) ?? 0 }))
    .filter(c => queued.some(q => q.chapter === c.key))
    .sort((a, b) => a.n - b.n || a.i - b.i);
  if (chapters.length) {
    return queued.filter(q => q.chapter === chapters[0].key).sort((a, b) => a.order - b.order)[0];
  }
  return questions.filter(q => q.status === 'skipped').sort((a, b) => a.order - b.order)[0];
}
