import { useState } from 'react';
import { Link } from 'react-router';
import { Check, Maximize2 } from 'lucide-react';
import { HiggsfieldActions, priceLabel } from './HiggsfieldActions';
import { ImageDialog } from '../shared/ImageDialog';
import { useHiggsfield } from '../shared/useHiggsfield';
import { Button } from '../../components/Button';
import { allowsImageChoice, type Generation, type StudioStage, type Workspace } from '../../data/workspace';
import type { useWorkspace } from '../shared/useWorkspace';

type Studio = Pick<ReturnType<typeof useWorkspace>, 'data' | 'busy' | 'decide' | 'renderStudy' | 'higgsfield'> & {
  codex: { desktop: boolean };
};

const names: Record<Generation['kind'], string> = {
  portrait: 'Portret', outfit: 'Ținută și accesorii', character: 'Fișă de personaj', location: 'Locație',
  anchor: 'Cadru de referință',
  object: 'Fișă de produs', storyboard: 'Storyboard', frame: 'Cadru',
  previs: 'Previz Blender', video: 'Variantă video', voice: 'Voce',
};
const states: Record<Generation['status'], string> = {
  permission: 'Acord pentru transfer', pricing: 'Se verifică prețul', quoted: 'De confirmat', approved: 'Autorizată',
  claimed: 'Preluată', running: 'În lucru', completed: 'Rezultat primit',
  failed: 'Eșuată', declined: 'Refuzată', superseded: 'Cerere înlocuită',
};
const roles: Record<string, string> = {
  opening: 'primul cadru', ending: 'ultimul cadru', motion: 'mișcare', identity: 'identitate',
  location: 'decor', style: 'stil', object: 'obiect', outfit: 'ținută', sound: 'sunet',
};
function modelName(model: string) {
  const names: Record<string, string> = {
    blender: 'Blender local', text2image_soul_v2: 'Soul 2.0', nano_banana_3: 'Nano Banana 3',
    seedance_2_5: 'Seedance 2.5', elevenlabs_v4: 'ElevenLabs v4',
  };
  return names[model] ?? model;
}
const credits = (value: number) => value.toLocaleString('ro-RO', { maximumSignificantDigits: 15 }) + ' credite';

function Continue({ projectId, job }: { projectId: string; job: Generation }) {
  const [copy, setCopy] = useState<'idle' | 'ok' | 'error'>('idle');
  const message = `Citește prin get_brief proiectul ${projectId}, cererea ${job.id}. ` +
    'Consultă workflow-ul GSD și verifică starea curentă. Folosește doar materialele autorizate și configurația aprobată. ' +
    (job.status === 'approved'
      ? 'Dacă starea este approved, verifică prețul pentru o încercare și folosește start_generation o singură dată. '
      : 'Verifică exclusiv starea și rezultatul operațiunii deja preluate. Nu porni nicio generare. ') +
    'Leagă rezultatul de cerere. Nu retrimite scrieri, nu publica și nu aproba variante.';
  async function copyRequest() {
    try {
      await navigator.clipboard.writeText(message);
      setCopy('ok');
    } catch { setCopy('error'); }
  }
  return (
    <div className="space-y-1">
      <button type="button" className="text-accent-text hover:underline" onClick={() => void copyRequest()}>
        {copy === 'ok' ? 'Instrucțiune copiată' : job.status === 'approved'
          ? 'Copiază pentru AI și continuă' : 'Copiază pentru verificarea rezultatului'}
      </button>
      {copy === 'error' && <p className="select-all">{message}</p>}
      <p>Trimite instrucțiunea în clientul tău AI conectat prin MCP.</p>
    </div>
  );
}

