import { Archive, ArchiveRestore, Ellipsis, Film, LoaderCircle, MessageSquare, Pencil, Pin, PinOff, Plus, Search, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import type { Action, ProjectListState, ProjectRow } from './useProjectList';

type Props = { list: ProjectListState };
type Prompt = { row: ProjectRow; action: 'rename' | 'trash' };

function searchable(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
}

function group(row: ProjectRow) {
  if (row.pinned && !row.archived) return 'Fixate';
  const date = new Date();
  if (row.updated_ms >= date.setHours(0, 0, 0, 0)) return 'Astăzi';
  if (row.updated_ms >= date.setDate(date.getDate() - 1)) return 'Ieri';
  if (row.updated_ms >= date.setDate(date.getDate() - 5)) return 'Ultimele 7 zile';
  return 'Mai vechi';
}

function ProjectDialog({ list, prompt, close }: Props & { prompt: Prompt; close: () => void }) {
  const { row, action } = prompt;
  const dialog = useRef<HTMLDialogElement>(null);
  const rename = action === 'rename';
  const [name, setName] = useState(row.title);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector('input')?.select();
    return () => node.close();
  }, []);
  return (
    <dialog ref={dialog} onCancel={close} aria-labelledby="project-action"
      className="fixed inset-0 m-auto w-[420px] rounded-xl border border-border-default bg-bg-surface p-5 text-text-primary shadow-xl backdrop:bg-black/70">
      <form className="flex flex-col gap-4" onSubmit={(event) => {
        event.preventDefault();
        if (list.busy || (rename && !name.trim())) return;
        close();
        void list.change(row, action, rename ? name.trim() : undefined);
      }}>
        <h2 className="t-heading" id="project-action">{rename ? 'Redenumește proiectul' : 'Muți proiectul în Coș?'}</h2>
        {rename ? (
          <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Numele proiectului" maxLength={100}
            className="rounded-md border border-border-default bg-bg-raised px-3 py-2 t-body focus:border-accent-default" />
        ) : (
          <p className="t-body text-text-secondary [overflow-wrap:anywhere]">
            Proiectul „{row.title}”, mesajele, copiile locale ale materialelor și randările ajung în Coșul de pe Mac.
            Fișierele originale și istoricul extern Codex rămân intacte.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>Anulează</Button>
          <Button type="submit" className={rename ? '' : 'bg-status-error! text-bg-app!'}
            disabled={list.busy || (rename && !name.trim())}>{rename ? 'Salvează' : 'Mută în Coș'}</Button>
        </div>
      </form>
    </dialog>
  );
}

function ProjectItem({ list, row, ask }: Props & { row: ProjectRow; ask: (prompt: Prompt) => void }) {
  const popover = useRef<HTMLDivElement>(null);
  const active = row.project_id === list.id;
  const working = list.working === row.project_id;
  const running = working || row.generating;
  const Icon = running ? LoaderCircle : row.pinned ? Pin : row.has_source ? Film : MessageSquare;
  const menu = 'project-' + row.project_id;
  function item(action: Action, label: string, Symbol: typeof Pin) {
    return (
      <button type="button" disabled={list.busy || working || (action === 'trash' && running)}
        className={`flex w-full items-center gap-2 rounded-md px-2 py-2 t-body hover:bg-bg-hover disabled:opacity-50 ${action === 'trash' ? 'text-status-error' : ''}`}
        onClick={() => {
          popover.current?.hidePopover();
          if (action === 'rename' || action === 'trash') ask({ row, action });
          else void list.change(row, action);
        }}><Symbol size={15} aria-hidden />{label}</button>
    );
  }
  return (
    <li className={`flex items-center rounded-md ${active ? 'bg-bg-hover text-text-primary' : 'text-text-secondary hover:bg-bg-hover'}`}>
      <button type="button" aria-current={active ? 'page' : undefined} disabled={list.busy || row.archived}
        className="project-row disabled:cursor-default"
        title={row.title} aria-label={'Deschide ' + row.title} onClick={() => void list.open(row)}>
        <Icon size={15} aria-hidden className={running ? 'shrink-0 animate-spin text-accent-text' : 'shrink-0'} />
        <span className="truncate">{row.title}</span>
      </button>
      {running && <span className="sr-only">{working ? 'Codex răspunde' : 'Generare în curs'}</span>}
      <button type="button" className="grid size-8 shrink-0 place-items-center rounded-md text-text-muted hover:bg-bg-raised hover:text-text-primary"
        aria-label={'Opțiuni pentru ' + row.title} popoverTarget={menu} onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const style = popover.current!.style;
          style.left = Math.max(8, rect.right - 192) + 'px';
          style.top = Math.min(rect.bottom, window.innerHeight - 208) + 'px';
        }}><Ellipsis size={17} aria-hidden /></button>
      <div id={menu} popover="auto" ref={popover}
        className="fixed inset-auto m-0 w-48 rounded-lg border border-border-default bg-bg-raised p-1 text-text-primary shadow-xl">
        {working && <p className="px-2 py-1 t-label text-text-muted">Codex răspunde în Brief.</p>}
        {item('rename', 'Redenumește', Pencil)}
        {!row.archived && (row.pinned ? item('unpin', 'Desprinde', PinOff) : item('pin', 'Fixează', Pin))}
        {row.archived ? item('restore', 'Restaurează', ArchiveRestore) : item('archive', 'Arhivează', Archive)}
        <hr className="my-1 border-border-subtle" />
        {item('trash', 'Șterge', Trash2)}
      </div>
    </li>
  );
}

