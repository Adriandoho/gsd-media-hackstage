import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '../../components/Button';
import type { Asset } from '../../data/workspace';
import type { useWorkspace } from './useWorkspace';

type Workspace = ReturnType<typeof useWorkspace>;

export function ImageDialog({ ws, asset, close }: { ws: Workspace; asset: Asset; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(asset.handle?.slice(1) ?? '');
  const [failed, setFailed] = useState(false);
  const handle = '@' + name.trim().replace(/^@/, '').normalize();
  const changed = !!name.trim() && handle !== asset.handle;
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  async function save() {
    if (!changed || ws.busy) return;
    if (await ws.nameImage(asset.id, handle)) close();
    else setFailed(true);
  }

  return (
    <dialog ref={dialog} onCancel={close} aria-label="Imagine și nume în proiect"
      className="fixed inset-0 m-auto max-h-[94dvh] w-[min(94vw,1040px)] overflow-auto rounded-xl border border-border-default bg-bg-surface p-4 text-text-primary backdrop:bg-black/80">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="t-heading">{asset.handle ?? asset.alias} · {asset.ai_label ? 'Generat cu AI' : 'Imagine încărcată'}</h2>
        <Button variant="ghost" aria-label="Închide imaginea" onClick={close}><X size={18} /></Button>
      </div>
      <img className="h-[max(200px,calc(89dvh-174px))] w-full rounded-lg bg-bg-app object-contain"
        alt={asset.handle ?? asset.alias} src={ws.url(asset)} />
      <form className="mt-4 flex flex-wrap items-center gap-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label className="flex min-w-56 flex-1 items-center gap-2 rounded-md border border-border-default bg-bg-raised px-3 focus-within:border-accent-default">
          <span className="text-accent-text">@</span>
          <input className="h-10 min-w-0 flex-1 bg-transparent t-body outline-none" aria-label="Nume în proiect"
            placeholder="Nume în proiect, de exemplu suzi" maxLength={33} value={name}
            onChange={(event) => { setName(event.target.value.replace(/^@/, '')); setFailed(false); }} />
        </label>
        <Button type="submit" disabled={!changed || ws.busy}>Salvează numele</Button>
        <Button disabled={ws.busy || changed} variant="secondary" onClick={() => {
          ws.setDraft((ws.draft.trimEnd() + ' ' + (asset.handle ?? asset.alias) + ' ').trimStart());
          close();
          requestAnimationFrame(() => document.getElementById('brief-text')?.focus());
        }}>Folosește în Brief</Button>
      </form>
      <p className="mt-2 t-label text-text-muted">Poți menționa imaginea în ambele camere. {asset.alias} rămâne disponibil.</p>
      {failed && <p role="alert" className="t-label text-status-error">{ws.error}</p>}
    </dialog>
  );
}
