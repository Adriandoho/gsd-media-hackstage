import { Check } from 'lucide-react';
import { Badge } from './Badge';

interface PresetCardProps {
  name: string;
  description: string;
  chips: string[];
  selected?: boolean;
  onSelect?: () => void;
}

export function PresetCard({ name, description, chips, selected = false, onSelect }: PresetCardProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`flex w-full flex-col gap-2 rounded-md border p-3 text-left transition-colors ${
        selected ? 'border-accent-default bg-bg-raised' : 'border-border-subtle bg-bg-surface hover:bg-bg-raised'
      }`}
    >
      <span className="flex w-full items-start gap-2">
        <span className="min-w-0 flex-1 t-body-strong text-text-primary">{name}</span>
        {selected && <Check aria-label="Selectat" className="mt-0.5 size-4 shrink-0 text-accent-text" strokeWidth={1.5} />}
      </span>
      {/* The approved frame gives the description two lines. The full text stays available on hover. */}
      <span className="line-clamp-2 t-label text-text-secondary" title={description}>
        {description}
      </span>
      <span className="flex flex-wrap gap-1.5">
        {chips.map((chip) => (
          <Badge key={chip}>{chip}</Badge>
        ))}
      </span>
    </button>
  );
}