export function ProjectList({ list }: Props) {
  const [search, setSearch] = useState('');
  const [archive, setArchive] = useState(false);
  const [prompt, setPrompt] = useState<Prompt>();
  const scroll = useRef<HTMLDivElement>(null);
  const matches = (list.rows ?? []).filter((row) =>
    row.archived === archive && searchable(row.title).includes(searchable(search)));
  const groups = new Map<string, ProjectRow[]>();
  for (const row of matches) {
    const key = group(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  const archiveLabel = archive ? 'Înapoi la proiecte' : 'Proiecte arhivate';
  return (
    <section aria-label="Proiecte" className="flex min-h-0 flex-1 flex-col gap-2">
      <button type="button" className="new-project" disabled={list.busy} onClick={async () => {
          if (await list.create()) {
            setSearch('');
            setArchive(false);
            requestAnimationFrame(() => scroll.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }));
          }
        }}><Plus size={17} aria-hidden />Proiect nou<kbd aria-hidden="true">⌥ N</kbd></button>
      <label className="flex shrink-0 items-center gap-2 rounded-md px-2 py-1 text-text-muted focus-within:bg-bg-raised">
        <Search size={14} aria-hidden />
        <input type="search" aria-label="Caută proiecte" placeholder={archive ? 'Caută în arhivă' : 'Caută proiecte'}
          className="h-8 min-w-0 flex-1 bg-transparent t-label text-text-primary outline-none placeholder:text-text-muted"
          value={search} onChange={(e) => setSearch(e.target.value)} />
        <kbd>⌘ K</kbd>
      </label>
      {list.error && <p role="alert" className="t-label text-status-error">{list.error}</p>}
      <div ref={scroll} className="min-h-0 flex-1 space-y-3 overflow-y-auto">
        {[...groups].map(([label, rows]) => <div key={label}>
          <h3 className="mb-1 px-2 pt-1 t-overline text-text-muted">{label}</h3>
          <ul>{rows.map((row) => <ProjectItem key={row.project_id} row={row} list={list} ask={setPrompt} />)}</ul>
        </div>)}
        {!matches.length && !list.error && <p className="p-2 t-label text-text-muted">
          {!list.rows ? 'Se încarcă…' : search ? 'Niciun rezultat.' : archive ? 'Arhiva este goală.' : 'Proiectele tale vor apărea aici.'}
        </p>}
      </div>
      <button type="button" aria-label={archiveLabel} aria-pressed={archive}
        className="rail-action archive" onClick={() => { setArchive(!archive); setSearch(''); }}>
        <Archive size={16} aria-hidden />{archive ? archiveLabel : 'Arhivă'}
      </button>
      {prompt && <ProjectDialog list={list} prompt={prompt} close={() => setPrompt(undefined)} />}
    </section>
  );
}
