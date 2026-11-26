// /m/stage — the three conversation types live, side by side, each a real messenger window for a different person:
// 노인:타치 (mom ↔ Tachi) · 그룹:타치 (family group with Tachi) · 그룹원:타치 (a member's private Tachi chat).
import { useEffect } from 'react';
import { FAMILY_ROOM_ID, SENIOR_ROOM_ID } from '../../../../shared/constants';
import { useLocale } from '../../lib/i18n';
import './messenger.css';

const COPY = {
  ko: { title: '타치 메신저 · 멀티 창', sub: '세 사람이 각자의 창에서 동시에 대화해요. 아무 창에나 직접 입력해 보세요.',
    a: ['노인 : 타치', '어머니(김순자)와 타치의 1:1'], b: ['그룹 : 타치', '가족 단체방 (지은의 화면) · 타치 메시지에 답장하면 타치가 대답'], c: ['그룹원 : 타치', '민준이 타치와 따로 나누는 대화 · "가족방 요약해 줘", "/전달 …"'] },
  en: { title: 'Tachi Messenger · multi-window', sub: 'Three people, three windows, all live at once. Type in any of them.',
    a: ['Senior : Tachi', 'Mom (Soonja) and Tachi, 1:1'], b: ['Group : Tachi', 'The family group (Jieun\'s view) · reply to Tachi and it answers'], c: ['Member : Tachi', 'Minjun\'s private chat with Tachi · "catch me up", "/relay …"'] },
};

export default function MultiStage() {
  const c = COPY[useLocale()];
  useEffect(() => { document.title = c.title; }, [c.title]);
  const frames: [string[], string][] = [
    [c.a, `/m?as=mom&solo=${SENIOR_ROOM_ID}`],
    [c.b, `/m?as=jieun&solo=${FAMILY_ROOM_ID}`],
    [c.c, '/m?as=minjun&solo=personal'],
  ];
  return (
    <div className="tm-stage">
      <header><h1>{c.title}</h1><p>{c.sub}</p></header>
      <div className="tm-stage-grid">
        {frames.map(([label, src]) => (
          <figure key={src}>
            <figcaption><b>{label[0]}</b><span>{label[1]}</span></figcaption>
            <iframe title={label[0]} src={src} />
          </figure>
        ))}
      </div>
    </div>
  );
}
