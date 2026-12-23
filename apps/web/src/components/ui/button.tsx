import type { ComponentPropsWithRef } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from './class-names';
import { SpinnerIcon } from './icons';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'quiet';
export type ButtonSize = 'md' | 'sm';

const base =
  'inline-flex items-center justify-center gap-2 rounded-control border font-medium transition-[color,background-color,border-color,translate] duration-(--dur-fast) ease-out motion-safe:hover:not-aria-disabled:not-disabled:-translate-y-px motion-safe:active:translate-y-px aria-disabled:cursor-not-allowed aria-disabled:opacity-60 disabled:cursor-not-allowed disabled:opacity-60';

const variants: Record<ButtonVariant, string> = {
  // Each variant names its own border colour: two on one element leave the winner to CSS order.
  // The accent fill is for the one decisive action on a screen; every other action is quieter.
  primary:
    'border-transparent bg-accent text-on-accent hover:bg-accent-hover active:bg-accent-press',
  secondary:
    'border-border bg-surface text-text hover:border-text hover:bg-surface-2 active:bg-grey-200',
  // Destructive: a hairline with the verb in the label; the colour is the word's, never a red fill.
  danger: 'border-critical bg-surface text-critical hover:bg-critical-tint active:bg-critical-tint',
  ghost: 'border-transparent text-text hover:bg-surface-2 active:bg-grey-200',
  // A small action inside a list: no box, the accent says that it can be pressed.
  quiet: 'border-transparent text-accent-text hover:bg-accent-soft active:bg-accent-tint',
};

const sizes: Record<ButtonSize, string> = {
  // A control is 44 px (32 px small); on a phone nothing is under 44.
  md: 'min-h-11 px-4 py-2 text-base',
  sm: 'min-h-8 px-3 py-1 text-sm max-md:min-h-11',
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
  'aria-disabled': ariaDisabled,
  ...rest
}: ButtonProps) {
  const { t } = useTranslation('common');
  // At a limit, say `aria-disabled` rather than `disabled`: the button keeps the focus.
  const isInert = isLoading || ariaDisabled === true || ariaDisabled === 'true';
  return (
    <button
      {...rest}
      type={type}
      className={cx(buttonStyles(variant, size), className)}
      aria-busy={isLoading ? true : undefined}
      aria-disabled={isInert ? true : undefined}
      onClick={(event) => {
        if (isInert) {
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
