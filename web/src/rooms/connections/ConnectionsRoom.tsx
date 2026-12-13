import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { api } from '../../data';
import { useWorkbench } from '../shared/Workbench';
import { RoomHeader } from '../../components/RoomHeader';
import { can, cannot, checkEngine, connectionsView, texts, type Engine } from './connections';
import { desktop } from '../shared/useCodex';
import { HiggsfieldConnection } from './HiggsfieldConnection';
import { CodexConnection } from './CodexConnection';

// The classes under [@media(max-height:800px)] are the denser spacing of the 1280 × 720 frames,
// where the column is 624 px high. They are written out whole so that Tailwind finds them.

/** One of the two lists on the card: what the connector can do, or what it cannot. */
function Abilities({ label, items }: { label: string; items: string[] }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5 rounded-md bg-bg-raised p-3 [@media(max-height:800px)]:gap-[3px] [@media(max-height:800px)]:py-2.5">
      <h3 className="t-label text-text-muted uppercase">{label}</h3>
      <ul className="flex flex-col gap-1.5 [@media(max-height:800px)]:gap-[3px]">
        {items.map((item) => (
          <li key={item} className="t-body text-text-primary">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A titled group of short paragraphs in the right panel. */
function Notes({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="t-overline text-text-muted">{label}</h2>
      {children}
    </section>
  );
}

/**
 * Conexiuni. What the GSD MCP connector can and cannot do, whether the local
 * engine answers, and the newest version that was saved without being asked
 * for from the site. The site cannot see an AI client, so it never says one is
 * connected (connections.ts).
 */
export function ConnectionsRoom() {
  const { state, session } = useWorkbench();
  const navigate = useNavigate();

  // One request on entering the screen, in engine mode only. A silent engine changes a few lines, not the screen.
  const [engine, setEngine] = useState<Engine>(session.mode === 'engine' ? 'checking' : 'none');
  useEffect(() => {
    let current = true;
    void checkEngine(api).then((answer) => {
      if (current) setEngine(answer);
    });
    return () => {
      current = false;
    };
  }, []);

  const view = connectionsView(state, session.mode, engine);

  function openVersion(version: number) {
    // Editing Room puts the version in its player once its preview is ready. Until then it keeps what it shows.
    session.show(version);
    navigate('/editing');
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <RoomHeader label="Conexiuni">
        <span className="truncate t-label text-text-muted" role="status">{view.hint}</span>
      </RoomHeader>

      <div className="connections">
        <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto [@media(max-height:800px)]:gap-3">
          <CodexConnection />
          {desktop && <HiggsfieldConnection />}
          <h2 className="shrink-0 t-overline text-text-muted">Conector opțional pentru clienți externi</h2>
          <section
            aria-label="GSD MCP"
            className="flex shrink-0 flex-col gap-3.5 rounded-lg border border-border-subtle bg-bg-surface p-5 [@media(max-height:800px)]:gap-2.5 [@media(max-height:800px)]:py-3"
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="t-display text-text-primary">GSD MCP</h3>
              <Badge tone={view.state.tone}>{view.state.text}</Badge>
            </div>
            <p className="t-body text-text-secondary">{texts.what}</p>
            <div className="flex gap-4">
              <Abilities label="Poate" items={can} />
              <Abilities label="Nu poate" items={cannot} />
            </div>
            <p className="t-label text-text-muted">{texts.media}</p>
            <div className="flex items-center gap-4">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="t-body-strong text-text-primary">{view.footer.title}</p>
                <p className="t-label text-text-muted">{view.footer.text}</p>
              </div>
              <Button
                disabled={view.action.version === null}
                onClick={() => view.action.version !== null && openVersion(view.action.version)}
              >
                {view.action.label}
              </Button>
            </div>
          </section>
        </div>

        <aside
          aria-label="Ce e real, ce nu cerem și unde rulează"
          className="flex w-[360px] shrink-0 flex-col gap-3 overflow-y-auto rounded-lg border border-border-subtle bg-bg-surface p-4"
        >
          <Notes label="Starea conectorului MCP">
            <p className="t-label text-text-secondary">{view.real}</p>
          </Notes>
          <hr className="shrink-0 border-border-subtle" />
          <Notes label="Ce nu cere MCP">
            {texts.notAsked.map((line) => (
              <p key={line} className="t-label text-text-secondary">
                {line}
              </p>
            ))}
          </Notes>
          <hr className="shrink-0 border-border-subtle" />
          <Notes label="Unde rulează">
            {texts.where.map((line) => (
              <p key={line} className="t-label text-text-secondary">
                {line}
              </p>
            ))}
          </Notes>
        </aside>
      </div>
    </div>
  );
}
