import { Plus, Square, Upload } from 'lucide-react';
import { Link } from 'react-router';
import { useEffect, useRef, useState } from 'react';
import { buttonClass } from '../../components/Button';
import { Welcome } from '../../components/Clac';
import { Composer, composerBlocked } from './Composer';
import { ImageDialog } from './ImageDialog';
import { MessageProduction } from '../studio/Production';
import { suggestedStage, type Asset, type Room } from '../../data/workspace';
import type { useWorkspace } from './useWorkspace';
import { activityLabel, phaseLabel } from './useCodex';

export { useWorkspace } from './useWorkspace';
type Shared = { ws: ReturnType<typeof useWorkspace>; room: Room };

function Picker({ ws, role, label }: Pick<Shared, 'ws'> & { role: Asset['role']; label: string }) {
  const refs = role === 'reference';
  return (
    <label className={buttonClass('secondary', `relative w-full overflow-hidden focus-within:ring-2 focus-within:ring-accent-default ${ws.busy ? 'opacity-50' : ''}`)}>
      {refs ? <Plus size={16} aria-hidden /> : <Upload size={16} aria-hidden />}
      {label}
      <input type="file" aria-label={label} className="absolute inset-0 w-full cursor-pointer opacity-0"
        multiple={role !== 'source'} disabled={ws.busy}
        accept={refs ? '.mp4,.jpeg,.jpg,.png,.webp,.mp3,.wav' : '.mp4'}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (files.length) void ws.upload(files, role);
        }}
      />
    </label>
  );
}

export function Materials({ ws, room, onInsert }: Shared & { onInsert?: () => void }) {
  const assets = ws.data?.assets ?? [];
  const refs = assets.filter((a) => a.role === 'reference');
  const source = assets.find((a) => a.id === ws.data?.primary_asset_id);
  const studio = room === 'studio';
  const [viewing, setViewing] = useState<string>();
  const selected = refs.find((a) => a.id === viewing);
  const insert = (asset: Asset) => {
    ws.setDraft(`${ws.draft.trimEnd()} ${asset.handle ?? asset.alias} `.trimStart());
    onInsert?.();
    requestAnimationFrame(() => document.getElementById('brief-text')?.focus());
  };
  return (
    <section aria-label="Materialele proiectului" className="flex shrink-0 flex-col gap-3">
      {source ? (
        <button type="button" onClick={() => insert(source)} className="flex flex-col gap-1 rounded-md bg-bg-raised p-3 text-left">
          <span className="t-label text-accent-text">{source.alias} · Sursă originală</span>
          {source.ai_label && <span className="t-label text-text-secondary">Generat cu AI</span>}
          <span className="w-full truncate t-body text-text-primary" title={source.name}>{source.name}</span>
        </button>
      ) : studio ? (
        <Picker ws={ws} role="variant" label="Adaugă variante MP4" />
      ) : ws.data?.stages?.length || assets.some((a) => a.role === 'variant' && a.kind === 'video') ? (
        <Link to="/studio" state={{ stages: true }} className={buttonClass('secondary')}>Alege dintre variante</Link>
      ) : (
        <Picker ws={ws} role="source" label="Alege un clip MP4" />
      )}
      <h3 className="mt-1 t-overline text-text-muted">Referințe{refs.length ? ` · ${refs.length}` : ''}</h3>
      <Picker ws={ws} role="reference" label="Adaugă referințe" />
      <p className="t-label text-text-muted">MP4 de cel mult 2 minute, JPG, PNG, WebP, MP3 sau WAV · maximum 256 MiB pe fișier</p>
      {selected && <ImageDialog ws={ws} asset={selected} close={() => setViewing(undefined)} />}
      {refs.length > 0 && (
        <div className="flex flex-col gap-2">
          {refs.map((asset) => (
            <div key={asset.id} className="rounded-md border border-border-subtle p-2">
              {asset.kind === 'image' ? <div className="flex items-center gap-2">
                <button type="button" onClick={() => setViewing(asset.id)} aria-label={'Vezi și denumește ' + asset.alias}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left t-label text-text-secondary hover:bg-bg-hover">
                  <img className="size-10 shrink-0 rounded object-cover" alt="" src={ws.url(asset)} loading="lazy" />
                  <span className="min-w-0">
                    <span className="block truncate text-accent-text">{asset.handle ?? asset.alias}</span>
                    <span className="block truncate">{asset.ai_label ? 'AI · ' : ''}{asset.handle ? asset.alias : 'Alege un nume'}</span>
                  </span>
                </button>
                <button type="button" title={`Menționează ${asset.handle ?? asset.alias} în Brief`}
                  aria-label={`Inserează ${asset.handle ?? asset.alias}`} onClick={() => insert(asset)}
                  className="rounded-md p-1.5 text-accent-text hover:bg-accent-soft"><Plus size={16} aria-hidden /></button>
              </div> : <button type="button" onClick={() => insert(asset)} title={`Menționează ${asset.alias} în Brief`}
                className="flex w-full items-center gap-2 text-left t-label text-accent-text hover:underline">
                <span className="max-w-[65%] truncate">{asset.alias}</span>
                <span className="min-w-0 flex-1 truncate text-text-secondary" title={asset.name}>{asset.name}</span>
                <Plus size={14} aria-hidden />
              </button>}
              {asset.kind !== 'image' && asset.ai_label && <p className="t-label text-text-secondary">Generat cu AI</p>}
              {!studio && (
                <label className="mt-1 flex items-center gap-2 t-label text-text-secondary">
                  <input type="checkbox" checked={ws.styleOnly.includes(asset.id)} disabled={ws.busy}
                    aria-label={`Doar stil pentru ${asset.alias}`} onChange={() => ws.toggleStyle(asset.id)} />
                  Doar stil
                </label>
              )}
              {asset.kind !== 'image' && <details className="mt-1 t-label text-text-muted">
                <summary className="cursor-pointer">Previzualizare</summary>
                {asset.kind === 'video' ? <video src={ws.url(asset)} controls preload="none" className="mt-2 max-h-40 w-full" />
                  : <audio src={ws.url(asset)} controls preload="none" className="mt-2 w-full" />}
              </details>}
            </div>
          ))}
        </div>
      )}
      <p className="t-label text-text-secondary">{studio ? 'Apasă pe o imagine ca să o denumești. Folosește + sau scrie @ în Brief pentru a o menționa.'
        : 'Menționează materialul în Brief și spune unde să apară. „Doar stil” blochează inserarea lui în următoarele cereri cât timp e bifat.'}</p>
    </section>
  );
}

