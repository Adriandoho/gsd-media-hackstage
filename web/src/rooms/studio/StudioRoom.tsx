import { useRef, useState } from 'react';
import { Clapperboard, ListTree, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { RoomHeader } from '../../components/RoomHeader';
import { Segmented } from '../../components/Segmented';
import { secondsLabel } from '../../lib/format';
import { BriefPanel, Materials, useWorkspace } from '../shared/Brief';
import { useWorkbench } from '../shared/Workbench';
import { approved, transferBlock } from './handoff';
import { Preview, StageReview } from './StageReview';
import { StudioExamples } from './StudioExamples';

type StudioWorkspace = ReturnType<typeof useWorkspace>;

type Pane = 'stages' | 'clips';

interface ProjectStageProps {
  ws: StudioWorkspace;
  visible: boolean;
  busy: boolean;
  onBrief: () => void;
}

function ProjectStage({ ws, visible, busy, onBrief }: ProjectStageProps) {
  const navigate = useNavigate();
  const [pane, setPane] = useState<Pane | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const opening = useRef(false);
  const stages = ws.data?.stages ?? [];
  const steps = stages.length ? [] : ws.data?.steps ?? [];
  const hasBrief = Boolean(ws.data?.messages.length || steps.length || stages.length);
  const primary = ws.data?.primary_asset_id ?? null;
  const screen = stages.length ? pane ?? (primary ? 'clips' : 'stages') : 'clips';
  const approvedIds = new Set(stages.filter(approved).map((stage) => stage.approved_asset_id));
  const clips = (ws.data?.assets ?? []).filter(
    (asset) => asset.kind === 'video' && (asset.role === 'variant' || (asset.role === 'source' && asset.id === primary)),
  );

  // Browsing clips never selects a source, even when there is just one candidate.
  const preview = clips.find((clip) => clip.id === viewing) ?? clips.find((clip) => clip.id === primary)
    ?? clips.find((clip) => approvedIds.has(clip.id)) ?? clips[0];
  const blocked = ws.data && preview ? transferBlock(ws.data, preview) : null;

  async function openClip() {
    if (!preview || blocked || busy || opening.current) return;
    opening.current = true;
    try {
      if (await ws.select(preview)) navigate('/editing');
    } finally {
      opening.current = false;
    }
  }

  return (
    <section aria-label="Etapele și clipurile proiectului" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto">
      {stages.length > 0 && (
        <>
          <div className="flex shrink-0 justify-center">
            <Segmented<Pane>
              label="Etape și clipuri"
              active={screen}
              onChange={setPane}
              options={[
                { id: 'stages', label: `Etape · ${stages.length}`, disabled: busy },
                { id: 'clips', label: `Clipuri · ${clips.length}`, disabled: busy },
              ]}
            />
          </div>
          <StageReview ws={ws} stages={stages} visible={visible && screen === 'stages'} onClips={() => setPane('clips')} onBrief={onBrief} />
        </>
      )}
      {ws.examples && !stages.length && !primary && (
        <Button className="self-center" variant="secondary" disabled={busy} onClick={() => void ws.startExample()}>
          Adaugă un plan de exemplu
        </Button>
      )}

      {steps.length > 0 && (
        <section
          className={`flex shrink-0 flex-col gap-2 rounded-lg border border-border-subtle bg-bg-surface p-3 ${
            preview ? 'max-h-[28%]' : 'max-h-[60%]'
          }`}
        >
          <h2 className="shrink-0 t-overline text-text-muted">Etapele proiectului</h2>
          <ol className="flex min-h-0 flex-col gap-2 overflow-y-auto">
            {steps.map((step, index) => (
              <li key={index} className="flex items-start gap-2 t-body text-text-primary">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-bg-raised t-label text-text-secondary">
                  {index + 1}
                </span>
                <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{step}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {visible && screen === 'clips' && (preview ? (
        <>
          <Preview key={preview.id} asset={preview} src={ws.url(preview)} />
          <div className="flex max-h-[24%] shrink-0 flex-col gap-2">
            <h2 className="shrink-0 t-overline text-text-muted">Clipuri · {clips.length}</h2>
            <ul className="flex min-h-0 flex-col gap-1 overflow-y-auto">
              {clips.map((clip) => (
                <li key={clip.id}>
                  <button
                    type="button"
                    aria-pressed={clip.id === preview.id}
                    disabled={busy}
                    onClick={() => setViewing(clip.id)}
                    title={clip.name}
                    className={`flex min-h-10 w-full items-center gap-2 rounded-md border px-3 text-left t-body text-text-primary ${
                      clip.id === preview.id
                        ? 'border-accent-default bg-accent-soft'
                        : 'border-border-subtle bg-bg-surface hover:bg-bg-hover'
                    }`}
                  >
                    <span className="shrink-0 t-label">{clip.alias}</span>
                    <span className="min-w-0 flex-1 truncate">{clip.name}</span>
                    {clip.duration_s !== null && (
                      <span className="shrink-0 t-label text-text-secondary">{secondsLabel(clip.duration_s)}</span>
                    )}
                    {clip.id === primary ? <Badge tone="accent">Sursă</Badge>
                      : approvedIds.has(clip.id) && <Badge tone="approved">Aprobată</Badge>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex shrink-0 flex-col items-center gap-2 text-center">
            <Button disabled={busy || Boolean(blocked)} onClick={() => void openClip()}>
              {primary ? 'Deschide în Editing Room' : 'Alege clipul și deschide în Editing Room'}
            </Button>
            <p className="t-label text-text-muted">
              {blocked ?? (primary
                ? 'Continui în același proiect, cu toate referințele.'
                : 'Clipul ales devine sursa proiectului. Pentru altă sursă vei avea nevoie de un proiect nou.')}
            </p>
          </div>
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border-default bg-bg-surface px-6 text-center">
          <h2 className="t-heading text-text-primary">
            {hasBrief ? 'Adaugă materialele proiectului' : 'Ce vrei să creezi?'}
          </h2>
          <p className="max-w-[360px] t-body text-text-secondary">
            {stages.length
              ? 'Adaugă o variantă MP4 în Materiale sau cere un clip direct în Brief.'
              : hasBrief
                ? 'Poți folosi mai multe referințe. Adaugă variantele video ca să le vezi aici și să alegi una pentru montaj.'
                : 'Scrie ideea în Brief, apoi adaugă referințele de care ai nevoie pentru personaj, decor sau stil.'}
          </p>
          {!steps.length && !stages.length && (
            <p className="max-w-[360px] t-label text-text-muted">
              {ws.examples
                ? 'În modul exemple poți testa fluxul cu fișierele tale, fără conexiune la AI.'
                : ws.codex.desktop
                  ? 'Cu Codex conectat, cere în Brief un plan pe etape. Aici alegi variantele.'
                : 'Cere AI-ului tău conectat prin MCP să citească brieful și să propună etapele proiectului.'}
            </p>
          )}
        </div>
      ))}
    </section>
  );
}

export function StudioRoom() {
  // A library action navigates, even between two Studio projects. Reset local
  // drawers on that navigation, not when the first upload creates a project.
  const { key } = useLocation();
  return <StudioView key={key} />;
}

function StudioView() {
  const { ws, projects, small } = useWorkbench();
  const { state } = useLocation();
  const [panel, setPanel] = useState<'stages' | 'materials' | null>(() => state?.materials ? 'materials' : state?.stages ? 'stages' : null);
  const [catalog, setCatalog] = useState(Boolean(state?.catalog));
  const stages = ws.data?.stages ?? [];
  const variants = ws.data?.assets.filter((a) => a.role === 'variant' && a.kind === 'video') ?? [];
  const count = stages.length || variants.length;
  const notice = stages.some((s) => s.needs_review);
  const open = panel === 'stages';
  const close = () => {
    setPanel(null);
    requestAnimationFrame(() => document.getElementById('brief-text')?.focus());
  };

  return (
    <>
      {catalog && (
        <StudioExamples
          busy={ws.busy}
          examples={ws.examples}
          projectId={ws.data?.project_id ?? null}
          locked={Boolean(ws.data?.primary_asset_id)}
          onBack={() => setCatalog(false)}
          onAdd={async (file) => {
            if (ws.busy || ws.data?.primary_asset_id) return false;
            const added = await ws.upload([file], 'variant');
            if (added) setPanel('stages');
            return added;
          }}
          error={ws.error}
        />
      )}
      <div className={catalog ? 'hidden' : 'room-page'} onKeyDown={(e) => {
        if (e.key === 'Escape' && panel && !e.defaultPrevented && !document.querySelector(':modal')) close();
      }}>
        <RoomHeader>
          <button className="tool" aria-label="Vezi exemplele" title="Vezi exemplele" onClick={() => setCatalog(true)}>
            <Clapperboard size={16} /><span className="tool-name">Exemple</span>
          </button>
          <button className="tool" aria-label="Etape și clipuri" title="Etape și clipuri" aria-expanded={open}
            onClick={() => setPanel(open ? null : 'stages')}>
            <ListTree size={17} /><span className="tool-name">{variants.length && !stages.length ? 'Clipuri' : 'Etape'}</span>
            {count > 0 && <span className={notice ? 'text-status-working' : ''}>{count}{notice ? ' · de revăzut' : ''}</span>}
          </button>
        </RoomHeader>
        <div className="room-body">
          <div className="brief-center" inert={small && !!panel}>
            <BriefPanel room="studio" ws={ws} onMaterials={() => setPanel(panel === 'materials' ? null : 'materials')} />
          </div>
          <aside className="inspector" hidden={!panel}>
            <div className="panel-title">
              <h2>{open ? 'Etape și clipuri' : 'Materiale'}</h2>
              <button className="tool" aria-label="Închide panoul" onClick={close}><X size={16} /></button>
            </div>
            {panel === 'materials' && <>
              <Materials key={projects.id} room="studio" ws={ws} onInsert={close} />
              {!!variants.length && <Button variant="secondary" onClick={() => setPanel('stages')}>Vezi clipurile · {variants.length}</Button>}
            </>}
            {small && ws.error && <p role="alert" className="t-label text-status-error">{ws.error}</p>}
            <div className={open ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
              <ProjectStage key={projects.id} ws={ws} busy={ws.busy} visible={open && !catalog}
                onBrief={() => small ? close() : document.getElementById('brief-text')?.focus()} />
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}
