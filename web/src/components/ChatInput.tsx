import { ArrowUp } from 'lucide-react';
import type { FormEvent } from 'react';

interface ChatInputProps {
  value: string;
  onChange?: (value: string) => void;
  onSend?: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

export function ChatInput({
  value,
  onChange,
  onSend,
  disabled = false,
  placeholder = 'Cere o modificare…',
}: ChatInputProps) {
  const typed = value.trim().length > 0;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (typed && !disabled) onSend?.(value.trim());
  }

  return (
    <form
      onSubmit={submit}
      className={`flex shrink-0 items-center gap-2 rounded-lg border bg-bg-raised py-2 pr-2 pl-3 transition-colors ${
        typed ? 'border-accent-default' : 'border-border-default'
      }`}
    >
      <input
        type="text"
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        placeholder={placeholder}
        aria-label="Mesaj pentru montaj"
        className="min-w-0 flex-1 bg-transparent t-body text-text-primary outline-none"
      />
      <button
        type="submit"
        disabled={!typed || disabled}
        aria-label="Trimite cererea"
        className={`flex size-8 shrink-0 items-center justify-center rounded-full transition-colors ${
          typed && !disabled ? 'bg-accent-default text-text-on-accent hover:brightness-110' : 'bg-bg-hover text-text-muted'
        }`}
      >
        <ArrowUp aria-hidden className="size-4" strokeWidth={1.5} />
      </button>
    </form>
  );
}
