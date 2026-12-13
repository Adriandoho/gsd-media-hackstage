import type { CSSProperties, ReactNode } from 'react';

export type BadgeTone = 'neutral' | 'approved' | 'working' | 'error' | 'accent' | 'ai';

interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

const tones: Record<BadgeTone, string> = {
  neutral: 'bg-bg-hover text-text-secondary',
  approved: 'bg-status-approved-soft text-status-approved',
  working: 'bg-status-working-soft text-status-working',
  error: 'bg-status-error-soft text-status-error',
  accent: 'bg-accent-soft text-accent-text',
  ai: 'border border-border-default bg-bg-app text-text-primary',
};

// Status tones carry a dot so the state does not rely on color alone.
const dotted: BadgeTone[] = ['approved', 'working', 'error'];

export function Badge({ tone = 'neutral', children, icon, className = '', style }: BadgeProps) {
  return (
    <span
      style={style}
      className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2 t-label whitespace-nowrap ${tones[tone]} ${className}`}
    >
      {icon ?? (dotted.includes(tone) && <span aria-hidden className="size-1.5 rounded-full bg-current" />)}
      {children}
    </span>
  );
}