function ClientNote({ projectId, messageId, room }: { projectId: string; messageId: string; room: Room }) {
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(
        `În GSD Media, citește prin get_brief proiectul ${projectId}. Verifică mesajul ${messageId}. ` +
        'Dacă este încă în așteptare, consultă list_workflows și get_workflow. ' +
        (room === 'studio'
          ? 'Folosește gsd-studio sau rețeta potrivită. Pentru o variantă nouă, pregătește propunerea pe etapa cerută prin propose_generation. '
          : 'Folosește gsd-editing sau gsd-ugc. Pentru stil, compară referințele cerute cu analyze_references. ') +
        'Răspunde o singură dată în reply_brief. ' +
        'Aplică doar modificările cerute explicit. Fără cheltuieli, publicare sau retrimitere automată.',
      );
      setCopied('done');
    } catch {
      setCopied('failed');
    }
  }
  return (
    <div className="shrink-0 t-label text-text-muted">
      <button type="button" className="text-accent-text hover:underline" onClick={() => void copy()}>
        {copied === 'done' ? 'Instrucțiune copiată' : 'Copiază instrucțiunea pentru AI'}
      </button>
      <p>{copied === 'failed' ? 'Copierea a eșuat. Cere AI-ului să citească Brief folosind ID-ul de mai jos.'
        : 'Trimite-o în clientul tău AI conectat la GSD Media prin MCP.'}</p>
      <span className="mt-1 block select-all font-mono text-[11px]">{projectId}</span>
    </div>
  );
}

