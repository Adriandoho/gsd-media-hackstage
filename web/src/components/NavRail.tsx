import { CircleHelp, Film, LoaderCircle, PanelLeftClose, PanelLeftOpen, Plug, Plus, ShieldCheck, X } from 'lucide-react';
import { jury } from '../rooms/showcase/mode';
import { useEffect, useRef } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { REPLACE_NOTE } from '../rooms/home/home';
import { ProjectList } from '../rooms/shared/ProjectList';
import { useWorkbench } from '../rooms/shared/Workbench';

export function NavRail() {
  const { ws, projects, title, resume, small, expanded, expand, running } = useWorkbench();
  const { pathname } = useLocation();
  const help = useRef<HTMLDialogElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    if (small && expanded) {
      toggle.current?.focus();
      return () => document.getElementById('show-library')?.focus();
    }
  }, [small, expanded]);

  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || document.querySelector(':modal, :popover-open')) return;
      const key = event.key.toLowerCase();
      const cmd = event.metaKey || event.ctrlKey;
      if (key === 'escape' && small && expanded) {
        expand(false);
      } else if (cmd && key === 'b') {
        event.preventDefault();
        expand(!expanded);
      } else if (cmd && key === 'k' && ws.codex.desktop) {
        event.preventDefault();
        expand(true);
        requestAnimationFrame(() => bar.current?.querySelector<HTMLInputElement>('input[type=search]')?.select());
      } else if (event.altKey && event.code === 'KeyN' && !event.repeat && !cmd &&
        !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) {
        event.preventDefault();
        if (!projects.busy) void projects.create();
      }
    }
    window.addEventListener('keydown', shortcuts);
    return () => window.removeEventListener('keydown', shortcuts);
  }, [expand, expanded, small, projects, ws.codex.desktop]);

  const collapse = expanded ? 'Ascunde proiectele' : 'Arată proiectele';
  const Fold = expanded ? PanelLeftClose : PanelLeftOpen;
  return (
    <>
      {small && expanded && <div aria-hidden className="library-shade" onClick={() => expand(false)} />}
      <aside className={expanded ? 'library' : 'library folded'} aria-label="Spațiu de lucru" ref={bar}
        inert={small && !expanded}>
        <div className="brand-line">
          <Link to="/acasa" className="brand" aria-label="Acasă" title="GSD Media · Acasă" onClick={() => small && expand(false)}>
            <svg viewBox="0 0 108 34" className="gsd" aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d="M37 12H25C24 7 14 7 12 16Q10 26 18 26Q23 26 24 22H17L19 15H36L32 33H24V30C16 37 -3 34 1 16Q5 0 22 0Q37 0 37 12M71 11H59Q60 7 54 7C48 7 47 10 54 12L60 13Q71 15 68 24Q65 34 49 34Q33 34 35 22H47Q47 27 53 26C59 26 59 23 54 22L46 20Q36 18 39 10Q42 0 57 0Q72 0 71 11M76 1H93Q111 1 107 17Q103 33 86 33H69ZM86 10L83 24H87Q94 24 95 17Q97 10 90 10Z"/></svg>
            <span>MEDIA</span>
          </Link>
          <button type="button" className="tool" ref={toggle} aria-label={collapse} title={collapse + ' · ⌘ B'}
            aria-expanded={expanded} onClick={() => expand(!expanded)}><Fold size={16} aria-hidden /></button>
        </div>
        <div className="library-list" hidden={!expanded}>
          {ws.codex.desktop ? <ProjectList list={projects} /> : <>
            <button type="button" className="new-project" disabled={projects.busy} onClick={() => void projects.create()}>
              <Plus size={17} />Proiect nou
            </button>
            {jury && pathname !== '/acasa' && <>
              <h2 className="t-overline text-text-muted mt-6 px-2">Proiect demo</h2>
              <NavLink className="rail-action mt-1" to="/demo" onClick={() => small && expand(false)}>
                <Film size={16} /><span>FREQ · Lansare</span>
              </NavLink>
            </>}
            {projects.id && <>
              <h2 className="t-overline text-text-muted mt-6 px-2">Proiect deschis</h2>
              <Link to={resume} className="rail-action"><Film size={16} /><span className="truncate">{title}</span></Link>
              <p className="px-2 t-label text-text-muted">{REPLACE_NOTE}</p>
            </>}
            {projects.error && <p role="alert" className="t-label text-status-error">{projects.error}</p>}
          </>}
        </div>
        {!expanded && <>
          <button type="button" className="tool new-project" disabled={projects.busy}
            onClick={() => void projects.create()} aria-label="Proiect nou" title="Proiect nou"><Plus size={18} /></button>
          {running && <button type="button" className="tool" aria-label="Generare în curs" title="Generare în curs"
            onClick={() => expand(true)}><LoaderCircle className="animate-spin" size={18} /></button>}
          <span className="flex-1" />
        </>}
        {jury && <NavLink to="/retea" className="rail-action" aria-label="Rețea și securitate" title="Rețea și securitate"
          onClick={() => small && expand(false)}><ShieldCheck size={16} /><span>Rețea și securitate</span></NavLink>}
        <NavLink to="/conexiuni" className="rail-action" aria-label="Conexiuni" title="Conexiuni"
          onClick={() => small && expand(false)}><Plug size={16} /><span>Conexiuni</span></NavLink>
        <button className="rail-action" aria-label="Scurtături" title="Scurtături" onClick={() => help.current?.showModal()}>
          <CircleHelp size={16} /><span>Scurtături</span>
        </button>
        <dialog ref={help} className="m-auto w-88 max-w-[94vw] rounded-lg border border-border-default bg-bg-raised p-5 text-text-primary backdrop:bg-black/60"
          aria-label="Scurtături">
          <div className="mb-3 flex items-center justify-between"><h2 className="t-heading">Scurtături</h2>
            <button className="tool" aria-label="Închide" onClick={() => help.current?.close()}><X size={16} /></button></div>
          {['Proiecte|⌘ / Ctrl B', ws.codex.desktop && 'Caută proiecte|⌘ K', 'Proiect nou|Alt N', 'Referințe|@',
            'Trimite în Brief|Enter', 'Rând nou|Shift Enter'].map((entry) => entry &&
            <div key={entry} className="flex items-center justify-between py-2">{entry.split('|')[0]}<kbd>{entry.split('|')[1]}</kbd></div>)}
        </dialog>
      </aside>
    </>
  );
}
