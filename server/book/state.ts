// Project stage machine: allowed transitions (shared/book.ts) + business guards.
import { STAGE_TRANSITIONS, stageLabel, type BookProject, type BookStage, type BookStory } from '../../shared/book';

export interface GuardInput { project: BookProject; stories: BookStory[] }

/** Why a transition is not allowed right now (undefined = allowed). `force` (operator) skips soft guards only. */
export function transitionBlocker(from: BookStage, to: BookStage, g: GuardInput, force = false): string | undefined {
  if (!STAGE_TRANSITIONS[from]?.includes(to)) return `'${stageLabel(from)}'에서 '${stageLabel(to)}'(으)로 바로 갈 수 없어요.`;
  const p = g.project;
  const visible = g.stories.filter(s => !s.hidden).length;
  switch (to) {
    case 'onboarding':
      if (p.payment.status !== 'paid') return '결제가 확인되지 않았어요.';
      return undefined;
    case 'interviewing':
      if (from === 'onboarding') {
        if (!p.senior.name.trim() || !p.senior.callName.trim()) return '부모님 성함과 호칭을 먼저 정해 주세요.';
        if (!p.cadence.days.length) return '인터뷰 요일을 하나 이상 골라 주세요.';
      }
      return undefined;
    case 'drafting':
      if (!force && visible < 1) return '책에 넣을 이야기가 아직 없어요.';
      return undefined;
    case 'review':
      if (!p.composedAt) return '원고가 아직 정리되지 않았어요.';
      return undefined;
    case 'production':
      if (!p.approvedAt) return '가족 확정(승인)이 아직이에요.';
      if (p.copies > 0 && !p.shipping?.address) return '배송지가 없어요.';
      return undefined;
    case 'shipped':
      if (p.copies === 0) return '인쇄본이 없는 주문이에요.';
      if (!p.tracking?.number) return '송장 번호가 없어요.';
      return undefined;
    case 'completed':
      if (from === 'production' && p.copies > 0) return '인쇄본은 배송 후에 완료할 수 있어요.';
      return undefined;
    default:
      return undefined;
  }
}

/** Stages in which the family can still add questions / photos / letters and the senior can tell stories. */
export const OPEN_FOR_STORIES: BookStage[] = ['onboarding', 'interviewing', 'drafting', 'review'];
/** Stages in which the manuscript can still be edited. */
export const OPEN_FOR_EDITS: BookStage[] = ['onboarding', 'interviewing', 'drafting', 'review'];
