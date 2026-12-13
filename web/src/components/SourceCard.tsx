import { Upload } from 'lucide-react';

interface SourceCardProps {
  /** Null until the creator picks a clip. */
  source: { fileName: string; meta: string } | null;
  onPick?: () => void;
}

export function SourceCard({ source, onPick }: SourceCardProps) {
  if (!source) {
    return (
      <button
        type="button"
        onClick={onPick}
        className="flex w-full items-center gap-3 rounded-md border border-dashed border-border-default p-3 text-left transition-colors hover:bg-bg-raised"
      >
        <span className="flex h-12 w-[27px] shrink-0 items-center justify-center rounded-[4px] bg-bg-hover">
          <Upload aria-hidden className="size-3.5 text-text-secondary" strokeWidth={1.5} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="t-body-strong text-text-primary">Alege un clip</span>
          <span className="t-label text-text-muted">MP4 de pe calculator</span>
        </span>
      </button>
    );
  }

  return (
    <div className="flex items-center gap-3 rounded-md border border-border-subtle bg-bg-surface p-3">
      <span aria-hidden className="h-12 w-[27px] shrink-0 rounded-[4px] bg-bg-hover" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate t-body-strong text-text-primary" title={source.fileName}>
          {source.fileName}
        </span>
        {/* May take a second line: "fără cuvinte detectate" is longer than "voce". */}
        <span className="t-label text-text-muted">{source.meta}</span>
      </span>
      <button type="button" onClick={onPick} className="shrink-0 rounded-sm t-label text-accent-text hover:underline">
        Schimbă
      </button>
    </div>
  );
}