function Attempt({ ws, project, job }: { ws: Studio; project: Workspace; job: Generation }) {
  const alias = (id: string) => {
    const asset = project.assets.find((a) => a.id === id);
    return asset?.handle ?? asset?.alias ?? 'Material indisponibil';
  };
  const local = job.model === 'blender';
  const decision = job.status === 'permission' || job.status === 'quoted';
  const inFlight = job.status === 'claimed' || job.status === 'running';
  const direct = !local && ws.codex.desktop && (job.connector === 'higgsfield' || decision || job.status === 'approved');
  const details = [modelName(job.model), job.aspect, job.resolution?.replace('k', 'K'),
    job.duration_s && `${job.duration_s} s`, job.draft && 'Ciornă', job.voice_id,
    job.kind === 'video' && (job.generate_audio ? 'Cu sunet generat' : 'Fără sunet generat')].filter(Boolean);
  return (
    <div className="space-y-2 rounded-md border border-border-subtle bg-bg-raised p-3 t-label text-text-secondary [overflow-wrap:anywhere]">
      <div className="flex flex-wrap justify-between gap-1">
        <span className="text-text-primary">{names[job.kind]}{job.asset_id && ` · ${alias(job.asset_id)}`}</span>
        <span>{direct && job.status === 'permission' ? 'De configurat' : states[job.status]}</span>
      </div>
      <p>{details.join(' · ')}</p>
      {direct ? <details>
        <summary className="cursor-pointer text-accent-text">Vezi promptul</summary>
        <p className="mt-1 whitespace-pre-wrap">{job.prompt}</p>
      </details> : <p className="whitespace-pre-wrap">{job.prompt}</p>}
      {job.scene && <p>Obiectiv {job.scene.lens_mm} mm · {job.scene.blocks.length} obiecte · {job.scene.camera.length} poziții ale camerei</p>}
      {job.references.length > 0 && (
        <p>{job.references.map((r) => `${alias(r.asset_id)} · ${roles[r.role]}`).join(' / ')}</p>
      )}
      {job.connector && !ws.codex.desktop ? <p>Verifică cererea în aplicația GSD Media de pe Mac.</p>
        : direct ? <HiggsfieldActions ws={ws} job={job} /> : <>
          <p className="text-text-primary">{local ? 'Randare pe acest calculator · fără credite'
            : `Higgsfield · o încercare · ${job.confirmed_credits !== undefined ? 'cost confirmat ' + credits(job.confirmed_credits) : 'estimarea clientului AI ' + credits(job.estimated_credits!)}`}</p>
          {job.status === 'permission' && <p>Permiți clientului tău AI să trimită materialele enumerate la Higgsfield pentru această cerere? Costul se aprobă separat.</p>}
          {job.status === 'quoted' && !local && <p>Aprobarea permite o singură generare în limita afișată. Dacă prețul crește, va fi necesar un nou acord.</p>}
          {(decision || job.status === 'approved') && (
            <div className="flex flex-wrap gap-2">
              {decision && (
                <Button disabled={ws.busy} onClick={() => void ws.decide(job.id, job.status === 'permission' ? 'allow_inputs' : 'approve')}>
                  {job.status === 'permission' ? 'Permit transferul' : local ? 'Autorizează randarea locală' : 'Aprobă costul'}
                </Button>
              )}
              <Button variant="secondary" disabled={ws.busy} onClick={() => void ws.decide(job.id, 'decline')}>
                {job.status === 'approved' ? 'Retrage acordul' : 'Refuză'}
              </Button>
            </div>
          )}
          {local && ws.codex.desktop ? (
            job.status === 'approved' && <Button disabled={ws.busy} onClick={() => void ws.renderStudy(job.id)}>
              {ws.busy ? 'Se pregătește randarea…' : 'Randează cu Blender'}
            </Button>
          ) : (job.status === 'approved' || inFlight) && <Continue key={job.status} projectId={project.project_id} job={job} />}
        </>}
      {job.provider_job_id && <p>Operațiune · <span className="select-all">{job.provider_job_id}</span></p>}
      {inFlight && !local && <p>Revizuirea etapei sau alegerea altei variante nu oprește o operațiune externă deja pornită.</p>}
      {job.status === 'failed' && <p>Pentru o altă încercare, cere o propunere nouă în Brief.</p>}
    </div>
  );
}

export function Production({ ws, stage }: { ws: Studio; stage: StudioStage }) {
  const project = ws.data;
  if (!project) return null;
  const jobs = (project.generations ?? []).filter((job) => job.stage_id === stage.id &&
    !(ws.codex.desktop && job.connector === 'higgsfield' && project.messages.some((m) => m.id === job.message_id))).reverse();
  if (!jobs.length) return null;
  const active = jobs.filter((job) => ['permission', 'pricing', 'quoted', 'approved', 'claimed', 'running'].includes(job.status));
  const history = jobs.filter((job) => !active.includes(job));
  const card = (job: Generation) => <Attempt key={job.id} ws={ws} project={project} job={job} />;
  return (
    <section aria-label="Producția etapei" className="shrink-0 space-y-2">
      {active.map(card)}
      {history.length > 0 && <details className="space-y-2 t-label text-text-muted">
        <summary className="cursor-pointer">Istoricul generărilor · {history.length} · {states[history[0].status]}</summary>
        {history.map(card)}
      </details>}
    </section>
  );
}

type StudioSession = ReturnType<typeof useWorkspace>;

