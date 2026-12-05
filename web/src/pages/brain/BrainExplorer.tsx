// /brain — the senior's memory brain, page by page (GBrain structure: compiled truth above the line, append-only
// timeline below, typed links, open questions). Mom and the Director see everything; family see a projection built only
// from memories Mom shared (the server compiles it); anyone else is refused by the server.
//   ?as=<persona>   who is looking (else the remembered persona, else a picker)   ?p=<slug>  open page
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, BookOpen, CalendarClock, Code2, Download, Hash, Link2, MapPin, MessagesSquare, Search, Sparkles, UserRound, Users, Wand2, Wrench,
} from 'lucide-react';
import { DIRECTOR_ID, SENIOR_ID, usersFor } from '../../../../shared/constants';
import type { BrainPageRow, BrainPageType, BrainPageView, BrainStats, DreamReport, TimelineEntry } from '../../../../shared/memoryBrain';
import type { ID } from '../../../../shared/types';
import { getSocket } from '../../lib/socket';
import { initTachi, rememberPersona, resolvePersona, useTachi } from '../../lib/store';
import { useLocale } from '../../lib/i18n';
import { Avatar } from '../../components/common/Avatar';
import { useB, type BKey } from './strings';
import './brain.css';

const TYPES: BrainPageType[] = ['self', 'person', 'memory', 'place', 'era', 'event', 'topic', 'source'];
const ICON: Record<BrainPageType, typeof Users> = {
  self: UserRound, person: Users, memory: BookOpen, place: MapPin, era: CalendarClock, event: Sparkles, topic: Hash, source: Wrench,
};
const typeOf = (slug: string): BrainPageType => {
  const dir = slug.split('/')[0];
  return (({ self: 'self', people: 'person', places: 'place', eras: 'era', events: 'event', memories: 'memory', topics: 'topic', sources: 'source' } as Record<string, BrainPageType>)[dir]) ?? 'topic';
};

export default function BrainExplorer() {
  const [sp] = useSearchParams();
  const asParam = sp.get('as');
  const [persona, setPersona] = useState<ID | null>(() => asParam ?? resolvePersona() ?? null);
  if (!persona) return <Picker onPick={id => { rememberPersona(id); setPersona(id); }} />;
  return <BrainFor key={persona} persona={persona} />;
}

function Picker({ onPick }: { onPick: (id: ID) => void }) {
  const t = useB();
  const locale = useLocale();
  const people = usersFor(locale).filter(u => u.role !== 'ai');
  return (
    <div className="mb-center">
      <h1>{t('pick')}</h1>
      <div className="mb-picker">
        {people.map(u => (
          <button type="button" key={u.id} onClick={() => onPick(u.id)}><Avatar user={u} size={44} decorative /><b>{u.shortName}</b><span>{u.relation}</span></button>
        ))}
      </div>
    </div>
  );
}

