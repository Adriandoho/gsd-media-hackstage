import type { ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
}

const base =
  'inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-md px-4 t-body-strong whitespace-nowrap transition-colors';

const variants: Record<Variant, string> = {
  primary:
    'bg-accent-default text-text-on-accent hover:brightness-110 disabled:bg-bg-raised disabled:text-text-muted disabled:hover:brightness-100',
  secondary:
    'border border-border-default bg-bg-raised text-text-primary hover:bg-bg-hover disabled:border-transparent disabled:text-text-muted disabled:hover:bg-bg-raised',
  ghost:
    'text-text-secondary hover:bg-bg-hover hover:text-text-primary disabled:text-text-muted disabled:hover:bg-transparent',
};

/** The same look for an element that is not a button, for example a download link. */
export function buttonClass(variant: Variant = 'primary', className = ''): string {
  return `${base} ${variants[variant]} ${className}`;
}

export function Button({ variant = 'primary', className = '', type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={buttonClass(variant, className)} {...rest} />;
}
