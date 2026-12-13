import { Aperture, LoaderCircle, PanelLeft, Scissors } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router';
import { connectionLabel } from '../rooms/shared/useCodex';
import { useWorkbench } from '../rooms/shared/Workbench';

export function RoomHeader({ children, home = false, label, demo = false }: {
  children?: ReactNode; home?: boolean; label?: string; demo?: boolean;
}) {
  const { expand, expanded, running, ws, title, small, projects } = useWorkbench();
  const showCodex = !small && ws.codex.desktop && !home && !label;
  const { codex } = ws;
  return (
    <header className={home ? 'room-head home-head' : 'room-head'}>
      <div className="room-info">
        {small && <button className="tool" aria-label={running ? 'Proiecte · Generare în curs' : 'Proiecte'}
          id="show-library" aria-expanded={expanded} onClick={() => expand(true)}>
          {running ? <LoaderCircle className="animate-spin" size={18} /> : <PanelLeft size={18} />}
        </button>}
        {!home && <h1 className={expanded && projects.id && !label ? 'sr-only' : 'truncate'} title={label ?? title}>{label ?? title}</h1>}
        {showCodex ? (
          <Link to="/conexiuni" className="truncate t-label text-text-muted hover:text-text-primary">
            {codex.ready ? 'Codex · ' + codex.model : codex.state === 'off' ? 'Conectează Codex' : connectionLabel[codex.state]}
          </Link>
        ) : (home || ws.examples || (expanded && projects.id && !label)) && (
          <span className="mode-dot">{ws.examples ? 'Simulare locală' : codex.desktop ? 'Pe acest Mac' : 'Motor local'}</span>
        )}
      </div>
      {!home && <nav aria-label="Camere" className="rooms">
        <NavLink end to={demo ? '/demo' : '/studio'}><Aperture size={15} aria-hidden />AI Studio</NavLink>
        <NavLink to={demo ? '/demo/montaj' : '/editing'}><Scissors size={15} aria-hidden />Editing Room</NavLink>
      </nav>}
      <div className="room-tools">{children}</div>
    </header>
  );
}
