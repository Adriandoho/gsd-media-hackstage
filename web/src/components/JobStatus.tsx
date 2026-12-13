import { Check, CircleAlert, Clock, LoaderCircle } from 'lucide-react';
import type { JobStatus as JobState } from '../data/contract';

interface JobStatusProps {
  state: JobState;
  label: string;
  /** 0–100, shown only while running. */
  progress?: number;
  className?: string;
}

export function JobStatus({ state, label, progress = 0, className = '' }: JobStatusProps) {
  return (
    <div className={`flex flex-col gap-2 ${className}`} role="status" aria-live="polite">
      <div className="flex items-center gap-2">
        {state === 'queued' && <Clock aria-hidden className="size-4 shrink-0 text-text-muted" strokeWidth={1.5} />}
        {state === 'running' && (
          <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin text-accent-text" strokeWidth={1.5} />
        )}
        {state === 'succeeded' && (
          <Check aria-hidden className="size-4 shrink-0 text-status-approved" strokeWidth={1.5} />
        )}
        {state === 'failed' && (
          <CircleAlert aria-hidden className="size-4 shrink-0 text-status-error" strokeWidth={1.5} />
        )}
        <span
          className={`min-w-0 truncate t-label ${
            state === 'failed' ? 'text-status-error' : state === 'queued' ? 'text-text-secondary' : 'text-text-primary'
          }`}
        >
          {label}
        </span>
      </div>
      {state === 'running' && (
        <div className="h-1 overflow-hidden rounded-full bg-bg-hover">
          <div
            className="h-full rounded-full bg-accent-default transition-[width] duration-500"
            style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
          />
        </div>
      )}
    </div>
  );
}
