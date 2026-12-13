import { Play } from 'lucide-react';
import { Badge, type BadgeTone } from './Badge';

export type VersionStatus = 'draft' | 'approved' | 'rendering' | 'failed' | 'previous';

interface VersionRowProps {
  version: number;
  title: string;
  meta: string;
  status: VersionStatus;
  /** True for the version shown in the player. */
  playing?: boolean;
  onSelect?: () => void;
}

export const versionBadge: Record<VersionStatus, { tone: BadgeTone; label: string }> = {
  draft: { tone: 'working', label: 'În lucru' },
  approved: { tone: 'approved', label: 'Aprobată' },
  rendering: { tone: 'accent', label: 'Se randează' },
  failed: { tone: 'error', label: 'Eșuată' },
  previous: { tone: 'neutral', label: 'Anterioară' },
};

export function VersionRow({ version, title, meta, status, playing = false, onSelect }: VersionRowProps) {
  const badge = versionBadge[status];
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={playing ? 'true' : undefined}
      className={`flex w-full items-center gap-3 rounded-md border p-3 text-left transition-colors ${
        playing ? 'border-accent-default bg-bg-raised' : 'border-border-subtle bg-bg-surface hover:bg-bg-raised'
      }`}
    >
      <span
        className={`flex size-9 shrink-0 items-center justify-center rounded-sm t-body-strong ${
          playing ? 'bg-accent-soft text-accent-text' : 'bg-bg-hover text-text-primary'
        }`}
      >
        v{version}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-1.5">
          {playing && <Play aria-label="Se redă" className="size-3 shrink-0 fill-accent-text text-accent-text" />}
          <span className="truncate t-body-strong text-text-primary">{title}</span>
        </span>
        <span className="truncate t-label text-text-muted">{meta}</span>
      </span>
      <Badge tone={badge.tone}>{badge.label}</Badge>
    </button>
  );
}
