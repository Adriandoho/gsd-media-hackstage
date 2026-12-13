import { useEffect, useState } from 'react';
import { Check, SkipForward, Undo2 } from 'lucide-react';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { allowsImageChoice, suggestedStage, type Asset, type StudioStage } from '../../data/workspace';
import type { useWorkspace } from '../shared/Brief';
import { approved } from './handoff';
import { Production } from './Production';

type StudioWorkspace = ReturnType<typeof useWorkspace>;

/** Preview exactly the file in the project. Its role alone is not evidence that AI created it. */
export function Preview({ asset, src }: { asset: Asset; src: string }) {
  const [failed, setFailed] = useState(false);
  const label = `Previzualizare · ${asset.alias} · ${asset.name}`;
  const fail = () => setFailed(true);
  return (
    <div className="relative flex min-h-32 flex-1 items-center justify-center overflow-hidden rounded-lg border border-border-subtle bg-bg-surface">
      {failed || !src ? (
        <div className="flex flex-col items-center gap-2 px-6 text-center">
          <p role="alert" className="t-body text-status-error">Materialul nu poate fi redat aici.</p>
          {src && <Button variant="secondary" onClick={() => setFailed(false)}>Reîncarcă previzualizarea</Button>}
        </div>
      ) : asset.kind === 'image' ? (
        <img src={src} alt={label} onError={fail} className="size-full object-contain" />
      ) : asset.kind === 'audio' ? (
        <audio src={src} aria-label={label} controls preload="metadata" onError={fail} className="w-full max-w-sm px-4" />
      ) : (
        <video src={src} aria-label={label} controls playsInline preload="metadata" onError={fail} className="size-full object-contain" />
      )}
      <Badge tone={asset.ai_label ? 'ai' : 'neutral'} className="pointer-events-none absolute top-2 right-2">
        {asset.ai_label ? 'Generat cu AI' : 'Fișier încărcat'} · {asset.alias}
      </Badge>
    </div>
  );
}

interface StageReviewProps {
  ws: StudioWorkspace;
  stages: StudioStage[];
  visible: boolean;
  onClips: () => void;
  onBrief: () => void;
}

interface Selection {
  viewing?: string;
  adding?: string;
  revising?: boolean;
  feedback?: string;
}

const picker = 'h-9 min-w-0 truncate rounded-md border border-border-default bg-bg-raised px-2 t-body text-text-primary disabled:text-text-muted';

