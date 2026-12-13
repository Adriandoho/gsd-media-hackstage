import { ArrowUp, AtSign, Paperclip } from 'lucide-react';
import { useRef, useState } from 'react';
import { assetNames, mentionedIds, type Asset, type Room } from '../../data/workspace';
import type { useWorkspace } from './useWorkspace';

type Workspace = ReturnType<typeof useWorkspace>;

function analysisScope(ws: Workspace, room: Room) {
  const project = ws.data;
  if (!ws.codex.ready || room !== 'studio' || !project || project.primary_asset_id) return [];
  try {
    const ids = mentionedIds(project.assets, ws.draft);
    const images = project.assets.filter((a) => ids.includes(a.id) && a.kind === 'image');
    return images.length === ids.length ? images : [];
  } catch {
    // An unfinished handle is resolved by the picker before sending.
    return [];
  }
}

function CodexOptions({ ws }: { ws: Workspace }) {
  const { model, models, effort, action, busy, active } = ws.codex;
  const levels = models.find((m) => m.id === model)?.efforts ?? [];
  const control = 'h-7 min-w-0 truncate rounded-md border border-border-subtle bg-bg-surface px-2 t-label text-text-secondary hover:border-border-default disabled:opacity-60';
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <select aria-label="Model Codex" title="Model Codex" disabled={busy || active} value={model ?? ''}
        className={control + ' max-w-[60%]'} onChange={(event) => void action('model', { model: event.target.value })}>
        {models.map((m) => <option value={m.id} key={m.id}>{m.label}</option>)}
      </select>
      {!!levels.length && <select aria-label="Reasoning" title="Nivel de reasoning" disabled={busy || active} value={effort ?? ''}
        className={control} onChange={(event) => void action('model', { model, effort: event.target.value })}>
        {levels.map((level) => <option value={level} key={level}>{level === 'xhigh' ? 'Extra high' : level[0].toUpperCase() + level.slice(1)}</option>)}
      </select>}
    </div>
  );
}

export function composerBlocked(ws: Workspace) {
  const { codex } = ws;
  return ws.busy || codex.busy || codex.active ||
    (codex.desktop && (codex.state === 'checking' || codex.state === 'login'));
}

