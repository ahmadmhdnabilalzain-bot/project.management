import type { ComponentPropsWithRef } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from './class-names';
import { SpinnerIcon } from './icons';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'md' | 'sm';

const base =
  'inline-flex items-center justify-center gap-2 rounded-control font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-60 disabled:cursor-not-allowed disabled:opacity-60';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800',
  secondary: 'border border-line-strong bg-surface text-ink hover:bg-surface-muted',
  danger: 'bg-danger-700 text-white hover:bg-danger-800',
  ghost: 'text-brand-800 hover:bg-brand-50',
};

const sizes: Record<ButtonSize, string> = {
  md: 'min-h-10 px-4 py-2 text-sm',
  sm: 'min-h-8 px-3 py-1 text-sm',
};

/** Class list for anything that must look like a button, such as a router `<Link>`. */
export function buttonStyles(variant: ButtonVariant = 'primary', size: ButtonSize = 'md'): string {
  return cx(base, variants[variant], sizes[size]);
}

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** Shows a spinner and ignores clicks. The button stays focusable (`aria-disabled`, not `disabled`). */
  readonly isLoading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  type = 'button',
  className,
  children,
  onClick,
  ...rest
}: ButtonProps) {
  const { t } = useTranslation('common');
  return (
    <button
      {...rest}
      type={type}
      className={cx(buttonStyles(variant, size), className)}
      aria-busy={isLoading ? true : undefined}
      aria-disabled={isLoading ? true : undefined}
      onClick={(event) => {
        if (isLoading) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    >
      {isLoading && <SpinnerIcon />}
      {children}
      {isLoading && <span className="sr-only">{t('loading')}</span>}
    </button>
  );
}