/** Keep each stage's local preview and unfinished feedback separate from the server's decisions. */
export function StageReview({ ws, stages, visible, onClips, onBrief }: StageReviewProps) {
  const [active, setActive] = useState(() => (ws.data ? suggestedStage(ws.data)?.id : undefined) ?? stages[0]?.id);
  const [selections, setSelections] = useState<Record<string, Selection>>({});
  useEffect(() => {
    if (ws.reviewing) setActive(ws.reviewing.stageId);
  }, [ws.reviewing]);
  const stage = stages.find((s) => s.id === active) ?? stages[0];
  if (!visible || !stage || !ws.data) return null;

  const index = stages.indexOf(stage);
  const assets = ws.data.assets;
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const assigned = new Set(stage.asset_ids);
  // Keep the gallery and the stage in the same order even if downloads finished in reverse.
  const groups = new Map<string, string[]>();
  const groupOf = new Map<string, string>();
  for (const job of ws.data.generations ?? []) {
    if (job.stage_id !== stage.id || !job.group_id || !job.asset_id) continue;
    groupOf.set(job.asset_id, job.group_id);
    if (!groups.has(job.group_id)) groups.set(job.group_id, []);
    groups.get(job.group_id)!.push(job.asset_id);
  }
  const ordered = stage.asset_ids.map((id) => {
    const group = groupOf.get(id);
    return group ? groups.get(group)!.shift()! : id;
  });
  const attached = ordered.map((id) => byId.get(id)).filter((a): a is Asset => Boolean(a));
  const options = assets.filter((a) => !assigned.has(a.id));
  const state: Selection = selections[stage.id] ?? {};
  const viewing = attached.find((a) => ws.reviewing?.stageId === stage.id && ws.reviewing.assetId === a.id)
    ?? attached.find((a) => a.id === state.viewing)
    ?? attached.find((a) => a.id === stage.approved_asset_id) ?? attached[0];
  const adding = options.find((a) => a.id === state.adding);
  const feedback = state.feedback?.trim() ?? '';
  const lastFeedback = stage.feedback ?? [...ws.data.messages].reverse()
    .find((message) => message.role === 'user' && message.stage_id === stage.id)?.text;
  const locked = ws.data.primary_asset_id !== null;
  const done = approved(stage);
  const imageChoice = allowsImageChoice(ws.data, stage);
  const chosenImage = imageChoice && done;
  const imageGrid = imageChoice && attached.length > 0 && attached.every((a) => a.kind === 'image');
  const status = (s: StudioStage) => approved(s)
    ? byId.get(s.approved_asset_id!)?.kind === 'image' ? 'Aleasă' : 'Aprobată'
    : s.skipped ? 'Omisă' : s.feedback || s.needs_review ? 'De revizuit' : 'Propusă';
  const next = [...stages.slice(index + 1), ...stages.slice(0, index)].find((s) => !approved(s) && !s.skipped);
  const readyForEditing = stages.some((s) => {
    const asset = s.approved_asset_id ? byId.get(s.approved_asset_id) : null;
    return asset?.kind === 'video' && asset.role === 'variant';
  });
  const revising = state.revising && !locked;
  const receiving = ws.data.generations?.some((job) => job.stage_id === stage.id && job.group_id &&
    job.status === 'running');
  const hasProposal = ws.codex.desktop && ws.data.generations?.some((job) =>
    job.stage_id === stage.id && job.connector === 'higgsfield' &&
    ['permission', 'quoted', 'pricing', 'approved', 'running', 'claimed'].includes(job.status));
  const canApprove = !locked && !done && !!viewing && viewing.kind !== 'image' && !revising;

  function focusStage(id: string) {
    ws.targetStage();
    ws.review(id, '');
    setActive(id);
  }

  async function toggleSkipped() {
    if (await ws.stage(stage.id, stage.skipped ? 'resume' : 'skip', null)) {
      focusStage(!stage.skipped && next ? next.id : stage.id);
    }
  }

  function change(patch: Partial<Selection>) {
    if (patch.viewing) ws.review(stage.id, patch.viewing);
    setSelections((prev) => ({ ...prev, [stage.id]: { ...prev[stage.id], ...patch } }));
  }

  function choose(asset: Asset) {
    if (asset.kind === 'image' && imageChoice) void ws.chooseImage(stage.id, asset.id);
    else change({ viewing: asset.id });
  }

  async function propose() {
    if (!adding || locked || ws.busy) return;
    if (await ws.stage(stage.id, 'propose', adding.id)) change({ viewing: adding.id, adding: undefined });
  }

  async function revise() {
    if (!feedback || locked || ws.busy) return;
    if (await ws.stage(stage.id, 'revise', null, feedback)) change({ revising: false, feedback: '' });
  }

  return (
    <section aria-label="Revizuirea etapelor" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
      <div className="flex shrink-0 items-center gap-2">
        <select
          aria-label="Etapa proiectului"
          className={picker + ' flex-1'}
          disabled={ws.busy}
          value={stage.id}
          onChange={(event) => focusStage(event.target.value)}
          title={stage.title}
        >
          {stages.map((s, i) => (
            <option key={s.id} value={s.id}>
              {i + 1}. {s.title}{s.id !== stage.id && (approved(s) || s.needs_review || s.skipped) ? ' · ' + status(s) : ''}
            </option>
          ))}
        </select>
        <Badge tone={chosenImage ? 'accent' : done ? 'approved' : stage.skipped ? 'neutral' : 'working'}>
          {status(stage)}
        </Badge>
      </div>

      {!locked && !revising && !done && (
        <div className="flex shrink-0 items-center justify-between gap-2 t-label text-text-muted">
          <span>{stage.skipped ? 'Poți reveni oricând.' : 'Etapele sunt opționale.'}</span>
          <button type="button" disabled={ws.choosingBlocked} onClick={() => void toggleSkipped()}
            className="flex shrink-0 items-center gap-1 rounded-md px-1 py-1.5 text-accent-text hover:bg-bg-hover disabled:opacity-50">
            {stage.skipped ? <Undo2 size={14} aria-hidden /> : <SkipForward size={14} aria-hidden />}
            {stage.skipped ? 'Reia etapa' : 'Sari peste etapă'}
          </button>
        </div>
      )}

      {stage.title.length > 38 && (
        <p className="max-h-12 shrink-0 overflow-y-auto t-label text-text-secondary [overflow-wrap:anywhere]">{stage.title}</p>
      )}
      {lastFeedback && (
        <p className="max-h-14 shrink-0 overflow-y-auto rounded-md bg-bg-raised px-3 py-2 t-label whitespace-pre-wrap text-text-secondary [overflow-wrap:anywhere]">
          <span className="text-text-primary">Ultima cerere · </span>{lastFeedback}
        </p>
      )}

      {stage.needs_review && !stage.skipped && <p className="shrink-0 t-label text-status-working">
        Ai schimbat o imagine folosită aici. Verifică variantele și alege din nou.
      </p>}
      {!ws.examples && !revising && <Production key={stage.id} ws={ws} stage={stage} />}
      {imageGrid ? (
        <div className="grid shrink-0 grid-cols-2 gap-2" aria-label="Variantele etapei">
          {attached.map((asset) => {
            const selected = stage.approved_asset_id === asset.id;
            const label = asset.handle ?? asset.alias;
            return <button key={asset.id} type="button" aria-label={'Alege ' + label} aria-pressed={selected}
              disabled={ws.choosingBlocked || revising}
              className={`relative min-w-0 overflow-hidden rounded-lg border text-left t-label ${selected
                ? 'border-accent-default bg-accent-soft text-accent-text' : 'border-border-subtle bg-bg-app text-text-secondary hover:border-accent-default'}`}
              onClick={() => choose(asset)}>
              <img className="h-[clamp(58px,10vh,120px)] w-full object-contain" src={ws.url(asset)} alt="" />
              {selected && <Check size={20} aria-hidden className="absolute top-1 right-1 rounded-full bg-accent-default p-1 text-text-on-accent" />}
              <span className="block truncate px-2 py-1">{label}{asset.ai_label && ' · AI'}</span>
            </button>;
          })}
        </div>
      ) : viewing ? (
        <>
          <Preview key={viewing.id} asset={viewing} src={ws.url(viewing)} />
          <ul aria-label="Variantele etapei" className="flex max-h-24 shrink-0 flex-col gap-1 overflow-y-auto">
            {attached.map((asset) => (
              <li key={asset.id}>
                <button
                  type="button"
                  disabled={asset.kind === 'image' && imageChoice ? ws.choosingBlocked || revising : ws.busy}
                  aria-pressed={asset.kind === 'image' ? asset.id === stage.approved_asset_id : asset.id === viewing.id}
                  onClick={() => choose(asset)}
                  title={asset.name}
                  className={`flex min-h-9 w-full items-center gap-2 rounded-md border px-3 text-left t-body text-text-primary ${
                    asset.id === viewing.id ? 'border-accent-default bg-accent-soft'
                      : 'border-border-subtle bg-bg-surface hover:bg-bg-hover'
                  }`}
                >
                  <span className="shrink-0 t-label">{asset.alias}</span>
                  <span className="min-w-0 flex-1 truncate">{asset.name}</span>
                  {stage.approved_asset_id === asset.id && <Badge tone="approved">{status(stage)}</Badge>}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="flex min-h-32 flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border-default bg-bg-surface p-4 text-center">
          <h2 className="t-heading text-text-primary">Etapa nu are încă variante</h2>
          <p className="max-w-[360px] t-body text-text-secondary">
            {hasProposal ? 'Urmărește cererea în Brief. Variantele vor apărea aici automat.'
              : options.length
              ? 'Alege un material din proiect și adaugă-l la această etapă.'
              : ws.examples ? 'Încarcă în Materiale o imagine, un fișier audio sau un clip video.'
                : 'Descrie în Brief ce vrei să generezi pentru această etapă sau adaugă un material din calculator.'}
          </p>
        </div>
      )}

      {chosenImage && !revising && (
        <div className="flex shrink-0 items-center justify-between gap-2 text-accent-text">
          <span className="truncate t-body-strong">{byId.get(stage.approved_asset_id!)?.handle ?? byId.get(stage.approved_asset_id!)?.alias}</span>
          <button type="button" disabled={ws.choosingBlocked} onClick={() => void ws.chooseImage(stage.id, null)}
            className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1.5 t-label text-text-secondary hover:bg-bg-hover disabled:opacity-50">
            <Undo2 size={14} aria-hidden />Deselectează
          </button>
        </div>
      )}
      {!locked && !revising && options.length > 0 && (
        <div className={`flex shrink-0 gap-2 ${ws.codex.desktop ? 'flex-col' : ''}`}>
          <select
            className={picker + (ws.codex.desktop ? ' w-full' : ' flex-1')}
            aria-label="Material din proiect"
            disabled={ws.busy}
            value={adding?.id ?? ''}
            onChange={(event) => change({ adding: event.target.value })}
          >
            <option value="">Alege un material din proiect</option>
            {options.map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.alias} · {asset.role === 'variant' ? 'Variantă' : 'Referință'} · {asset.name}
              </option>
            ))}
          </select>
          <Button variant="secondary" disabled={!adding || ws.busy} onClick={() => void propose()}>Adaugă la etapă</Button>
        </div>
      )}

      {locked ? (
        <p className="shrink-0 text-center t-label text-text-muted">
          {imageChoice ? 'Schimbarea imaginii păstrează sursa și montajul existente.' : 'Sursa pentru montaj a fost aleasă.'}
        </p>
      ) : revising ? (
        <form className="flex shrink-0 flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void revise(); }}>
          <label className="flex flex-col gap-1 t-label text-text-secondary">
            Ce vrei să schimbi la această etapă?
            <textarea
              autoFocus
              required
              rows={2}
              maxLength={4000}
              disabled={ws.busy}
              value={state.feedback ?? ''}
              onChange={(event) => change({ feedback: event.target.value })}
              className="resize-none rounded-md border border-border-default bg-bg-raised px-3 py-2 t-body text-text-primary"
            />
          </label>
          {done && (
            <p className="t-label text-status-working">
              Cererea redeschide etapa și alegerile care depind de ea. Toate variantele rămân disponibile.
            </p>
          )}
          <div className="flex justify-center gap-2">
            <Button variant="secondary" disabled={ws.busy} onClick={() => change({ revising: false })}>Renunță</Button>
            <Button type="submit" disabled={!feedback || ws.busy || ws.codex.active || ws.codex.busy}>Trimite în Brief</Button>
          </div>
        </form>
      ) : (
        <>
          {done && !chosenImage && viewing?.id !== stage.approved_asset_id && (
            <p className="shrink-0 text-center t-label text-text-secondary">
              Ai aprobat {attached.find((a) => a.id === stage.approved_asset_id)?.alias}. Cere modificări pentru a schimba alegerea.
            </p>
          )}
          {receiving && <p className="t-label text-status-working">Celelalte imagini vor apărea pe măsură ce sunt gata.</p>}
          <div className="flex shrink-0 flex-wrap justify-center gap-2">
            {!stage.skipped && !hasProposal && (
              <Button variant="secondary" disabled={ws.busy} onClick={() => {
                ws.targetStage({ id: stage.id, title: stage.title });
                onBrief();
              }}>Cere o variantă</Button>
            )}
            {!chosenImage && !stage.skipped && <Button variant="secondary" disabled={ws.busy} onClick={() => change({ revising: true })}>Cere modificări</Button>}
            {done && (next || readyForEditing) ? (
              <Button disabled={ws.busy} onClick={() => readyForEditing ? onClips() : next && focusStage(next.id)}>
                {readyForEditing ? 'Vezi clipurile' : 'Următoarea sugestie'}
              </Button>
            ) : !done && viewing && viewing.kind !== 'image' && (
              <Button
                disabled={!canApprove || ws.busy}
                onClick={async () => {
                  if (canApprove && await ws.stage(stage.id, 'approve', viewing.id) && viewing.kind !== 'video' && next)
                    focusStage(next.id);
                }}
              >
                Aprobă {viewing.handle ?? viewing.alias}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
