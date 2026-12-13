import { ArrowUpRight, Clapperboard, FileVideo, ShieldCheck } from 'lucide-react';
import { jury } from '../showcase/mode';
import { Promo } from '../showcase/Promo';
import { useRef, useState, type ChangeEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Badge } from '../../components/Badge';
import { buttonClass } from '../../components/Button';
import { Welcome } from '../../components/Clac';
import { RoomHeader } from '../../components/RoomHeader';
import { Composer, composerBlocked } from '../shared/Composer';
import { useWorkbench } from '../shared/Workbench';
import { homeView, REPLACE_NOTE, startProject } from './home';

export function HomeRoom() {
  const { state, session, ws, projects, resume, title, expanded } = useWorkbench();
  const navigate = useNavigate();
  const view = homeView(state, session.mode, null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [opening, setOpening] = useState(false);
  const canPick = view.canChangeProject && !opening && !ws.busy;
  const replace = !!projects.id && !ws.codex.desktop;

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !canPick) return;
    setOpening(true);
    let result;
    try {
      result = await startProject(session, file);
    } finally {
      setOpening(false);
    }
    if (result !== 'busy') navigate('/editing');
  }

  return (
    <div className="home-page">
      <RoomHeader home>
        {jury && !expanded && <Link className="tool network-link" to="/retea"><ShieldCheck size={16} />Rețea și securitate</Link>}
        {ws.codex.desktop && !ws.codex.ready && <Link className="tool" to="/conexiuni">Conectează Codex</Link>}
      </RoomHeader>
      <input ref={fileInput} type="file" aria-label="Importă un clip MP4" accept="video/mp4,video/*" hidden onChange={(event) => void onFile(event)} />
      <div className="intro-scroll">
        <section className="intro" aria-label={projects.id ? 'Proiectul deschis' : 'Începe de aici'}>
          <Welcome animate={jury && !projects.id} />
          {projects.id ? (
            <div className="resume">
              {state.source?.url && <video src={state.source.url} muted playsInline preload="metadata" aria-hidden
                onLoadedMetadata={(event) => session.noteSourceLength(event.currentTarget.duration)} />}
              <div className="min-w-0 flex-1">
                <h1 className="truncate t-heading" title={title}>{title}</h1>
                {view.project && <p className="mt-1 t-label text-text-muted">{view.project.meta}</p>}
                {!!view.project?.labels.length && <div className="mt-2 flex flex-wrap gap-2">
                  {view.project.labels.map((label) => <Badge key={label.text} tone={label.tone}>{label.text}</Badge>)}
                </div>}
              </div>
              <Link to={resume} className={buttonClass('primary')}>
                {resume === '/editing' ? 'Continuă în Editing Room' : 'Continuă în AI Studio'}<ArrowUpRight size={16} />
              </Link>
            </div>
          ) : (
            <Composer room="studio" ws={ws} intro blocked={composerBlocked(ws)}
              onMaterials={() => navigate('/studio', { state: { materials: true } })}
              onSend={() => navigate('/studio')} />
          )}
          <div className="intro-actions">
            <button type="button" disabled={!canPick} aria-describedby={replace ? 'home-replace-note' : undefined}
              onClick={() => fileInput.current?.click()}><FileVideo size={16} />
              {state.busy === 'upload' ? 'Se încarcă…' : 'Importă MP4'}
            </button>
            {jury ? <Link className="try-demo" to="/demo"><Clapperboard size={16} />Încearcă demo-ul</Link>
              : <Link to="/studio" state={{ catalog: true }}><Clapperboard size={16} />Explorează exemplele</Link>}
            {jury && import.meta.env.VITE_JURY_PROMO === 'yes' && <Promo />}
          </div>
          {replace && <p id="home-replace-note" className="t-label text-status-working">{REPLACE_NOTE}</p>}
          {ws.error && <p role="alert" className="t-label text-status-error">{ws.error}</p>}
          {ws.codex.desktop && !ws.codex.ready && !projects.id && <p className="t-label text-text-muted">
            Fără Codex, mesajele se salvează doar pe acest Mac.
          </p>}
          {ws.codex.active && <Link className="tool" to={resume}>Codex lucrează · Vezi în Brief</Link>}
        </section>
      </div>
    </div>
  );
}