function useNarrow(): boolean {
  const [n, setN] = useState(() => window.innerWidth < 820);
  useEffect(() => { const on = () => setN(window.innerWidth < 820); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  return n;
}

function BrainFor({ persona }: { persona: ID }) {
  const t = useB();
  const locale = useLocale();
  const [sp, setSp] = useSearchParams();
  const narrow = useNarrow();
  useEffect(() => { initTachi(persona); }, [persona]);
  const status = useTachi(s => s.status);
  const users = useTachi(s => s.users);
  const senior = users[SENIOR_ID];
  const [rows, setRows] = useState<BrainPageRow[]>([]);
  const [stats, setStats] = useState<BrainStats | null>(null);
  const [denied, setDenied] = useState('');
  const [filter, setFilter] = useState<BrainPageType | 'all'>('all');
  const [q, setQ] = useState('');
  const [view, setView] = useState<BrainPageView | null>(null);
  const [showMd, setShowMd] = useState(false);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [dreamMsg, setDreamMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [packing, setPacking] = useState(false);
  const slug = sp.get('p') ?? '';
  const slugRef = useRef(slug);
  slugRef.current = slug;
  const canDream = persona === SENIOR_ID || persona === DIRECTOR_ID;

  const open = useCallback((s: string) => {
    setSp(prev => { const n = new URLSearchParams(prev); if (s) n.set('p', s); else n.delete('p'); return n; });
    setShowMd(false);
  }, [setSp]);

  const loadIndex = useCallback(() => {
    getSocket().emit('brain:index', {}, r => {
      if ('error' in r) { setDenied(r.error); return; }
      setDenied(''); setRows(r.rows); setStats(r.stats);
    });
  }, []);
  const loadPage = useCallback((s: string) => {
    if (!s) { setView(null); return; }
    getSocket().emit('brain:page', { slug: s }, r => setView('error' in r ? null : r));
  }, []);

  useEffect(() => { if (status === 'ready') loadIndex(); }, [status, loadIndex]);
  useEffect(() => { if (status === 'ready') loadPage(slug); }, [status, slug, loadPage]);
  useEffect(() => {
    if (status === 'ready' && !slug && rows.length && !narrow) open('self/me');
  }, [status, slug, rows.length, narrow, open]);

  // live: the brain changed (her message, a saved or shared memory, a tidy-up) → refresh what is on screen, flash the rows
  useEffect(() => {
    const s = getSocket();
    const on = (u: { slugs: string[] }) => {
      loadIndex();
      if (u.slugs.includes(slugRef.current) || u.slugs.some(x => view?.page.slug === x)) loadPage(slugRef.current);
      setFlash(new Set(u.slugs));
      window.setTimeout(() => setFlash(new Set()), 2400);
    };
    s.on('brain:update', on);
    return () => { s.off('brain:update', on); };
  }, [loadIndex, loadPage, view?.page.slug]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows
      .filter(r => filter === 'all' || r.type === filter)
      .filter(r => !needle || r.title.toLowerCase().includes(needle) || r.summary.toLowerCase().includes(needle))
      .sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || b.entryCount - a.entryCount || a.title.localeCompare(b.title));
  }, [rows, filter, q]);

  const dream = () => {
    setBusy(true);
    getSocket().emit('brain:dream', {}, (r: DreamReport | { error: string }) => {
      setBusy(false);
      if ('error' in r) { setDreamMsg(r.error); return; }
      setDreamMsg(t('dreamDone', { m: r.merged.length, l: r.linksAdded, r: r.recompiled, t: r.threadsOpen }));
      open(r.slug);
    });
  };

  // the brain as GBrain markdown: the server decides the scope (hers in full, or the family projection) and hands back
  // a one-time link, which the browser downloads as a file
  const download = () => {
    setPacking(true);
    getSocket().emit('brain:export', {}, r => {
      setPacking(false);
      if ('error' in r) { setDreamMsg(r.error); return; }
      const a = document.createElement('a');
      a.href = r.url; a.download = r.name;
      document.body.appendChild(a); a.click(); a.remove();
      setDreamMsg(t(r.scope === 'all' ? 'exportedAll' : 'exportedFamily', { p: r.pages, l: r.links }));
    });
  };

  if (status !== 'ready' && !rows.length) return <div className="mb-center"><p className="mb-faint">{t('connecting')}</p></div>;
  if (denied) return <div className="mb-center"><p>{t('denied')}</p><a className="mb-link" href="/">{t('home')}</a></div>;

  const listPane = (
    <aside className="mb-side" aria-label={t('title')}>
      <header className="mb-side-head">
        <div className="mb-side-title">
          <b>{senior ? t('of', { name: senior.name }) : t('title')}</b>
          {stats && (
            <span className="mb-stats">
              {Object.values(stats.pages).reduce((a, b) => a + b, 0)} {t('pages')} · {stats.entries} {t('entries')} · {stats.links} {t('links')}
              {stats.openThreads ? ` · ${stats.openThreads} ${t('threads')}` : ''}
            </span>
          )}
        </div>
        <a className="mb-icon" href={`/m?as=${persona}`} title={t('messenger')} aria-label={t('messenger')}><MessagesSquare size={19} strokeWidth={1.6} /></a>
      </header>
      <label className="mb-search">
        <Search size={16} strokeWidth={1.6} aria-hidden />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} />
      </label>
      <div className="mb-tabs" role="tablist">
        {(['all', ...TYPES] as const).filter(x => x === 'all' || rows.some(r => r.type === x)).map(x => (
          <button key={x} role="tab" aria-selected={filter === x} className={filter === x ? 'mb-tab mb-on' : 'mb-tab'} onClick={() => setFilter(x)}>
            {x === 'all' ? t('all') : t(`ty.${x}` as BKey)}
            <span className="mb-count">{x === 'all' ? rows.length : rows.filter(r => r.type === x).length}</span>
          </button>
        ))}
      </div>
      <ul className="mb-list">
        {shown.map(r => {
          const Icon = ICON[r.type];
          return (
            <li key={r.slug}>
              <button className={`mb-row${r.slug === slug ? ' mb-sel' : ''}${flash.has(r.slug) ? ' mb-flash' : ''}`} onClick={() => open(r.slug)}>
                <span className="mb-row-icon" aria-hidden><Icon size={17} strokeWidth={1.6} /></span>
                <span className="mb-row-main">
                  <span className="mb-row-title">{r.title}{r.relation && r.type === 'person' ? <em> · {r.relation}</em> : null}</span>
                  <span className="mb-row-sum">{r.summary}</span>
                </span>
                <span className="mb-row-meta">
                  {r.threads ? <span className="mb-dot" title={t('open')}>{r.threads}</span> : null}
                  <span className="mb-faint">{r.entryCount}</span>
                </span>
              </button>
            </li>
          );
        })}
        {!shown.length && <li className="mb-empty">{t('none')}</li>}
      </ul>
      <footer className="mb-side-foot">
        <p className="mb-faint">{t('how')}</p>
        <div className="mb-actions">
          {canDream && (
            <button className="mb-btn" onClick={dream} disabled={busy}><Wand2 size={16} strokeWidth={1.6} aria-hidden /> {busy ? t('dreaming') : t('dream')}</button>
          )}
          <button className="mb-btn" onClick={download} disabled={packing}><Download size={16} strokeWidth={1.6} aria-hidden /> {packing ? t('exporting') : t('export')}</button>
        </div>
        {dreamMsg && <p className="mb-note" role="status">{dreamMsg}</p>}
        {stats?.lastDreamAt && <p className="mb-faint">{t('lastDream', { t: new Date(stats.lastDreamAt).toLocaleString(locale === 'ko' ? 'ko-KR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }) })}</p>}
      </footer>
    </aside>
  );

  const pagePane = (
    <main className="mb-main">
      {view ? <PageView view={view} requested={slug} onOpen={open} showMd={showMd} setShowMd={setShowMd} narrow={narrow} flash={flash.has(view.page.slug)} /> : <div className="mb-center mb-in"><p className="mb-faint">{t('empty')}</p></div>}
    </main>
  );

  if (narrow) return <div className="mb">{slug && view ? pagePane : listPane}</div>;
  return <div className="mb">{listPane}{pagePane}</div>;
}

function PageView({ view, requested, onOpen, showMd, setShowMd, narrow, flash }: {
  view: BrainPageView; requested: string; onOpen: (s: string) => void; showMd: boolean; setShowMd: (v: boolean) => void; narrow: boolean; flash: boolean;
}) {
  const t = useB();
  const p = view.page;
  const Icon = ICON[p.type];
  const [hot, setHot] = useState<number | null>(null);
  const tlRef = useRef<HTMLOListElement>(null);
  const cite = (id: number) => {
    setHot(id);
    tlRef.current?.querySelector(`[data-e="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const byType = (list: BrainPageView['links']['out'], other: 'to' | 'from') => {
    const groups = new Map<string, { slug: string; title: string }[]>();
    for (const l of list) {
      const s = l[other];
      const g = groups.get(l.type) ?? [];
      if (!g.some(x => x.slug === s)) g.push({ slug: s, title: l.title });
      groups.set(l.type, g);
    }
    return [...groups];
  };
  const out = byType(view.links.out, 'to');
  const inn = byType(view.links.in, 'from');
  const redirectedFrom = requested && requested !== p.slug ? requested : '';
  const open = p.threads.filter(x => !x.resolvedAt);

  return (
    <article className={`mb-page${flash ? ' mb-flash' : ''}`}>
      <header className="mb-page-head">
        {narrow && <button className="mb-icon" onClick={() => onOpen('')} aria-label={t('back')}><ArrowLeft size={20} strokeWidth={1.6} /></button>}
        <span className="mb-type"><Icon size={15} strokeWidth={1.7} aria-hidden /> {t(`ty.${p.type}` as BKey)}</span>
        <code className="mb-slug">{p.slug}</code>
        <button className={`mb-toggle${showMd ? ' mb-on' : ''}`} onClick={() => setShowMd(!showMd)} aria-pressed={showMd}>
          <Code2 size={15} strokeWidth={1.7} aria-hidden /> {showMd ? t('page') : t('markdown')}
        </button>
      </header>
      {view.projected && <p className="mb-banner">{t('projected')}</p>}
      {redirectedFrom && <p className="mb-banner mb-soft">{t('redirected', { from: redirectedFrom })}</p>}
      <h1 className="mb-h1">{p.title}</h1>
      {(p.relation || p.aliases.length > 0) && (
        <p className="mb-meta">
          {p.relation && <span className="mb-chip">{t('relation')} · {p.relation}</span>}
          {p.aliases.length > 0 && <span className="mb-chip">{t('aliases')} · {p.aliases.join(', ')}</span>}
        </p>
      )}
      {showMd ? <pre className="mb-md">{view.markdown}</pre> : (
        <>
          {p.summary && <blockquote className="mb-summary">{p.summary}</blockquote>}
          {p.narrative && p.narrative.sentences.length > 0 && (
            <section className="mb-narrative" aria-label={t('narrative')}>
              <div className="mb-sec-head"><h2>{t('narrative')}</h2><span className="mb-faint">{t('narrativeHint')}</span></div>
              <p>
                {p.narrative.sentences.map((s, i) => (
                  <span key={i}>{s.text}{s.cites.slice(0, 4).map(c => (
                    <button key={c} className={`mb-cite${hot === c ? ' mb-on' : ''}`} onClick={() => cite(c)} aria-label={t('cite', { n: c })}>{c}</button>
                  ))}{' '}</span>
                ))}
              </p>
            </section>
          )}
          <section className="mb-compiled" aria-label={t('compiled')}>
            <div className="mb-sec-head"><h2>{t('compiled')}</h2><span className="mb-faint">{t('compiledHint')}</span></div>
            {p.compiled.map(s => (
              <div className="mb-sec" key={s.heading}>
                <h3>{s.heading}</h3>
                <ul>
                  {s.lines.map((l, i) => (
                    <li key={i}>
                      {l.ref ? <button className="mb-ref" onClick={() => onOpen(l.ref!)}>{l.text}</button> : <span>{l.text}</span>}
                      {l.cites.slice(0, 4).map(c => (
                        <button key={c} className={`mb-cite${hot === c ? ' mb-on' : ''}`} onClick={() => cite(c)} aria-label={t('cite', { n: c })}>{c}</button>
                      ))}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
          {open.length > 0 && p.type !== 'self' && (
            <section className="mb-threads">
              <h2>{t('open')}</h2>
              <ul>{open.map(th => <li key={th.id}><span className="mb-q">?</span><span>{th.question}<small className="mb-faint"> — {th.note}</small></span></li>)}</ul>
            </section>
          )}
          {(out.length > 0 || inn.length > 0) && (
            <section className="mb-links">
              {out.length > 0 && <LinkGroup title={t('linksOut')} groups={out} onOpen={onOpen} />}
              {inn.length > 0 && <LinkGroup title={t('linksIn')} groups={inn} onOpen={onOpen} />}
            </section>
          )}
          <div className="mb-rule" role="separator"><span>{t('timeline')} · {t('timelineHint')}</span></div>
          <ol className="mb-timeline" ref={tlRef}>
            {view.timeline.map(e => <Entry key={e.id} e={e} hot={hot === e.id} onHover={setHot} />)}
          </ol>
        </>
      )}
    </article>
  );
}

function LinkGroup({ title, groups, onOpen }: { title: string; groups: [string, { slug: string; title: string }[]][]; onOpen: (s: string) => void }) {
  const t = useB();
  return (
    <div className="mb-linkgroup">
      <h2><Link2 size={15} strokeWidth={1.7} aria-hidden /> {title}</h2>
      {groups.map(([type, items]) => (
        <p key={type}>
          <span className="mb-faint">{t(`lk.${type}` as BKey)}</span>
          {items.map(x => {
            const Icon = ICON[typeOf(x.slug)];
            return <button key={x.slug} className="mb-chip mb-chip-btn" onClick={() => onOpen(x.slug)}><Icon size={13} strokeWidth={1.7} aria-hidden /> {x.title}</button>;
          })}
        </p>
      ))}
    </div>
  );
}

function Entry({ e, hot, onHover }: { e: TimelineEntry; hot: boolean; onHover: (id: number | null) => void }): ReactNode {
  const t = useB();
  const date = e.toldAt.slice(0, 10);
  const quote = e.quote && !e.summary.includes(e.quote) ? e.quote : '';
  return (
    <li data-e={e.id} className={`mb-entry mb-src-${e.source.kind}${hot ? ' mb-on' : ''}`} onMouseEnter={() => onHover(e.id)} onMouseLeave={() => onHover(null)}>
      <span className="mb-entry-id">{e.id}</span>
      <span className="mb-entry-main">
        <span className="mb-entry-head"><b>{date}</b> <span className="mb-srcl">{t(`src.${e.source.kind}` as BKey)}</span>{e.method === 'llm' ? <span className="mb-llm">{t('llm')}</span> : null}{e.corrects ? <span className="mb-fix">✓</span> : null}</span>
        <span>{e.summary}</span>
        {quote && <q>{quote}</q>}
      </span>
    </li>
  );
}
