interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  disabled?: boolean;
}

interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[];
  active: T;
  onChange?: (id: T) => void;
  label: string;
}

export function Segmented<T extends string>({ options, active, onChange, label }: SegmentedProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex shrink-0 gap-1 rounded-md border border-border-subtle bg-bg-surface p-1"
    >
      {options.map((option) => {
        const isActive = option.id === active;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={isActive}
            disabled={option.disabled}
            onClick={() => onChange?.(option.id)}
            className={`h-7 rounded-sm px-3 t-label whitespace-nowrap transition-colors disabled:text-text-muted ${
              isActive ? 'bg-bg-hover text-text-primary' : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
