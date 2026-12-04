// Composer: Enter sends (Shift+Enter newline, IME-safe), drafts per chat, reply / edit bars, ↑ edits my last message,
// photo button, dictation (ko-KR / en-US), typing signal. Mic when empty, send when there is text.
// Only what is needed: the field, a photo button inside it, and one round send / mic button beside it.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { Keyboard, Mic, Paperclip, Pencil, Reply, Send, Square, X } from 'lucide-react';
import type { Message, Room } from '../../../../shared/types';
import { getState, tachi, type LocalMessage } from '../../lib/store';
import { useLocale } from '../../lib/i18n';
import { useM } from './strings';
import { isTachiChat, loadPref, savePref } from './util';

export interface ComposerHandle { focus: () => void; reply: (m: Message) => void; edit: (m: Message) => void }
type SR = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };

/** Tachi's suggested answers to its latest question (a bot reply keyboard). */
export interface ReplyKeyboard { id: string; options: string[] }

export const ChatComposer = forwardRef<ComposerHandle, { room: Room; persona: string; replyName: (m: Message) => string; onSent?: () => void; onToast: (t: string) => void; keyboard?: ReplyKeyboard }>(
  function ChatComposer({ room, persona, replyName, onSent, onToast, keyboard }, ref) {
    const t = useM();
    const locale = useLocale();
    const draftKey = `tachi.m.draft.${persona}.${room.id}`;
    const [text, setText] = useState(() => loadPref<string>(draftKey, ''));
    const [replyTo, setReplyTo] = useState<Message | null>(null);
    const [editing, setEditing] = useState<Message | null>(null);
    const [listening, setListening] = useState(false);
    const ta = useRef<HTMLTextAreaElement>(null);
    const file = useRef<HTMLInputElement>(null);
    const lastTyping = useRef(0);
    const rec = useRef<SR | null>(null);
    const base = useRef('');
    const [kbHiddenFor, setKbHiddenFor] = useState<string | null>(null);
    const kbOpen = !!keyboard && keyboard.options.length > 0 && kbHiddenFor !== keyboard.id && !editing;

    useImperativeHandle(ref, () => ({
      focus: () => ta.current?.focus(),
      reply: m => { setEditing(null); setReplyTo(m); ta.current?.focus(); },
      edit: m => { setReplyTo(null); setEditing(m); setText(m.text); requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }); },
    }), []);

    useEffect(() => { if (!editing) savePref(draftKey, text); }, [text, draftKey, editing]);
    useLayoutEffect(() => {
      const el = ta.current; if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${Math.min(200, el.scrollHeight)}px`;
    }, [text]);
    useEffect(() => () => rec.current?.stop(), []);

    const stopMic = () => { try { rec.current?.stop(); } catch { /* noop */ } };
    const submit = useCallback(() => {
      const v = text.trim();
      if (!v) return;
      stopMic();
      if (editing) {
        const id = editing.id;
        setEditing(null); setText(loadPref<string>(draftKey, ''));
        void tachi.editMessage(id, v).then(r => { if (!r.ok) onToast(r.error ?? t('failed')); });
        return;
      }
      tachi.sendMessage(room.id, v, { replyTo: replyTo ?? undefined });
      setText(''); setReplyTo(null);
      savePref(draftKey, '');
      onSent?.();
    }, [text, editing, replyTo, room.id, draftKey, onSent, onToast, t]);

    const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); return; }
      if (e.key === 'Escape') { if (replyTo || editing) { e.preventDefault(); setReplyTo(null); if (editing) { setEditing(null); setText(''); } } return; }
      if (e.key === 'ArrowUp' && !text) {
        const me = getState().meId;
        const mine = [...(getState().messages[room.id] ?? [])].reverse().find(m => m.senderId === me && m.kind === 'text' && !m.deleted && !(m as LocalMessage)._pending && !(m as LocalMessage)._failed);
        if (mine) { e.preventDefault(); setEditing(mine); setText(mine.text); }
      }
    };
    const onChange = (v: string) => {
      setText(v);
      const now = Date.now();
      if (v && !editing && now - lastTyping.current > 2500) { lastTyping.current = now; tachi.typing(room.id); }
    };
    const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0]; e.target.value = '';
      if (!f) return;
      if (f.size > 15 * 1024 * 1024) { onToast(t('failed')); return; }
      await tachi.sendPhotoMessage(room.id, f);
      onSent?.();
    };
    const SRctor = (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition;
    const toggleMic = () => {
      if (listening) { stopMic(); return; }
      if (!SRctor) { onToast(locale === 'ko' ? '이 브라우저는 받아쓰기를 지원하지 않아요' : 'Dictation is not supported here'); return; }
      const r = new SRctor();
      r.lang = locale === 'ko' ? 'ko-KR' : 'en-US'; r.interimResults = true; r.continuous = true;
      base.current = text ? `${text} ` : '';
      r.onresult = ev => { let s = ''; for (let i = 0; i < ev.results.length; i++) s += ev.results[i][0].transcript; setText(base.current + s); };
      r.onend = () => setListening(false);
      r.onerror = () => setListening(false);
      rec.current = r; r.start(); setListening(true);
    };

    const answer = (q: string) => { tachi.sendMessage(room.id, q); onSent?.(); };
    const placeholder = isTachiChat(room) ? t('writeTachi') : t('write');
    const bar = editing ? { icon: <Pencil size={16} />, title: t('editing'), body: editing.text }
      : replyTo ? { icon: <Reply size={16} />, title: t('replyingTo', { name: replyName(replyTo) }), body: replyTo.text } : null;
    return (
      <div className="tm-composer">
        {bar && (
          <div className="tm-bar">
            {bar.icon}
            <div className="tm-bar-text"><b>{bar.title}</b><span>{bar.body}</span></div>
            <button type="button" className="tm-icon" aria-label={t('cancel')} onClick={() => { setReplyTo(null); if (editing) { setEditing(null); setText(''); } }}><X size={18} /></button>
          </div>
        )}
        <div className="tm-compose-line">
          <div className="tm-inputrow">
            <input ref={file} type="file" accept="image/*" hidden onChange={onFile} />
            <label className="sr-only" htmlFor={`tm-in-${room.id}`}>{placeholder}</label>
            <textarea id={`tm-in-${room.id}`} ref={ta} className="tm-input" rows={1} value={text} placeholder={placeholder}
              onChange={e => onChange(e.target.value)} onKeyDown={onKeyDown} maxLength={2000} />
            {keyboard && keyboard.options.length > 0 && !editing && (
              <button type="button" className={`tm-icon${kbOpen ? ' tm-on' : ''}`} aria-pressed={kbOpen} aria-label={kbOpen ? t('kbHide') : t('kbShow')} title={kbOpen ? t('kbHide') : t('kbShow')}
                onClick={() => setKbHiddenFor(kbOpen ? keyboard.id : null)}><Keyboard size={23} /></button>
            )}
            {!editing && <button type="button" className="tm-icon" aria-label={t('attach')} title={t('attach')} onClick={() => file.current?.click()}><Paperclip size={23} /></button>}
          </div>
          {text.trim()
            ? <button type="button" className="tm-send" aria-label={t('send')} onClick={submit}><Send size={23} /></button>
            : <button type="button" className={`tm-send tm-mic${listening ? ' tm-listening' : ''}`} aria-pressed={listening} aria-label={listening ? t('micStop') : t('mic')} onClick={toggleMic}>{listening ? <Square size={20} /> : <Mic size={25} />}</button>}
        </div>
        {kbOpen && (
          <div className={`tm-kb${keyboard!.options.some(o => o.length > 12) ? ' tm-kb-wide' : ''}`} role="group" aria-label={t('kbTitle')}>
            {keyboard!.options.map(q => <button type="button" key={q} className="tm-kbbtn" onClick={() => answer(q)}>{q}</button>)}
          </div>
        )}
      </div>
    );
  });
