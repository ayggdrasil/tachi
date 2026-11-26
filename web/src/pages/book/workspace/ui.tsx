// Small UI kit for the family workspace and ops console: dialog, toast, async-action runner.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { BookView } from '../../../../../shared/book';
import { ApiError } from '../api';

export function Dialog({ title, onClose, children, actions }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, textarea, select, button');
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href]')].filter(x => !x.hasAttribute('disabled'));
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [onClose]);
  return (
    <div className="bk-dialog-scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bk-dialog" role="dialog" aria-modal="true" aria-labelledby="bk-dialog-title" ref={ref}>
        <h2 id="bk-dialog-title">{title}</h2>
        {children}
        {actions && <div className="bk-dialog-actions">{actions}</div>}
      </div>
    </div>
  );
}

export function useToast(): [ReactNode, (msg: string) => void] {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((m: string) => {
    setMsg(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(null), 2600);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [msg ? <div className="bk-toast" role="status">{msg}</div> : null, show];
}

export interface WorkspaceCtx {
  view: BookView;
  token: string;
  setView: (v: BookView) => void;
  toast: (m: string) => void;
  /** run an async action with a busy flag; errors become a toast; returns undefined on failure */
  run: <T>(key: string, fn: () => Promise<T>, okMsg?: string) => Promise<T | undefined>;
  busy: string | null;
  reload: () => Promise<void>;
}
export const Ctx = createContext<WorkspaceCtx | null>(null);
export const useWs = (): WorkspaceCtx => {
  const c = useContext(Ctx);
  if (!c) throw new Error('workspace context missing');
  return c;
};

export function errorText(e: unknown): string {
  return e instanceof ApiError ? e.message : e instanceof Error ? e.message : '잠시 문제가 생겼어요.';
}

export const memberName = (v: BookView, id?: string): string => {
  const m = v.members.find(x => x.id === id);
  return m ? `${m.relation} ${m.name}` : '';
};

export function timeAgo(iso?: string): string {
  if (!iso) return '';
  const d = (Date.now() - Date.parse(iso)) / 1000;
  if (d < 60) return '방금';
  if (d < 3600) return `${Math.floor(d / 60)}분 전`;
  if (d < 86400) return `${Math.floor(d / 3600)}시간 전`;
  if (d < 86400 * 30) return `${Math.floor(d / 86400)}일 전`;
  return new Date(iso).toLocaleDateString('ko-KR');
}
