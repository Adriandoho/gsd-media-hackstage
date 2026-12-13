import { Pencil, X } from 'lucide-react';

type EditRowProps =
  | { kind: 'caption'; time: string; text: string; onEdit?: () => void }
  | { kind: 'zoom'; time: string; text: string; onRemove?: () => void }
  | { kind: 'empty'; text: string };

const iconButton =
  'flex size-6 shrink-0 items-center justify-center rounded-sm text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary';

export function EditRow(props: EditRowProps) {
  if (props.kind === 'empty') {
    return <p className="rounded-sm p-2 t-label text-text-muted">{props.text}</p>;
  }

  return (
    <div className="flex h-10 items-center gap-2 rounded-sm bg-bg-surface p-2">
      <span className="w-16 shrink-0 t-label text-text-muted">{props.time}</span>
      <span className="min-w-0 flex-1 truncate t-body text-text-primary">{props.text}</span>
      {/* The action shows only when the row can be changed: on the current version, with a handler. */}
      {props.kind === 'caption' && props.onEdit && (
        <button type="button" onClick={props.onEdit} aria-label={`Editează subtitrarea „${props.text}”`} className={iconButton}>
          <Pencil aria-hidden className="size-3.5" strokeWidth={1.5} />
        </button>
      )}
      {props.kind === 'zoom' && props.onRemove && (
        <button type="button" onClick={props.onRemove} aria-label={`Scoate zoomul de la ${props.time}`} className={iconButton}>
          <X aria-hidden className="size-3.5" strokeWidth={1.5} />
        </button>
      )}
    </div>
  );
}