export function Composer({ ws, room, blocked, onMaterials, onSend, intro }: {
  ws: Workspace; room: Room; blocked: boolean; onMaterials: () => void; onSend?: () => void; intro?: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [highlight, setHighlight] = useState(0);
  const images = analysisScope(ws, room);
  const partial = cursor === null ? undefined : ws.draft.slice(0, cursor).match(/(?<![\p{L}\p{N}_@])@[\p{L}\p{N}_]*$/u)?.[0];
  const query = partial?.normalize().toLowerCase();
  const matches = query ? (ws.data?.assets ?? []).filter((a) =>
    assetNames(a).some((name) => name.toLowerCase().startsWith(query))).slice(0, 6) : [];
  const selected = Math.min(highlight, matches.length - 1);

  function mention() {
    const field = input.current;
    if (!field || !ws.data?.assets.length) return onMaterials();
    const prefix = ws.draft.slice(0, field.selectionStart);
    const next = prefix + (/\S$/u.test(prefix) ? ' @' : '@');
    ws.setDraft(next + ws.draft.slice(field.selectionEnd));
    setHighlight(0);
    setCursor(next.length);
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(next.length, next.length);
    });
  }

  function insert(asset: Asset) {
    if (!partial || cursor === null) return;
    const prefix = ws.draft.slice(0, cursor - partial.length);
    const rest = ws.draft.slice(cursor).replace(/^[\p{L}\p{N}_]* */u, '');
    const next = prefix + (asset.handle ?? asset.alias) + ' ';
    ws.setDraft(next + rest);
    setCursor(null);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(next.length, next.length);
    });
  }

  return (
    <form className="composer"
      onSubmit={(event) => { event.preventDefault(); if (!blocked && ws.draft.trim()) { setCursor(null); void ws.send(room); onSend?.(); } }}>
      {!!matches.length && <div role="listbox" aria-label="Sugestii de materiale" id="asset-options"
        className="absolute inset-x-0 bottom-full z-10 mb-2 max-h-[40vh] overflow-y-auto rounded-lg border border-border-default bg-bg-raised p-1 shadow-xl">
        {matches.map((asset, index) => (
          <button type="button" key={asset.id} role="option" id={'mention-' + asset.id} aria-selected={selected === index}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left t-body hover:bg-bg-hover ${selected === index ? 'bg-accent-soft' : ''}`}
            onMouseDown={(e) => e.preventDefault()} onClick={() => insert(asset)}>
            {asset.kind === 'image' && <img alt="" className="size-8 rounded object-cover" src={ws.url(asset)} />}
            <span className="truncate text-accent-text">{asset.handle ?? asset.alias}</span>
            <span className="min-w-0 flex-1 truncate t-label text-text-secondary">{asset.handle ? asset.alias : asset.name}</span>
          </button>
        ))}
      </div>}
      <textarea id="brief-text" rows={2} ref={input} maxLength={12000} aria-label="Mesaj în Brief" disabled={ws.switching}
        aria-autocomplete="list" aria-controls={matches.length ? 'asset-options' : undefined}
        aria-activedescendant={matches[selected] ? 'mention-' + matches[selected].id : undefined}
        className="block max-h-36 min-h-10 w-full resize-y bg-transparent p-1 t-body text-text-primary outline-none"
        value={ws.draft} placeholder={intro ? 'Descrie ideea ta…' : room === 'studio' ? ws.stageTarget ? 'Descrie varianta dorită' : 'Scrie în Brief sau folosește @…' : 'Ce vrei să editezi?'}
        onChange={(event) => { ws.setDraft(event.target.value); setCursor(event.target.selectionStart); setHighlight(0); }}
        onClick={(event) => setCursor(event.currentTarget.selectionStart)}
        onBlur={() => setCursor(null)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (matches.length && !event.shiftKey) {
            if (event.key === 'Escape') { event.preventDefault(); setCursor(null); return; }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const next = (selected + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
              setHighlight(next);
              document.getElementById('mention-' + matches[next].id)?.scrollIntoView({ block: 'nearest' });
              return;
            }
            const exact = matches.some((a) => assetNames(a).some((n) => n.toLowerCase() === query));
            if (event.key === 'Tab' || (event.key === 'Enter' && !exact)) {
              event.preventDefault();
              insert(matches[selected]);
              return;
            }
          }
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }} />
      {!!images.length && <div className="mb-2 flex items-center gap-2 rounded-lg bg-bg-surface p-2 t-label text-text-secondary">
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">Enter folosește doar referința.
          Pentru analiză, OpenAI primește {images.map((a) => a.handle ?? a.alias).join(', ')} și poate păstra imaginile în istoric.</span>
        <button type="button" disabled={blocked} onClick={() => { void ws.send(room, { analyzeImages: true }); onSend?.(); }}
          className="shrink-0 rounded-md border border-border-default px-2 py-1.5 text-accent-text hover:border-accent-default disabled:opacity-50">
          Trimite și analizează
        </button>
      </div>}
      <div className="composer-tools">
        <button type="button" className="tool" aria-label="Materiale" title="Materiale" onClick={onMaterials}>
          <Paperclip size={16} />
        </button>
        <button type="button" disabled={ws.switching} className="tool" aria-label="Menționează un material"
          title="Menționează un material" onClick={mention}><AtSign size={16} /></button>
        {ws.codex.ready && <CodexOptions ws={ws} />}
        <button type="submit" aria-label="Trimite în Brief" disabled={blocked || !ws.draft.trim()}
          className="send">
          <ArrowUp size={16} aria-hidden />
        </button>
      </div>
    </form>
  );
}