/** One card per request in the conversation, even when receipts arrive out of order. */
function Results({ ws, jobs }: { ws: StudioSession; jobs: Generation[] }) {
  const [viewing, setViewing] = useState<string>();
  const { connected } = useHiggsfield();
  const project = ws.data!;
  const selected = project.assets.find((a) => a.id === viewing);
  const completed = jobs.filter((job) => job.asset_id).length;
  const pending = jobs.some((job) => job.status === 'running');
  const first = jobs[0];
  const [width, height] = (first.aspect ?? '').split(':').map(Number);
  const portrait = width < height || (!width && first.kind === 'portrait');
  const sheets = project.generations?.filter((item) => item.connector === 'higgsfield' &&
    (!item.group_id || item.group_id === item.id) && (item.group_id || item.asset_id || ['running', 'claimed'].includes(item.status)));
  const number = String((sheets?.findIndex((item) => item.id === first.id) ?? 0) + 1).padStart(2, '0');
  const stage = project.stages?.find((item) => item.id === first.stage_id);
  const choice = stage && allowsImageChoice(project, stage) && stage.approved_asset_id &&
    jobs.some((job) => job.asset_id === stage.approved_asset_id);
  return (
    <section aria-label="Rezultatele generării" className="contact-sheet">
      <div className="flex items-center justify-between gap-2 t-label text-text-secondary">
        <h3 className="sheet-title">Planșa {number}</h3>
        <span className="min-w-0 flex-1 truncate">{names[first.kind]} · {modelName(first.model)}</span>
        {choice && <button type="button" className="hover:text-text-primary" disabled={ws.choosingBlocked}
          onClick={() => void ws.chooseImage(stage.id, null)}>Deselectează</button>}
        <span role="status" className="shrink-0">{pending ? 'În lucru · ' : ''}{completed} / {jobs.length}</span>
      </div>
      {pending && !connected && <Link className="t-label text-accent-text" to="/conexiuni">Reconectează Higgsfield pentru a primi rezultatul</Link>}
      <div className={'frames' + (portrait ? ' portrait' : '')} data-count={jobs.length}>
        {jobs.map((job, index) => {
          const asset = project.assets.find((a) => a.id === job.asset_id);

          if (!asset) return <div key={job.id} className="frame-wait">
            {job.status === 'claimed' ? 'Trimitere neconfirmată. Verifică operațiunile din Higgsfield înainte de orice altă cerere.'
              : job.status === 'running' ? 'Se generează…' : job.failure === 'skipped' ? 'Netrimisă' : states[job.status]}
          </div>;
          const label = asset.handle ?? asset.alias;
          const stage = project.stages?.find((s) => s.id === job.stage_id && s.asset_ids.includes(asset.id));
          const canChoose = stage && allowsImageChoice(project, stage);
          const chosen = stage?.approved_asset_id === asset.id;
          const open = () => {
            if (stage) ws.review(stage.id, asset.id);
            setViewing(asset.id);
          };
          return asset.kind === 'image' ? (
            <div key={job.id} className="frame">
              <button type="button" aria-label={(canChoose ? 'Alege în Brief ' : 'Deschide ') + label}
                aria-pressed={canChoose ? chosen : undefined} disabled={canChoose && ws.choosingBlocked}
                title={canChoose ? 'Alege ' + label : 'Deschide ' + label}
                onClick={() => canChoose ? void ws.chooseImage(stage.id, chosen ? null : asset.id) : open()}
                className={chosen ? 'frame-choice chosen' : 'frame-choice'}>
                <img src={ws.url(asset)} alt={label} />
                <span className="frame-caption">
                  <span className="truncate">{String(index + 1).padStart(2, '0')} / {label} · AI</span>
                  {chosen && <strong><Check size={12} aria-hidden />Aleasă</strong>}
                </span>
              </button>
              {canChoose && <button type="button" aria-label={'Deschide ' + label} title="Mărește și denumește imaginea"
                onClick={open} className="absolute top-2 right-2 grid size-8 place-items-center rounded-md bg-black/75 text-white hover:bg-black">
                <Maximize2 size={16} aria-hidden />
              </button>}
            </div>
          ) : <div key={job.id} className="space-y-2">
            {asset.kind === 'video' ? <video src={ws.url(asset)} controls preload="metadata" className="max-h-[42vh] w-full rounded-md bg-bg-app" />
              : <audio src={ws.url(asset)} controls preload="metadata" className="w-full" />}
            <p className="t-label text-text-muted">{label} · Generat cu AI</p>
          </div>;
        })}
      </div>
      <details className="t-label text-text-muted">
        <summary className="cursor-pointer hover:text-text-primary">Detalii generare{first.budget_credits !== undefined ? ' · buget aprobat ' + priceLabel(first.budget_credits) : ''}</summary>
        <p className="my-1 whitespace-pre-wrap">{first.prompt}</p>
        {jobs.map((job) => <p key={job.id} className="select-all">{states[job.status]} {job.provider_job_id}</p>)}
      </details>
      {selected && <ImageDialog ws={ws} asset={selected} close={() => setViewing(undefined)} />}
    </section>
  );
}

export function MessageProduction({ ws, messageId }: { ws: StudioSession; messageId: string }) {
  const project = ws.data;
  if (!project || !ws.codex.desktop) return null;
  const jobs = (project.generations ?? []).filter((job) => job.message_id === messageId && job.connector === 'higgsfield');
  return jobs.filter((job) => !job.group_id || job.group_id === job.id).map((job) => {
    const group = job.group_id ? jobs.filter((item) => item.group_id === job.id) : [job];
    if (group.length > 1 || job.asset_id || job.status === 'running' || job.status === 'claimed') {
      return <Results key={job.id} jobs={group} ws={ws} />;
    }
    return <section key={job.id} aria-label="Producția etapei" className="mt-2 whitespace-normal">
      <Attempt ws={ws} job={job} project={project} />
    </section>;
  });
}