export function BriefPanel({ ws, room, onMaterials }: Shared & { onMaterials: () => void }) {
  const studio = room === 'studio';
  const { codex } = ws;
  const messages = ws.data?.messages ?? [];
  const answered = new Set(messages.map((m) => m.reply_to));
  const pending = [...messages].reverse().find((m) => m.role === 'user' && !answered.has(m.id) && m.room === room);
  const run = codex.run?.project === ws.data?.project_id ? codex.run : null;
  const progress = run && !answered.has(run.message) ? run : null;
  const permission = progress?.permission;
  const blocked = composerBlocked(ws);
  const empty = studio && !messages.length && !ws.data?.stages?.length && !ws.data?.assets.length && !progress;
  const history = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const results = ws.data?.generations?.map((job) => job.status).join(',');
  const next = ws.data?.stages?.find((stage) => stage.id === ws.stageTarget?.id) ??
    (ws.data ? suggestedStage(ws.data, ws.reviewing?.stageId) : undefined);
  const imageStep = next?.kind && !['previs', 'video', 'voice'].includes(next.kind);
  const askAmount = studio && codex.ready && !codex.active && !ws.data?.primary_asset_id && imageStep &&
    (ws.stageTarget?.id === next?.id || !next?.asset_ids.length) &&
    !ws.data?.generations?.some((job) => job.stage_id === next?.id &&
      ['permission', 'quoted', 'pricing', 'approved', 'running', 'claimed'].includes(job.status));
  useEffect(() => {
    const node = history.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      if (follow.current && node.clientHeight) node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { follow.current = true; }, [messages.length, ws.data?.project_id]);
  useEffect(() => {
    if (follow.current && history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [messages.length, ws.data?.project_id, progress?.text, progress?.phase, permission?.id, results, next?.id, askAmount]);

  return (
    <section aria-label="Brief" className={studio ? 'brief studio-brief' + (empty ? ' blank' : '') : 'brief edit-brief'}>
      {empty && <Welcome animate={Boolean(ws.data)} />}
      <div ref={history} role="log" onLoadCapture={() => {
        if (follow.current && history.current) history.current.scrollTop = history.current.scrollHeight;
      }} onScroll={(event) => {
        const node = event.currentTarget;
        follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 80;
      }} className="brief-history" hidden={empty}>
        {!messages.length && !empty && (
          <p className="t-body text-text-secondary">{studio
            ? 'Descrie ideea în cuvintele tale. Poți începe fără materiale și adăuga referințe pe parcurs.'
            : 'Spune ce vrei să editezi. Încărcarea unui clip îl păstrează exact așa cum este.'}</p>
        )}
        {messages.map((message, index) => (
          <div key={message.id} className="space-y-1">
            <p className="t-label text-text-muted">
              <strong className="mr-2 text-text-primary">{message.role === 'user' ? 'Tu' : message.provider === 'codex' ? 'Codex' : 'AI'}</strong>
              {message.room === 'studio' ? 'AI Studio' : 'Editing Room'}
              {message.stage_id && ` · ${ws.data?.stages?.find((s) => s.id === message.stage_id)?.title ?? 'Revizuire etapă'}`}
              {message.version && ` · v${message.version}`}
              {message.role === 'user' && !answered.has(message.id) && !ws.examples &&
                (codex.desktop ? (progress?.message === message.id ? '' : ' · Salvat local') : ' · În așteptarea AI-ului')}
            </p>
            {message.reply_to && messages[index - 1]?.id !== message.reply_to && (
              <p className="truncate t-label text-text-secondary">Răspuns la „{messages.find((m) => m.id === message.reply_to)?.text}”</p>
            )}
            <p className="brief-copy">{message.text}</p>
            {studio && (message.reply_to || !answered.has(message.id)) &&
              <MessageProduction ws={ws} messageId={message.reply_to ?? message.id} />}
            {!!message.style_only_ids?.length && (
              <p className="text-right t-label text-text-secondary">Doar stil · {ws.data?.assets
                .filter((a) => message.style_only_ids?.includes(a.id)).map((a) => a.alias).join(', ')}</p>
            )}
            {codex.ready && ws.data && message.role === 'user' && !answered.has(message.id) &&
              !codex.active && !(run?.message === message.id && run.phase === 'done') && (
                <div className="text-right">
                  <button type="button" className="t-label text-accent-text hover:underline disabled:opacity-50"
                    disabled={blocked} onClick={() => ws.data && void codex.turn(ws.data, message.id)}>
                    {run?.message === message.id ? 'Încearcă din nou' : 'Continuă de la acest mesaj'}
                  </button>
                </div>
              )}
          </div>
        ))}
        {progress && <div className="space-y-1">
          <p role="status" className="t-label text-text-secondary">{permission ? 'Codex așteaptă acordul tău.'
            : activityLabel[progress.activity ?? ''] ?? phaseLabel[progress.phase]}
            {progress.phase === 'rejected' && progress.reason && ' ' + progress.reason}</p>
          {progress.text && <p className="brief-copy">{progress.text}</p>}
          {progress.text && !codex.active && progress.phase !== 'done' &&
            <p className="t-label text-text-muted">Text temporar · nu a intrat în istoric</p>}
        </div>}
      </div>
      {askAmount && next && (
        <div role="group" aria-label="Pregătește variante în Brief"
          className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg bg-bg-raised p-2 t-label text-text-secondary">
          <span className="min-w-24 flex-1 truncate" title={next.title}>{next.title}</span>
          <span>{next.kind === 'portrait' ? 'Câte portrete?' : 'Câte imagini?'}</span>
          {[1, 2, 3, 4].map((n) => <button key={n} type="button" disabled={blocked}
            className="size-8 rounded-md border border-border-default hover:border-accent-default hover:text-accent-text"
            title="Pregătește în Brief, fără generare"
            onClick={() => void ws.send('studio', { variant: { id: next.id,
              text: 'Pregătește ' + (n === 1 ? 'o imagine' : n + ' imagini') + ' pentru etapa curentă.' } })}>{n}</button>)}
        </div>
      )}
      {ws.error && <p role="alert" className="t-label text-status-error [overflow-wrap:anywhere]">{ws.error}</p>}
      {codex.error && <p role="alert" className="t-label text-status-error">{codex.error}</p>}
      {permission && (
        <div className="max-h-44 shrink-0 space-y-2 overflow-y-auto rounded-md border border-border-default bg-bg-raised p-3 t-label text-text-secondary">
          <p>{permission.kind === 'media'
            ? `Permiți trimiterea la OpenAI de cadre, sunet, transcrieri și date de analiză din ${permission.aliases.join(', ')}${permission.version ? ` și montajul v${permission.version}` : ''}? Doar pentru această cerere. Datele pot rămâne în istoricul Codex.`
            : `Permiți o estimare pentru ${permission.model} prin Higgsfield CLI? Folosește date sintetice, fără fișierele tale și fără să pornească generarea. Estimarea ajunge la OpenAI.`}</p>
          <div className="flex flex-wrap gap-2">
            {[true, false].map((allow) => (
              <button key={String(allow)} type="button" className={buttonClass(allow ? 'primary' : 'secondary')}
                disabled={codex.busy} onClick={() => void codex.action('permission', { id: permission.id, allow })}>
                {allow ? 'Permit pentru acest mesaj' : 'Refuz'}
              </button>
            ))}
          </div>
        </div>
      )}
      {codex.desktop ? (
        codex.active && codex.run ? (
          <div className="flex shrink-0 items-center justify-between gap-2 t-label text-text-muted">
            {run ? 'Conversație cu Codex' : 'Codex lucrează în alt proiect.'}
            {run && <button type="button" className="flex items-center gap-1 rounded-md bg-bg-raised px-3 py-2 text-text-primary"
              onClick={() => void codex.action('stop', { id: codex.run?.id })}
              disabled={codex.busy || codex.run.phase !== 'working'}>
              <Square size={12} aria-hidden /> Oprește
            </button>}
          </div>
        ) : codex.ready ? null : (
          <div className="shrink-0 t-label text-text-muted">
            <p>Fără Codex, mesajele se salvează doar pe acest Mac.</p>
            {pending && ws.data && <details>
              <summary className="cursor-pointer">Client extern prin MCP</summary>
              <ClientNote key={pending.id} projectId={ws.data.project_id} messageId={pending.id} room={room} />
            </details>}
            {!pending && ws.data && <span className="block select-all font-mono text-[11px]">{ws.data.project_id}</span>}
          </div>
        )
      ) : pending && ws.data && !ws.examples ? (
        <ClientNote key={pending.id} projectId={ws.data.project_id} messageId={pending.id} room={room} />
      ) : (
        <p className="shrink-0 t-label text-text-muted">
          {ws.examples ? 'Simulare locală. Mesajele rămân în această pagină, fără răspuns AI.'
            : 'Răspunsurile vin prin clientul tău AI conectat la GSD Media prin MCP.'}
          {ws.data && !ws.examples && <span className="mt-1 block select-all font-mono text-[11px]">{ws.data.project_id}</span>}
        </p>
      )}
      {studio && ws.stageTarget && (
        <div className="flex shrink-0 items-center gap-2 t-label text-accent-text">
          <span className="flex-1 truncate" title={ws.stageTarget.title}>Variantă · {ws.stageTarget.title}</span>
          <button type="button" disabled={ws.busy} onClick={() => ws.targetStage()} className="hover:underline">Detașează</button>
        </div>
      )}
      <Composer ws={ws} room={room} blocked={blocked} onMaterials={onMaterials} intro={empty} />
    </section>
  );
}
